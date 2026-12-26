import { randomUUID } from 'node:crypto'
import type { ChannelSummary, Message } from '@collabtask/shared'
import { io, type Socket } from 'socket.io-client'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { PUBLIC_URL, startTestServer, type TestServer } from './helpers.ts'

let s: TestServer
beforeAll(async () => void (s = await startTestServer()))
afterAll(() => s.stop())
type Person = Awaited<ReturnType<TestServer['person']>>

async function pair(role?: string) {
  const [asha, ravi] = [await s.person('Asha'), await s.person('Ravi')]
  const team = await s.makeTeam(asha)
  await s.join(team, asha, ravi, role)
  const general = (await list(asha, team))[0]!.id
  return { asha, ravi, team, general }
}
const list = async (p: Person, team: string): Promise<ChannelSummary[]> => (await p.as('GET', `/api/teams/${team}/channels`)).body
const say = (p: Person, channel: string, body: string, more = {}) => p.as('POST', `/api/channels/${channel}/messages`, { id: randomUUID(), body, ...more })
const read = async (p: Person, channel: string, query = ''): Promise<Message[]> => (await p.as('GET', `/api/channels/${channel}/messages${query}`)).body.messages
const group = async (p: Person, team: string, input: object) => (await p.as('POST', `/api/teams/${team}/channels`, input)).body.id as string
const upload = (p: Person, url: string, data: Buffer, name = 'plan.txt') =>
  s.app.inject({ method: 'POST', url, headers: { origin: PUBLIC_URL, cookie: p.cookie, 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(name) }, payload: data })

it('keeps every message once and in order, even when many are sent together', async () => {
  const { asha, ravi, general } = await pair()
  const ids = Array.from({ length: 12 }, () => randomUUID())
  // Each one is sent twice at the same moment, as a phone does after a dropped connection.
  const sent = await Promise.all([...ids, ...ids].map((id, i) => (i % 2 ? asha : asha).as('POST', `/api/channels/${general}/messages`, { id, body: `m-${id}` })))
  expect(sent.every((r) => r.status === 201)).toBe(true)
  const seen = await read(ravi, general)
  expect(seen).toHaveLength(12)
  expect(new Set(seen.map((m) => m.id))).toEqual(new Set(ids))
  expect(seen.map((m) => m.seq)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1))
  // Nobody can overwrite or claim someone else's message by reusing its id.
  expect((await ravi.as('POST', `/api/channels/${general}/messages`, { id: ids[0], body: 'mine now' })).status).toBe(409)
})

it('counts unread messages, and clears them once read', async () => {
  const { asha, ravi, team, general } = await pair()
  await say(asha, general, 'one')
  await say(asha, general, 'two')
  expect((await list(ravi, team))[0]).toMatchObject({ unread: 2 })
  expect((await list(asha, team))[0]).toMatchObject({ unread: 0 })
  await ravi.as('POST', `/api/channels/${general}/read`, { seq: 999 })
  expect((await list(ravi, team))[0]).toMatchObject({ unread: 0 })
  await say(asha, general, 'three')
  expect((await list(ravi, team))[0]).toMatchObject({ unread: 1 })
})

it('loads older messages in pages without gaps', async () => {
  const { asha, general } = await pair()
  for (let i = 1; i <= 45; i++) await say(asha, general, String(i))
  const { body: first } = await asha.as('GET', `/api/channels/${general}/messages`)
  expect(first.more).toBe(true)
  const older = await read(asha, general, `?before=${first.messages[0].seq}`)
  expect([...older, ...first.messages].map((m: Message) => m.body)).toEqual(Array.from({ length: 45 }, (_, i) => String(i + 1)))
})

