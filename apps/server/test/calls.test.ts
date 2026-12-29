import { io, type Socket } from 'socket.io-client'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { PUBLIC_URL, startTestServer, type TestServer } from './helpers.ts'

let s: TestServer
const open: Socket[] = []
beforeAll(async () => void (s = await startTestServer({ env: { TURN_URL: 'turn:relay.example.test:3478', TURN_USERNAME: 'u', TURN_PASSWORD: 'p' } })))
afterEach(() => open.splice(0).forEach((socket) => socket.close()))
afterAll(() => s.stop())

type Person = Awaited<ReturnType<TestServer['person']>>
const next = <T>(socket: Socket, event: string) => new Promise<T>((resolve) => socket.once(event, (...all) => resolve((all.length > 1 ? all : all[0]) as T)))
const settle = () => new Promise((resolve) => setTimeout(resolve, 200))
/** Joins the way the page does on Vercel: with a ticket, and no cookie. */
async function connect(who: Person, ticket?: string) {
  ticket ??= (await who.as('POST', '/api/live-ticket')).body.ticket as string
  const socket = io(s.address, { transports: ['websocket'], reconnection: false, forceNew: true, extraHeaders: { origin: PUBLIC_URL }, auth: { ticket } })
  open.push(socket)
  await new Promise((resolve, reject) => { socket.on('connect', () => resolve(0)); socket.on('connect_error', reject) })
  return socket
}
const join = (socket: Socket, channel: string) => socket.emitWithAck('call:join', channel)
async function team() {
  const [asha, ravi, stranger] = [await s.person('Asha'), await s.person('Ravi'), await s.person('Stranger')]
  const id = await s.makeTeam(asha)
  await s.join(id, asha, ravi)
  const group = (await asha.as('POST', `/api/teams/${id}/channels`, { name: 'Food', userIds: [ravi.id] })).body.id as string
  return { id, asha, ravi, stranger, group }
}

describe('the live connection', () => {
  it('takes a ticket once, and never a made-up one', async () => {
    const asha = await s.person('Asha')
    const { ticket } = (await asha.as('POST', '/api/live-ticket')).body
    await connect(asha, ticket)
    await expect(connect(asha, ticket)).rejects.toThrow('sign in')
    await expect(connect(asha, 'made-up')).rejects.toThrow('sign in')
    expect((await s.call('POST', '/api/live-ticket')).status).toBe(401)
  })
})

