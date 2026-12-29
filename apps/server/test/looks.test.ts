import { randomUUID } from 'node:crypto'
import { TERMS_VERSION } from '@collabtask/shared'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { nextDue } from '../src/clock.ts'
import { scrub } from '../src/problems.ts'
import { createWaker } from '../src/wake.ts'
import { startTestServer, type TestServer } from './helpers.ts'

let s: TestServer
beforeAll(async () => { s = await startTestServer() })
afterAll(() => s.stop())
const HOUR = 3_600_000

async function chat() {
  const asha = await s.person('Asha'), ravi = await s.person('Ravi')
  const team = await s.makeTeam(asha)
  await s.join(team, asha, ravi)
  const [group] = (await asha.as('GET', `/api/teams/${team}/channels`)).body
  return { asha, ravi, team, group: group.id as string }
}

it('sends a sticker on its own, tells people what it says, and never lets it be edited', async () => {
  const { asha, ravi, team, group } = await chat()
  const id = randomUUID()
  const sent = await asha.as('POST', `/api/channels/${group}/messages`, { id, sticker: 'lift/thanks', mentions: [ravi.id] })
  expect(sent.status).toBe(201)
  expect(sent.body).toMatchObject({ sticker: 'lift/thanks', body: '' })
  expect((await ravi.as('GET', `/api/teams/${team}/notifications`)).body[0].text).toBe('Sent a sticker: Thank you')
  expect((await asha.as('PATCH', `/api/messages/${id}`, { body: 'something else' })).status).toBe(409)
  expect((await asha.as('POST', `/api/channels/${group}/messages`, { id: randomUUID(), sticker: 'lift/thanks', body: 'and words' })).status).toBe(400)
  expect((await asha.as('POST', `/api/channels/${group}/messages`, { id: randomUUID(), sticker: '../../etc' })).status).toBe(400)
  await asha.as('DELETE', `/api/messages/${id}`)
  expect((await ravi.as('GET', `/api/channels/${group}/messages`)).body.messages.at(-1)).toMatchObject({ deleted: true, sticker: null })
})

it('shows a chosen picture, banner and a few words to the team, and only takes known ones', async () => {
  const { asha, ravi, team } = await chat()
  expect((await asha.as('PATCH', '/api/me', { avatar: '3', banner: 'aurora', jobTitle: 'Stage lead', about: 'Ask me about lights.' })).status).toBe(204)
  const seen = (await ravi.as('GET', `/api/teams/${team}`)).body.members.find((m: { userId: string }) => m.userId === asha.id)
  expect(seen).toMatchObject({ avatar: '3', banner: 'aurora', jobTitle: 'Stage lead', about: 'Ask me about lights.' })
  expect((await asha.as('PATCH', '/api/me', { avatar: 'https://elsewhere.test/x.png' })).status).toBe(400)
  expect((await asha.as('PATCH', '/api/me', { about: 'x'.repeat(161) })).status).toBe(400)
  expect((await asha.as('PATCH', '/api/me', { avatar: null })).status).toBe(204)
  expect((await asha.as('GET', '/api/me')).body.avatar).toBeNull()
})

it('keeps a balloon shape, starts round, and refuses unknown shapes', async () => {
  const { asha, team } = await chat()
  const make = (extra: object) => asha.as('POST', `/api/teams/${team}/projects`, { name: 'Fair', look: 'mint', ...extra })
  const { body: round } = await make({ key: 'AAA' })
  const { body: rocket } = await make({ key: 'BBB', shape: 'rocket' })
  expect((await make({ key: 'CCC', shape: 'submarine' })).status).toBe(400)
  expect((await asha.as('GET', `/api/projects/${round.id}`)).body).toMatchObject({ look: 'mint', shape: 'round' })
  await asha.as('PATCH', `/api/projects/${rocket.id}`, { shape: 'lantern' })
  const all = (await asha.as('GET', `/api/teams/${team}/projects`)).body
  expect(all.map((p: { shape: string }) => p.shape)).toEqual(['round', 'lantern'])
})