it('hides private groups completely from everyone outside them', async () => {
  const { asha, ravi, team } = await pair('admin')
  const secret = await group(asha, team, { name: 'Surprise', private: true })
  const { body: message } = await say(asha, secret, 'cake at six')
  const attempts = await Promise.all([
    ravi.as('GET', `/api/channels/${secret}`),
    ravi.as('GET', `/api/channels/${secret}/messages`),
    ravi.as('POST', `/api/channels/${secret}/join`),
    say(ravi, secret, 'hello'),
    ravi.as('POST', `/api/channels/${secret}/members`, { userIds: [ravi.id] }),
    ravi.as('GET', `/api/messages/${message.id}/thread`),
    ravi.as('POST', `/api/messages/${message.id}/react`, { emoji: '👍' }),
    ravi.as('DELETE', `/api/messages/${message.id}`),
    ravi.as('POST', `/api/teams/${team}/invites`, { channelId: secret }),
  ])
  expect(attempts.map((a) => a.status)).toEqual(attempts.map(() => 404))
  expect((await list(ravi, team)).map((c) => c.name)).toEqual(['general'])
  // Even an admin can't find, or draw the QR code of, an invite to a private group they aren't in.
  const { body: invite } = await asha.as('POST', `/api/teams/${team}/invites`, { channelId: secret })
  expect((await ravi.as('GET', `/api/teams/${team}/invites?channelId=${secret}`)).body).toEqual([])
  expect((await ravi.as('GET', `/api/teams/${team}/invites/${invite.id}/qr.png`)).status).toBe(404)
})

it("opens a group from its own QR invite, for people in the team and people who aren't", async () => {
  const { asha, ravi, team } = await pair()
  const fair = await group(asha, team, { name: 'Summer fair', private: true })
  const { body: invite } = await asha.as('POST', `/api/teams/${team}/invites`, { channelId: fair })
  const key = invite.url.split('/').at(-1)
  expect((await s.call('GET', `/api/invites/${key}`)).body).toMatchObject({ channelName: 'Summer fair' })
  expect((await ravi.as('POST', `/api/invites/${key}/accept`)).body).toEqual({ result: 'joined', teamId: team, channelId: fair })
  expect((await ravi.as('POST', `/api/invites/${key}/accept`)).body.result).toBe('already-member')
  const priya = await s.person('Priya')
  expect((await priya.as('POST', `/api/invites/${key}/accept`)).body).toEqual({ result: 'joined', teamId: team, channelId: fair })
  expect((await list(priya, team)).map((c) => c.name)).toEqual(['general', 'Summer fair'])
})

it('lets an approved person into the group they asked for', async () => {
  const { asha, team } = await pair()
  const fair = await group(asha, team, { name: 'Fair' })
  const { body: invite } = await asha.as('POST', `/api/teams/${team}/invites`, { channelId: fair, needsApproval: true, role: 'guest' })
  const priya = await s.person('Priya')
  expect((await priya.as('POST', `/api/invites/${invite.code}/accept`)).body.result).toBe('waiting')
  expect((await asha.as('GET', `/api/teams/${team}/notifications`)).body).toMatchObject([{ kind: 'request', from: 'Priya', text: 'Fair' }])
  await asha.as('POST', `/api/teams/${team}/requests/${priya.id}/approve`)
  // A guest sees the group they were invited to, and nothing else.
  expect((await list(priya, team)).map((c) => c.name)).toEqual(['Fair'])
})

it('gives the same people the same direct message', async () => {
  const { asha, ravi, team } = await pair()
  const a = await asha.as('POST', `/api/teams/${team}/direct`, { userIds: [ravi.id] })
  const b = await ravi.as('POST', `/api/teams/${team}/direct`, { userIds: [asha.id] })
  expect(a.body.id).toBe(b.body.id)
  const stranger = await s.person('Stranger')
  expect((await asha.as('POST', `/api/teams/${team}/direct`, { userIds: [stranger.id] })).status).toBe(400)
})