describe('calls', () => {
  it('introduces two people, passes signals between them and says who is there', async () => {
    const { id, asha, ravi, group } = await team()
    const [a, r] = [await connect(asha), await connect(ravi)]
    expect(await join(a, group)).toMatchObject({ you: a.id, seats: [], servers: [{ urls: expect.stringContaining('stun') }, { username: 'u' }] })
    const arrived = next(a, 'call:joined')
    expect((await join(r, group)).seats).toMatchObject([{ id: a.id, name: 'Asha', muted: false, showing: null }])
    expect(await arrived).toMatchObject({ id: r.id, name: 'Ravi' })
    const signal = next(a, 'call:signal')
    r.emit('call:signal', a.id, { hello: 1 })
    expect(await signal).toEqual([r.id, { hello: 1 }])
    const state = next(a, 'call:state')
    r.emit('call:state', { muted: true, showing: 'nonsense' })
    expect(await state).toMatchObject({ id: r.id, muted: true, showing: null })
    expect((await asha.as('GET', `/api/channels/${group}`)).body.inCall.map((p: { name: string }) => p.name)).toEqual(['Asha', 'Ravi'])
    expect((await asha.as('GET', `/api/teams/${id}/channels`)).body.find((c: { id: string }) => c.id === group).calling).toBe(true)
    expect((await asha.as('GET', `/api/channels/${group}/messages`)).body.messages.filter((m: { body: string }) => m.body === 'Started a call.')).toHaveLength(1)
    const left = next(a, 'call:left')
    const him = r.id
    r.close()
    expect(await left).toBe(him)
  })

  it('keeps strangers out, and signals never leave the call', async () => {
    const { asha, ravi, stranger, group } = await team()
    const [a, r, x] = [await connect(asha), await connect(ravi), await connect(stranger)]
    await join(a, group)
    expect((await join(x, group)).error).toMatch(/doesn't exist/)
    const heard: unknown[] = []
    a.onAny((event) => event.startsWith('call:') && heard.push(event))
    x.emit('call:signal', a.id, 'hi')
    r.emit('call:signal', a.id, 'hi')
    await settle()
    expect(heard).toEqual([])
  })

  it('ends the call at once for someone who loses access', async () => {
    const { id, asha, ravi, group } = await team()
    const [a, r] = [await connect(asha), await connect(ravi)]
    await join(a, group); await join(r, group)
    let over = next(r, 'call:over'), left = next(a, 'call:left')
    await asha.as('DELETE', `/api/channels/${group}/members/${ravi.id}`)
    expect(await over).toMatch(/not in that group/)
    expect(await left).toBe(r.id)
    const general = (await asha.as('GET', `/api/teams/${id}/channels`)).body.find((c: { name: string }) => c.name !== 'Food').id
    await join(a, general); await join(r, general)
    over = next(r, 'call:over')
    await asha.as('DELETE', `/api/teams/${id}/members/${ravi.id}`)
    expect(await over).toMatch(/not in that group/)
  })

  it('rings a direct message, moves with you to another tab, and stops at six people', async () => {
    const { id, asha, ravi } = await team()
    const dm = (await asha.as('POST', `/api/teams/${id}/direct`, { userIds: [ravi.id] })).body.id
    const [a, r] = [await connect(asha), await connect(ravi)]
    const ring = next(r, 'call:ringing')
    await join(a, dm)
    expect(await ring).toEqual({ channelId: dm, teamId: id, name: 'Asha' })
    const over = next(a, 'call:over'), again = await connect(asha)
    await join(again, dm)
    expect(await over).toMatch(/somewhere else/)

    const people = await Promise.all(['B', 'C', 'D', 'E', 'F', 'G'].map((n) => s.person(n)))
    for (const p of people) await s.join(id, asha, p)
    const general = (await asha.as('GET', `/api/teams/${id}/channels`)).body.find((c: { name: string }) => c.name !== 'Food' && c.name !== 'Direct message').id
    const answers = await Promise.all((await Promise.all([asha, ...people].map((p) => connect(p)))).map((socket) => join(socket, general)))
    expect(answers.filter((x) => x.error)).toEqual([{ error: expect.stringMatching(/full/) }])
  })
})

describe('what people do together in a call', () => {
  const act = (socket: Socket, action: object) => socket.emitWithAck('call:do', action) as Promise<{ error?: string }>
  async function two() {
    const t = await team(), a = await connect(t.asha), r = await connect(t.ravi)
    await join(a, t.group); await join(r, t.group)
    return { ...t, a, r }
  }
  const bodies = async (who: Person, group: string) => (await who.as('GET', `/api/channels/${group}/messages`)).body.messages.map((m: { body: string }) => m.body) as string[]

  it('shows hands and looks, rolls dice fairly, and picks someone who is here', async () => {
    const { a, r } = await two()
    const hand = next(a, 'call:state')
    await act(r, { do: 'hand', up: true })
    expect(await hand).toMatchObject({ id: r.id, hand: expect.any(Number) })
    const look = next(a, 'call:state')
    r.emit('call:state', { muted: false, showing: 'camera', look: 'golden', saver: true })
    expect(await look).toMatchObject({ look: 'golden', saver: true, hand: expect.any(Number) })
    const roll = next<{ value: number }>(a, 'call:moment')
    // A value sent along is ignored.
    await act(r, { do: 'dice', value: 9 })
    expect((await roll).value).toBeLessThanOrEqual(6)
    const pick = next(r, 'call:moment')
    await act(a, { do: 'pick' })
    expect(await pick).toMatchObject({ kind: 'pick', name: 'Asha', picked: expect.stringMatching(/^(Asha|Ravi)$/) })
  })

  it('plays noughts and crosses by the rules', async () => {
    const { a, r } = await two()
    await act(a, { do: 'game' })
    expect(await act(a, { do: 'move', cell: 0 })).toEqual({})
    expect((await act(a, { do: 'move', cell: 1 })).error).toMatch(/Wait for someone/)
    expect((await act(r, { do: 'move', cell: 0 })).error).toMatch(/taken/)
    for (const [who, cell] of [[r, 3], [a, 1], [r, 4]] as const) expect(await act(who, { do: 'move', cell })).toEqual({})
    const end = next(r, 'call:room')
    await act(a, { do: 'move', cell: 2 })
    expect(await end).toMatchObject({ game: { over: { winner: { name: 'Asha' }, line: [0, 1, 2] }, nought: { name: 'Ravi' } } })
    expect((await act(r, { do: 'move', cell: 8 })).error).toMatch(/over/)
  })

  it('shares one whiteboard, which people who come later also see', async () => {
    const { a, r, asha, group } = await two()
    const id = crypto.randomUUID(), line = { do: 'draw', id, pen: 'red', size: 6, points: [1, 2, 3, 4] }
    const drawn = next(r, 'call:draw')
    expect(await act(a, line)).toEqual({})
    expect(await drawn).toMatchObject({ id, by: asha.id, points: [1, 2, 3, 4] })
    await act(a, { ...line, points: [5, 6] })
    expect((await act(r, line)).error).toMatch(/someone else/)
    expect((await act(r, { ...line, id: crypto.randomUUID(), pen: 'url(evil)' })).error).toBeTruthy()
    // His own lines are all that Undo takes back.
    await act(r, { do: 'undo' })
    r.close()
    const again = await connect(await s.person('Nobody'))
    expect((await join(again, group)).board).toBeUndefined()
    const [back] = [await connect(asha)]
    expect((await join(back, group)).board).toMatchObject([{ id, points: [1, 2, 3, 4, 5, 6] }])
  })

  it('counts down together, and puts the notes in the group when the last person leaves', async () => {
    const { a, r, asha, ravi, group } = await two()
    const room = next(r, 'call:room')
    await act(a, { do: 'timer', minutes: 25 })
    expect(await room).toMatchObject({ timer: { minutes: 25, name: 'Asha' }, now: expect.any(Number) })
    expect((await act(a, { do: 'timer', minutes: 9999 })).error).toBeTruthy()
    await act(a, { do: 'note', text: 'Buy lamps\nfor Diwali' })
    await act(r, { do: 'note', text: 'Ask Priya about the hall' })
    expect((await act(r, { do: 'note', text: '   ' })).error).toBe('Write something first.')
    a.emit('call:leave'); await settle()
    expect((await bodies(asha, group)).some((b) => b.includes('Notes from'))).toBe(false)
    r.emit('call:leave'); await settle()
    expect((await bodies(ravi, group)).filter((b) => b.includes('Notes from'))).toEqual(['**Notes from the call** (1 minute)\n- Buy lamps for Diwali (Asha)\n- Ask Priya about the hall (Ravi)'])
  })

  it('ignores people outside the call, and a flood from inside it', async () => {
    const { a, stranger } = await two()
    const x = await connect(stranger), heard: unknown[] = []
    a.on('call:moment', (m) => heard.push(m))
    expect((await act(x, { do: 'dice' })).error).toMatch(/not in this call/)
    const answers = await Promise.all(Array.from({ length: 30 }, () => act(a, { do: 'dice' })))
    expect(answers.filter((o) => o.error).length).toBeGreaterThan(15)
    expect(heard.length).toBeLessThan(12)
  })
})

describe('recordings', () => {
  const send = async (who: Person, group: string, body: Buffer) => {
    const { response } = await s.call('POST', `/api/channels/${group}/files`, { cookie: who.cookie, body, headers: { 'content-type': 'application/octet-stream', 'x-file-name': 'clip' } })
    return response.json() as { id: string; type: string }
  }
  const webm = (codec: string) => Buffer.concat([Buffer.from('1a45dfa3', 'hex'), Buffer.from(`....webm....${codec}....`), Buffer.alloc(100, 7)])
  it('knows sound from pictures by what is inside, and plays in parts', async () => {
    const { asha, group } = await team()
    expect((await send(asha, group, webm('V_VP8 A_OPUS'))).type).toBe('video/webm')
    expect((await send(asha, group, Buffer.from('....ftypmp42....soun...'))).type).toBe('audio/mp4')
    expect((await send(asha, group, Buffer.from('<script>webm</script>'))).type).toBe('application/octet-stream')
    // Sound data can hold any letters by chance.
    const clip = webm('A_OPUS..V_..'), { id, type } = await send(asha, group, clip)
    expect(type).toBe('audio/webm')
    const get = async (range?: string) => (await s.call('GET', `/api/files/${id}`, { cookie: asha.cookie, headers: range ? { range } : {} })).response
    const part = await get('bytes=4-9')
    expect([part.statusCode, part.headers['content-range'], part.rawPayload]).toEqual([206, `bytes 4-9/${clip.length}`, clip.subarray(4, 10)])
    expect((await get('bytes=100-')).rawPayload).toEqual(clip.subarray(100))
    expect((await get('bytes=9999-')).statusCode).toBe(416)
    expect([(await get()).statusCode, (await get()).rawPayload]).toEqual([200, clip])
  })
})