it('knows the next thing that is due, and nothing is due when nothing is planned', async () => {
  const own = await startTestServer()
  try {
    const asha = await own.person('Asha'), team = await own.makeTeam(asha)
    const [group] = (await asha.as('GET', `/api/teams/${team}/channels`)).body
    expect(await nextDue(own.db)).toBeNull()
    const at = new Date(Date.now() + 5 * HOUR)
    await asha.as('POST', `/api/channels/${group.id}/events`, { title: 'Fair', startsAt: at.toISOString() })
    expect((await nextDue(own.db))!.getTime()).toBe(at.getTime() - HOUR / 2)
    const sooner = new Date(Date.now() + HOUR)
    await asha.as('POST', `/api/channels/${group.id}/later`, { body: 'Hello', sendAt: sooner.toISOString() })
    expect((await nextDue(own.db))!.getTime()).toBe(sooner.getTime())
  } finally { await own.stop() }
})

it('really sends a scheduled message by itself, without checking all the time', async () => {
  const { asha, group } = await chat()
  await asha.as('POST', `/api/channels/${group}/later`, { body: 'On time', sendAt: new Date(Date.now() + 1500).toISOString() })
  await vi.waitFor(async () => expect((await asha.as('GET', `/api/channels/${group}/messages`)).body.messages.map((m: { body: string }) => m.body)).toContain('On time'), { timeout: 6000, interval: 200 })
})

it('does not leave something for a minute because it fell due while the last look was still going on', async () => {
  vi.useFakeTimers()
  try {
    let next: Date | null = null
    const looks: number[] = []
    const work = async () => {
      looks.push(Date.now())
      if (looks.length > 1) return void (next = null)
      // Looking takes a moment, and this became due in the middle of it.
      next = new Date(Date.now() + 3)
      vi.setSystemTime(Date.now() + 10)
    }
    const waker = createWaker(async () => next, work)
    await vi.advanceTimersByTimeAsync(50)
    expect(looks).toHaveLength(2)
    waker.stop()
  } finally { vi.useRealTimers() }
})

it('sleeps until the next thing, moves up for something sooner, and never spins on something stuck', async () => {
  vi.useFakeTimers()
  try {
    let next: Date | null = null
    const work = vi.fn(async () => {})
    const waker = createWaker(async () => next, work)
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(work).toHaveBeenCalledTimes(1)
    waker.by(new Date(Date.now() + 10 * 60_000))
    waker.by(new Date(Date.now() + 5 * 60_000))
    await vi.advanceTimersByTimeAsync(5 * 60_000 + 10)
    expect(work).toHaveBeenCalledTimes(2)
    next = new Date(Date.now() - 1000)
    waker.by(new Date())
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(work.mock.calls.length).toBeLessThanOrEqual(8)
    waker.stop()
  } finally { vi.useRealTimers() }
})

it('gives a code with every fault, and takes personal details out of reports', async () => {
  const missing = await s.call('GET', '/api/nothing-here', { cookie: (await s.person('Asha')).cookie })
  expect(missing.response.headers['x-request-id']).toMatch(/^[a-z0-9]{8}$/)
  expect(scrub('asha@example.test opened /t/3f0c1a52-1111-4222-8333-444455556666?task=x "Secret title"')).toBe('[email] opened /t/[id] [text]')
  expect(scrub('Failed query: insert into message\nparams: my secret,\nmore\n    at run (/srv/chat.ts:1:2)')).toBe('Failed query: insert into message\nparams: [text]\n    at run (/srv/chat.ts:1:2)')
  expect((await s.call('POST', '/api/problem', { body: { message: 'x is not a function', path: '/app' } })).status).toBe(204)
})

/** The smallest thing that reads as a JPEG of this size. */
const jpeg = (width: number, height: number) => {
  const size = Buffer.alloc(19)
  size.writeUInt16BE(0xffc0, 0); size.writeUInt16BE(17, 2); size[4] = 8
  size.writeUInt16BE(height, 5); size.writeUInt16BE(width, 7)
  return Buffer.concat([Buffer.from('ffd8', 'hex'), size, Buffer.from('ffd9', 'hex')])
}