it('handles replies, mentions, reactions, pins, edits and deletes', async () => {
  const { asha, ravi, team, general } = await pair()
  const { body: first } = await say(asha, general, '@Ravi can you look?', { mentions: [ravi.id, 'someone-else'] })
  expect(first.mentions).toEqual([{ userId: ravi.id, name: 'Ravi' }])
  expect((await say(ravi, general, 'Yes', { parentId: first.id })).status).toBe(201)
  expect((await ravi.as('GET', `/api/teams/${team}/notifications`)).body).toMatchObject([{ kind: 'mention', from: 'Asha' }])
  expect((await asha.as('GET', `/api/teams/${team}/notifications`)).body).toMatchObject([{ kind: 'reply', from: 'Ravi', text: 'Yes' }])

  await ravi.as('POST', `/api/messages/${first.id}/react`, { emoji: '🎉' })
  await ravi.as('POST', `/api/messages/${first.id}/pin`, { pinned: true })
  expect((await ravi.as('PATCH', `/api/messages/${first.id}`, { body: 'hacked' })).status).toBe(403)
  await asha.as('PATCH', `/api/messages/${first.id}`, { body: 'Can you look today?' })
  const [seen] = await read(asha, general)
  expect(seen).toMatchObject({ body: 'Can you look today?', edited: true, pinned: true, replies: 1, reactions: [{ emoji: '🎉', userIds: [ravi.id] }] })
  expect((await asha.as('GET', `/api/channels/${general}/pins`)).body).toHaveLength(1)

  expect((await ravi.as('DELETE', `/api/messages/${first.id}`)).status).toBe(403)
  await asha.as('DELETE', `/api/messages/${first.id}`)
  const [gone] = await read(ravi, general)
  expect(gone).toMatchObject({ body: '', deleted: true, pinned: false, reactions: [] })
  expect((await ravi.as('GET', `/api/teams/${team}/notifications`)).body).toEqual([])
})

it('only opens files for people who can see where they were shared', async () => {
  const { asha, ravi, team } = await pair()
  const secret = await group(asha, team, { name: 'Private plans', private: true })
  const html = Buffer.from('<script>alert(1)</script>')
  const saved = await upload(asha, `/api/channels/${secret}/files`, html, 'été "1".html')
  expect(saved.statusCode).toBe(201)
  const { id } = saved.json()
  expect((await ravi.as('GET', `/api/files/${id}`)).status).toBe(404)
  // Someone else can't attach a file they didn't upload.
  const general = (await list(asha, team))[0]!.id
  expect((await say(ravi, general, 'look', { fileIds: [id] })).status).toBe(400)
  expect((await say(asha, secret, '', { fileIds: [id] })).body.files).toMatchObject([{ name: 'été "1".html' }])
  expect((await ravi.as('GET', `/api/files/${id}`)).status).toBe(404)
  const { response } = await asha.as('GET', `/api/files/${id}`)
  expect(response.body).toBe(html.toString())
  // Never shown as a page, whatever it claims to be.
  expect(response.headers['content-type']).toBe('application/octet-stream')
  expect(response.headers['content-disposition']).toMatch(/^attachment/)
  expect((await upload(asha, `/api/channels/${secret}/files`, Buffer.alloc(5_000_001))).statusCode).toBe(413)
})

it('sends live updates and typing only to people in the group', async () => {
  const { asha, ravi, team } = await pair()
  const secret = await group(asha, team, { name: 'Just me', private: true })
  const general = (await list(asha, team))[0]!.id
  const connect = (p: Person) => new Promise<Socket>((resolve, reject) => {
    const socket = io(s.address, { transports: ['websocket'], forceNew: true, extraHeaders: { cookie: p.cookie, origin: PUBLIC_URL } })
    socket.on('connect', () => resolve(socket)).on('connect_error', reject)
  })
  const sockets = [await connect(asha), await connect(ravi)] as const
  const heard: unknown[][] = []
  sockets[1].onAny((...args) => void (args[0] !== 'presence' && heard.push(args)))
  sockets[0].emit('typing', secret)
  await say(asha, secret, 'shh')
  await new Promise((r) => setTimeout(r, 1200))
  expect(heard).toEqual([])
  sockets[0].emit('typing', general)
  await new Promise((r) => setTimeout(r, 200))
  await say(asha, general, 'hello')
  await new Promise((r) => setTimeout(r, 200))
  expect(heard).toEqual([['typing', { channelId: general, userId: asha.id }], ['channel:changed', general]])
  expect((await asha.as('GET', `/api/teams/${team}`)).body.members.map((m: { online: boolean }) => m.online)).toEqual([true, true])
  sockets.forEach((x) => x.close())
})

it('shuts a removed person out of every group at once', async () => {
  const { asha, ravi, team, general } = await pair()
  const direct = (await ravi.as('POST', `/api/teams/${team}/direct`, { userIds: [asha.id] })).body.id
  await asha.as('DELETE', `/api/teams/${team}/members/${ravi.id}`)
  for (const id of [general, direct]) expect((await ravi.as('GET', `/api/channels/${id}/messages`)).status).toBe(404)
  expect((await asha.as('GET', `/api/channels/${direct}/messages`)).status).toBe(200)
})