it('keeps a photo of your own, shows it only to your teams, and forgets it when you pick something else', async () => {
  const { asha, ravi, team } = await chat()
  const stranger = await s.person('Kabir')
  const put = (body: Buffer) => s.call('PUT', '/api/me/photo', { cookie: asha.cookie, body, headers: { 'content-type': 'application/octet-stream' } })
  const first = await put(jpeg(512, 512))
  expect(first.status).toBe(200)
  const url = (avatar: string) => `/api/photos/${avatar.slice(6)}`
  expect((await ravi.as('GET', `/api/teams/${team}`)).body.members.find((m: { userId: string }) => m.userId === asha.id).avatar).toBe(first.body.avatar)
  const seen = await ravi.as('GET', url(first.body.avatar))
  expect([seen.status, seen.response.headers['content-type']]).toEqual([200, 'image/jpeg'])
  expect((await asha.as('GET', url(first.body.avatar))).status).toBe(200)
  expect((await stranger.as('GET', url(first.body.avatar))).status).toBe(404)
  expect((await s.call('GET', url(first.body.avatar))).status).toBe(401)

  // A new photo gets a new address, and the old one stops working.
  const second = await put(jpeg(400, 400))
  expect(second.body.avatar).not.toBe(first.body.avatar)
  expect((await ravi.as('GET', url(first.body.avatar))).status).toBe(404)
  expect((await asha.as('GET', '/api/me/data')).body.profile.photo).toMatch(/^data:image\/jpeg;base64,/)

  // Changing other things keeps it. Choosing a ready-made picture removes it.
  await asha.as('PATCH', '/api/me', { about: 'Hello' })
  expect((await asha.as('GET', '/api/me')).body.avatar).toBe(second.body.avatar)
  await asha.as('PATCH', '/api/me', { avatar: '2' })
  expect((await asha.as('GET', url(second.body.avatar))).status).toBe(404)
})

it('refuses photos that are not photos, or are far too big', async () => {
  const asha = await s.person('Asha')
  const put = (body: Buffer) => s.call('PUT', '/api/me/photo', { cookie: asha.cookie, body, headers: { 'content-type': 'application/octet-stream' } })
  for (const bad of [Buffer.from('<svg onload=alert(1)>'), Buffer.from('ffd8', 'hex'), jpeg(20_000, 20_000), jpeg(0, 10), Buffer.from('ffd8ff00ff', 'hex')]) expect((await put(bad)).status).toBe(400)
  expect((await put(Buffer.concat([jpeg(100, 100), Buffer.alloc(301_000)]))).status).toBe(413)
  expect((await asha.as('PATCH', '/api/me', { avatar: 'photo:3f0c1a52-1111-4222-8333-444455556666' })).status).toBe(400)
})

it('says which terms it asks for, so a page from another version can notice', async () => {
  expect((await s.call('GET', '/api/config')).body.termsVersion).toBe(TERMS_VERSION)
})

it('lets a whole class sign up at once from one address, but not a flood', async () => {
  const own = await startTestServer({ limits: true })
  try {
    const join = (n: number) => own.call('POST', '/api/auth/sign-up/email', { body: { name: `Pupil ${n}`, email: `pupil${n}@example.test`, password: 'nine lime balloons rise', termsVersion: TERMS_VERSION } })
    const answers: number[] = []
    for (let n = 0; n < 42; n++) answers.push((await join(n)).status)
    expect(answers.filter((a) => a === 200)).toHaveLength(40)
    expect(answers.slice(40)).toEqual([429, 429])
    const enter = () => own.call('POST', '/api/auth/sign-in/email', { body: { email: 'pupil1@example.test', password: 'a wrong guess entirely' } })
    const guesses: number[] = []
    for (let n = 0; n < 20; n++) guesses.push((await enter()).status)
    expect(guesses.at(-1)).toBe(429)
  } finally { await own.stop() }
}, 60_000)
