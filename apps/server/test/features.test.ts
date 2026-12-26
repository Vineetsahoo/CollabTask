import { randomUUID } from 'node:crypto'
import type { Away, Calendar, Checkin, Decision, FormDetail, Goal, Later, Load, Message, Notification, PageDetail, ProjectDetail, Round, Saved, TaskSummary } from '@collabtask/shared'
import { findPromise, nextRepeat, shiftDay } from '@collabtask/shared'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { isPushService, isQuiet } from '../src/alerts.ts'
import { askCheckins, remindAboutDueTasks, remindEvents, remindSaved, sendLater } from '../src/clock.ts'
import { createLive, type Live } from '../src/live.ts'
import { file, task, user } from '../src/schema.ts'
import { momentOf, nextOn } from '../src/time.ts'
import { joinEdits } from '../src/together.ts'
import { PUBLIC_URL, startTestServer, type TestServer } from './helpers.ts'

const pushed: { to: string; title: string; body: string; url: string }[] = []
let s: TestServer, live: Live
beforeAll(async () => {
  const send = async (to: { userId: string; endpoint: string }, p: { title: string; body: string; url: string }) => {
    if (to.endpoint.endsWith('/gone')) throw Object.assign(new Error('gone'), { statusCode: 410 })
    pushed.push({ to: to.userId, title: p.title, body: p.body, url: p.url })
  }
  s = await startTestServer({ sendPush: send })
  const { createServer } = await import('node:http')
  live = createLive(createServer(), PUBLIC_URL, s.db)
})
beforeEach(() => void (pushed.length = 0))
afterAll(() => s.stop())
type Person = Awaited<ReturnType<TestServer['person']>>
const today = new Date().toISOString().slice(0, 10)
const inMs = (ms: number) => new Date(Date.now() + ms).toISOString()
const HOUR = 3_600_000

/** Asha owns the team, Ravi is a member, Gita is a guest who was added to nothing. */
async function setup() {
  const [asha, ravi, gita] = [await s.person('Asha'), await s.person('Ravi'), await s.person('Gita')]
  const team = await s.makeTeam(asha)
  await s.join(team, asha, ravi)
  // Invited as a guest, so she starts in no group at all.
  await gita.as('POST', `/api/invites/${(await s.makeInvite(asha, team, { role: 'guest' })).key}/accept`)
  const project = (await asha.as('POST', `/api/teams/${team}/projects`, { name: 'Summer fair', key: 'FAIR', look: 'coral' })).body.id as string
  const p: ProjectDetail = (await asha.as('GET', `/api/projects/${project}`)).body
  const [general] = (await asha.as('GET', `/api/teams/${team}/channels`)).body
  const hidden = (await asha.as('POST', `/api/teams/${team}/channels`, { name: 'surprise', private: true })).body.id as string
  return { asha, ravi, gita, team, project, p, general: general.id as string, hidden }
}
const say = async (p: Person, channel: string, body: string, more = {}) => {
  const id = randomUUID()
  const { status, body: answer } = await p.as('POST', `/api/channels/${channel}/messages`, { id, body, ...more })
  if (status !== 201) throw new Error(answer.message)
  return id
}
const messages = async (p: Person, channel: string): Promise<Message[]> => (await p.as('GET', `/api/channels/${channel}/messages`)).body.messages
const one = async (p: Person, channel: string, id: string) => (await messages(p, channel)).find((m) => m.id === id)!
const add = async (p: Person, project: string, title: string, more = {}) => (await p.as('POST', `/api/projects/${project}/tasks`, { title, ...more })).body.id as string
const tasks = async (p: Person, project: string): Promise<TaskSummary[]> => (await p.as('GET', `/api/projects/${project}/tasks`)).body
const notices = async (p: Person, team: string): Promise<Notification[]> => (await p.as('GET', `/api/teams/${team}/notifications`)).body
const status = async (work: Promise<{ status: number }>) => (await work).status

describe('promises', () => {
  const saturday = '2026-12-26'
  it.each([
    ["I'll send the menu by Friday", 'Send the menu', '2027-01-01'],
    ['Sure! I’ll book the band before Tuesday', 'Book the band', '2026-12-28'],
    ["I'll finish the poster next friday", 'Finish the poster', '2027-01-01'],
    ['I can bring chairs on 5 Jan', 'Bring chairs', '2027-01-05'],
    ["I'll call them", 'Call them', null],
  ])('hears a promise in "%s"', (text, title, dueOn) => expect(findPromise(text, saturday)).toMatchObject({ title, dueOn }))
  it.each(["I'll be late tomorrow", 'Will you send it by Friday?', "I'll see you Monday", 'I can do that', 'We will do it by Friday', 'The band plays on Friday'])('leaves "%s" alone', (text) => expect(findPromise(text, saturday)).toBeNull())
  it('says when the words do not name the job', () => expect(findPromise("I'll do it by Friday", saturday)).toMatchObject({ vague: true, dueOn: '2027-01-01' }))

  it('becomes a task that says when it slips, and only for your own words', async () => {
    const { asha, ravi, team, project, general } = await setup()
    const said = await say(ravi, general, "I'll bring the tables by Friday")
    const id = await add(ravi, project, 'Bring the tables', { sourceMessageId: said, assigneeId: ravi.id, dueOn: shiftDay(today, -2), promised: true })
    const other = await add(asha, project, 'Not a promise', { sourceMessageId: said, assigneeId: ravi.id, dueOn: shiftDay(today, -2), promised: true })
    const list = await tasks(asha, project)
    expect(list.find((t) => t.id === id)!.promised).toBe(true)
    expect(list.find((t) => t.id === other)!.promised).toBe(false)
    await remindAboutDueTasks(live)
    await remindAboutDueTasks(live)
    expect((await notices(ravi, team)).filter((n) => n.taskId === id).map((n) => n.kind)).toEqual(['slipped'])
    const away: Away = (await asha.as('GET', `/api/teams/${team}/away`)).body
    expect(away.slipped.map((t) => t.id)).toEqual([id])
  })
})

describe('decisions', () => {
  it('lists what was decided, and shows where only to people who can go there', async () => {
    const { asha, ravi, gita, project, general, hidden } = await setup()
    const open = await say(asha, general, 'Blue tents, then'), secret = await say(asha, hidden, 'Dana gets the prize')
    expect(await status(asha.as('POST', '/api/decisions', { projectId: project, text: 'Blue tents', messageId: open }))).toBe(204)
    expect(await status(asha.as('POST', '/api/decisions', { projectId: project, text: 'Again', messageId: open }))).toBe(409)
    expect(await status(asha.as('POST', '/api/decisions', { projectId: project, text: 'The prize is settled', messageId: secret }))).toBe(409)
    expect(await status(asha.as('POST', '/api/decisions', { projectId: project, text: 'The prize is settled', messageId: secret, sure: true }))).toBe(204)
    // Ravi isn't in the private group, so he can't use its messages either.
    expect(await status(ravi.as('POST', '/api/decisions', { projectId: project, text: 'x', messageId: secret, sure: true }))).toBe(404)
    const seen: Decision[] = (await ravi.as('GET', `/api/projects/${project}/decisions`)).body
    expect(seen.map((d) => [d.text, d.source?.channelId ?? null, d.canRemove])).toEqual([['The prize is settled', null, false], ['Blue tents', general, false]])
    expect((await one(ravi, general, open)).decision).toMatchObject({ text: 'Blue tents' })
    expect(await status(gita.as('GET', `/api/projects/${project}/decisions`))).toBe(404)
    expect(await status(gita.as('POST', '/api/decisions', { projectId: project, text: 'x' }))).toBe(404)
    expect(await status(ravi.as('DELETE', `/api/decisions/${seen[1]!.id}`))).toBe(403)
    // Deleting the message keeps what was decided.
    await asha.as('DELETE', `/api/messages/${open}`)
    expect((await ravi.as('GET', `/api/projects/${project}/decisions`)).body[1]).toMatchObject({ text: 'Blue tents', source: null })
  })
})

describe('while you were away', () => {
  it('gathers what happened, hides what someone may not see, and goes away when read', async () => {
    const { asha, ravi, gita, team, project, general } = await setup()
    await s.db.update(user).set({ awayFrom: new Date(Date.now() + 1) }).where(eq(user.id, ravi.id))
    await new Promise((r) => setTimeout(r, 5))
    const m = await say(asha, general, 'Ravi, can you check?', { mentions: [ravi.id] })
    await asha.as('POST', '/api/decisions', { projectId: project, text: 'Doors open at ten', messageId: m })
    const t = await add(asha, project, 'Print posters')
    await asha.as('POST', `/api/tasks/${t}/done`, { done: true })
    await add(asha, project, 'Buy string', { assigneeId: ravi.id, dueOn: today })
    const away = async (p: Person): Promise<Away> => (await p.as('GET', `/api/teams/${team}/away`)).body
    const his = await away(ravi)
    expect(his).toMatchObject({ returned: true, decisions: [{ text: 'Doors open at ten' }], done: [{ title: 'Print posters', by: 'Asha' }], mine: [{ title: 'Buy string' }], notices: [{ kind: 'mention' }], busy: [{ channelId: general, messages: 1 }] })
    expect(await away(gita)).toMatchObject({ decisions: [], done: [], slipped: [], mine: [], busy: [] })
    expect(await status(ravi.as('POST', `/api/teams/${team}/away`))).toBe(204)
    expect(await away(ravi)).toMatchObject({ returned: false, decisions: [], done: [] })
    expect(await status((await s.person('Stranger')).as('GET', `/api/teams/${team}/away`))).toBe(404)
  })
})

describe('send later', () => {
  it('sends once, at its time, with its file, as the person who wrote it', async () => {
    const { asha, ravi, team, general } = await setup()
    const upload = await s.app.inject({ method: 'POST', url: `/api/channels/${general}/files`, headers: { origin: PUBLIC_URL, cookie: ravi.cookie, 'content-type': 'application/octet-stream', 'x-file-name': 'plan.txt' }, payload: Buffer.from('plan') })
    expect(await status(ravi.as('POST', `/api/channels/${general}/later`, { body: 'Good morning', sendAt: inMs(HOUR), fileIds: [upload.json().id], mentions: [asha.id] }))).toBe(204)
    expect(await status(ravi.as('POST', `/api/channels/${general}/later`, { body: 'Too late', sendAt: inMs(-HOUR) }))).toBe(400)
    const [waiting]: Later[] = (await ravi.as('GET', `/api/teams/${team}/later`)).body
    expect(waiting).toMatchObject({ body: 'Good morning', files: [{ name: 'plan.txt' }], problem: null })
    expect((await asha.as('GET', `/api/teams/${team}/later`)).body).toEqual([])
    for (const method of ['PATCH', 'DELETE']) expect(await status(asha.as(method, `/api/later/${waiting!.id}`, { body: 'Hacked' }))).toBe(404)
    await sendLater(s.db, live)
    expect(await messages(asha, general)).toHaveLength(0)
    await say(asha, general, 'Said while Ravi was asleep')
    const then = new Date(Date.now() + 2 * HOUR)
    await Promise.all([sendLater(s.db, live, then), sendLater(s.db, live, then), sendLater(s.db, live, then)])
    const sent = (await messages(asha, general)).filter((m) => m.body === 'Good morning')
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ author: { userId: ravi.id }, files: [{ name: 'plan.txt' }], mentions: [{ userId: asha.id }] })
    // Sending it must not mark the group as read for him.
    expect((await ravi.as('GET', `/api/teams/${team}/channels`)).body.find((c: { id: string }) => c.id === general).unread).toBe(1)
    expect((await ravi.as('GET', `/api/teams/${team}/later`)).body).toEqual([])
  })
  it('does not send into a group the writer has left, and tells them', async () => {
    const { asha, ravi, team, hidden } = await setup()
    await asha.as('POST', `/api/channels/${hidden}/members`, { userIds: [ravi.id] })
    await ravi.as('POST', `/api/channels/${hidden}/later`, { body: 'Surprise!', sendAt: inMs(HOUR) })
    await asha.as('DELETE', `/api/channels/${hidden}/members/${ravi.id}`)
    await sendLater(s.db, live, new Date(Date.now() + 2 * HOUR))
    expect(await messages(asha, hidden)).toEqual([])
    expect((await ravi.as('GET', `/api/teams/${team}/later`)).body[0].problem).toMatch(/aren't in this group/)
    expect((await notices(ravi, team))[0]).toMatchObject({ kind: 'unsent', channelId: null })
  })
  it('keeps a waiting file from being cleaned up', async () => {
    const { ravi, general } = await setup()
    const upload = () => s.app.inject({ method: 'POST', url: `/api/channels/${general}/files`, headers: { origin: PUBLIC_URL, cookie: ravi.cookie, 'content-type': 'application/octet-stream', 'x-file-name': 'a' }, payload: Buffer.from('a') })
    const [kept, dropped] = [(await upload()).json().id, (await upload()).json().id]
    await ravi.as('POST', `/api/channels/${general}/later`, { body: '', sendAt: inMs(HOUR), fileIds: [kept] })
    await s.db.update(file).set({ createdAt: new Date(Date.now() - 48 * HOUR) }).where(eq(file.uploadedBy, ravi.id))
    await upload()
    const left = (await s.db.select({ id: file.id }).from(file).where(eq(file.uploadedBy, ravi.id))).map((f) => f.id)
    expect(left).toContain(kept)
    expect(left).not.toContain(dropped)
  })
})

describe('saved messages', () => {
  it('reminds once, and disappears with access to the group', async () => {
    const { asha, ravi, team, hidden } = await setup()
    const m = await say(asha, hidden, 'The code is under the mat')
    expect(await status(ravi.as('PUT', `/api/messages/${m}/save`, {}))).toBe(404)
    await asha.as('POST', `/api/channels/${hidden}/members`, { userIds: [ravi.id] })
    expect(await status(ravi.as('PUT', `/api/messages/${m}/save`, { remindAt: inMs(HOUR) }))).toBe(204)
    const list = async (): Promise<Saved[]> => (await ravi.as('GET', `/api/teams/${team}/saved`)).body
    expect((await list())[0]).toMatchObject({ channelName: 'surprise', message: { id: m, saved: true } })
    expect((await one(asha, hidden, m)).saved).toBe(false)
    const then = new Date(Date.now() + 2 * HOUR)
    await remindSaved(live, then)
    await remindSaved(live, then)
    expect((await notices(ravi, team)).filter((n) => n.kind === 'reminder')).toHaveLength(1)
    await ravi.as('PUT', `/api/messages/${m}/save`, { remindAt: inMs(HOUR) })
    await asha.as('DELETE', `/api/channels/${hidden}/members/${ravi.id}`)
    await remindSaved(live, then)
    expect(await list()).toEqual([])
    expect((await notices(ravi, team)).filter((n) => n.kind === 'reminder')).toHaveLength(1)
  })
})

describe('forwarding', () => {
  it('goes only where you belong, asks first about private words, and never names the private group', async () => {
    const { asha, ravi, general, hidden } = await setup()
    const secret = await say(asha, hidden, 'We picked Dana'), open = await say(asha, general, 'Lunch is at one')
    const forward = (p: Person, m: string, channelId: string, more = {}) => p.as('POST', `/api/messages/${m}/forward`, { id: randomUUID(), channelId, ...more })
    expect(await status(forward(ravi, secret, general, { sure: true }))).toBe(404)
    expect(await status(forward(ravi, open, hidden))).toBe(404)
    expect(await status(forward(asha, secret, general))).toBe(409)
    expect(await status(forward(asha, secret, general, { sure: true, note: 'It is out now' }))).toBe(204)
    const last = (await messages(ravi, general)).at(-1)!
    expect(last).toMatchObject({ body: 'It is out now', author: { userId: asha.id }, forwarded: { author: 'Asha', body: 'We picked Dana', from: 'a private group' } })
    expect(JSON.stringify(last)).not.toContain('surprise')
    const upload = await s.app.inject({ method: 'POST', url: `/api/channels/${hidden}/files`, headers: { origin: PUBLIC_URL, cookie: asha.cookie, 'content-type': 'application/octet-stream', 'x-file-name': 'map.txt' }, payload: Buffer.from('map') })
    const withFile = await say(asha, hidden, '', { fileIds: [upload.json().id] })
    expect(await status(ravi.as('GET', `/api/files/${upload.json().id}`))).toBe(404)
    await forward(asha, withFile, general, { sure: true })
    const copy = (await messages(ravi, general)).at(-1)!.files[0]!
    expect(copy.name).toBe('map.txt')
    expect(await status(ravi.as('GET', `/api/files/${copy.id}`))).toBe(200)
    const elsewhere = await s.makeTeam(asha, 'Other team')
    const [there] = (await asha.as('GET', `/api/teams/${elsewhere}/channels`)).body
    expect(await status(forward(asha, open, there.id))).toBe(400)
  })
})

describe('polls', () => {
  it('counts one answer each, live, until it closes', async () => {
    const { asha, ravi, general, hidden } = await setup()
    const id = randomUUID()
    expect(await status(asha.as('POST', `/api/channels/${general}/polls`, { id, question: 'Which day?', options: ['Saturday', ' saturday '] }))).toBe(400)
    await asha.as('POST', `/api/channels/${general}/polls`, { id, question: 'Which day?', options: ['Saturday', 'Sunday'] })
    const [sat, sun] = (await one(ravi, general, id)).poll!.options.map((o) => o.id) as [string, string]
    const vote = (p: Person, optionIds: string[]) => status(p.as('PUT', `/api/messages/${id}/vote`, { optionIds }))
    expect(await vote(ravi, [sat, sun])).toBe(400)
    expect(await vote(ravi, [randomUUID()])).toBe(400)
    await Promise.all([vote(ravi, [sat]), vote(ravi, [sun]), vote(asha, [sun])])
    await vote(ravi, [sun])
    const poll = (await one(ravi, general, id)).poll!
    expect(poll).toMatchObject({ voters: 2, options: [{ votes: [] }, { votes: [{ name: 'Asha' }, { name: 'Ravi' }] }] })
    expect(await status(ravi.as('POST', `/api/messages/${id}/close`, { closed: true }))).toBe(403)
    await asha.as('POST', `/api/messages/${id}/close`, { closed: true })
    expect(await vote(ravi, [sat])).toBe(409)
    expect(await status(asha.as('PATCH', `/api/messages/${id}`, { body: 'Different question' }))).toBe(409)
    const inside = randomUUID()
    await asha.as('POST', `/api/channels/${hidden}/polls`, { id: inside, question: 'Who?', options: ['A', 'B'] })
    expect(await status(ravi.as('PUT', `/api/messages/${inside}/vote`, { optionIds: [] }))).toBe(404)
  })
})

describe('events', () => {
  it('tracks who is coming, reminds them, and shows up on the calendar', async () => {
    const { asha, ravi, gita, team, general, hidden } = await setup()
    const { id } = (await asha.as('POST', `/api/channels/${general}/events`, { title: 'Set-up day', place: 'The hall', startsAt: inMs(HOUR) })).body
    await asha.as('POST', `/api/channels/${hidden}/events`, { title: 'Secret meeting', startsAt: inMs(HOUR) })
    expect(await status(asha.as('POST', `/api/channels/${general}/events`, { title: 'Backwards', startsAt: inMs(2 * HOUR), endsAt: inMs(HOUR) }))).toBe(400)
    await ravi.as('PUT', `/api/messages/${id}/answer`, { answer: 'maybe' })
    expect((await one(asha, general, id)).event).toMatchObject({ place: 'The hall', answers: [{ name: 'Asha', answer: 'yes' }, { name: 'Ravi', answer: 'maybe' }] })
    const soon = new Date(Date.now() + HOUR - 20 * 60_000)
    await remindEvents(live)
    expect((await notices(ravi, team)).filter((n) => n.kind === 'event')).toEqual([])
    await remindEvents(live, soon)
    await remindEvents(live, soon)
    expect((await notices(ravi, team)).filter((n) => n.kind === 'event')).toHaveLength(1)
    const range = `from=${shiftDay(today, -1)}&to=${shiftDay(today, 2)}&tz=UTC`
    const his: Calendar = (await ravi.as('GET', `/api/teams/${team}/calendar?${range}`)).body
    expect(his.events.map((e) => [e.title, e.mine])).toEqual([['Set-up day', 'maybe']])
    expect((await gita.as('GET', `/api/teams/${team}/calendar?${range}`)).body).toEqual({ tasks: [], events: [] })
  })
})

describe('check-ins', () => {
  it('asks on the right days in the right place, and keeps answers together', async () => {
    const { asha, ravi, gita, team, general, hidden } = await setup()
    const daily = { question: 'What did you finish today?', days: [0, 1, 2, 3, 4, 5, 6], time: '17:00', timeZone: 'Asia/Kolkata' }
    expect(await status(gita.as('POST', `/api/channels/${general}/checkins`, daily))).toBe(404)
    expect(await status(ravi.as('POST', `/api/channels/${hidden}/checkins`, daily))).toBe(404)
    await ravi.as('POST', `/api/channels/${general}/checkins`, daily)
    const [c]: Checkin[] = (await ravi.as('GET', `/api/teams/${team}/checkins`)).body
    const at = new Date(c!.nextAt)
    expect(at.toISOString().slice(11, 16)).toBe('11:30')
    await askCheckins(live, new Date(at.getTime() - 60_000))
    expect(await messages(asha, general)).toEqual([])
    // Three days late, it still asks once.
    const late = new Date(at.getTime() + 72 * HOUR)
    await Promise.all([askCheckins(live, late), askCheckins(live, late)])
    const asked = await messages(asha, general)
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ kind: 'checkin', author: null, body: daily.question })
    expect((await notices(asha, team))[0]).toMatchObject({ kind: 'checkin', messageId: asked[0]!.id })
    await say(ravi, general, 'The posters', { parentId: asked[0]!.id })
    const rounds: Round[] = (await asha.as('GET', `/api/checkins/${c!.id}/rounds`)).body
    expect(rounds).toMatchObject([{ answers: [{ by: { name: 'Ravi' }, body: 'The posters' }], waiting: [{ name: 'Asha' }] }])
    expect(await status(gita.as('GET', `/api/checkins/${c!.id}/rounds`))).toBe(404)
  })
  it('keeps the same wall clock when the clocks change', () => {
    expect(momentOf('2026-03-28', '09:00', 'Europe/London').toISOString()).toBe('2026-03-28T09:00:00.000Z')
    expect(momentOf('2026-03-29', '09:00', 'Europe/London').toISOString()).toBe('2026-03-29T08:00:00.000Z')
    expect(nextOn([1], '09:00', 'America/New_York', new Date('2026-12-28T14:00:00Z')).toISOString()).toBe('2027-01-04T14:00:00.000Z')
  })
})

describe('alerts, mute and quiet hours', () => {
  const phone = (p: Person, end = p.id) => p.as('POST', '/api/me/devices', { endpoint: `https://fcm.googleapis.com/fcm/send/${end}`, keys: { p256dh: 'x', auth: 'y' } })
  const settle = () => new Promise((r) => setTimeout(r, 150))

  it('only sends to real alert services', async () => {
    for (const bad of ['http://fcm.googleapis.com/x', 'https://localhost/x', 'https://169.254.169.254/latest', 'https://fcm.googleapis.com.evil.example/x', 'https://evil.example/fcm.googleapis.com', 'https://fcm.googleapis.com:8443/x', 'https://user@fcm.googleapis.com/x']) expect(isPushService(bad)).toBe(false)
    for (const good of ['https://fcm.googleapis.com/fcm/send/a', 'https://updates.push.services.mozilla.com/wpush/v2/a', 'https://web.push.apple.com/a', 'https://wns2-pn1p.notify.windows.com/w/?token=a']) expect(isPushService(good)).toBe(true)
    const { ravi } = await setup()
    expect(await status(ravi.as('POST', '/api/me/devices', { endpoint: 'https://10.0.0.1/x', keys: { p256dh: 'x', auth: 'y' } }))).toBe(400)
  })
  it('follows each person\'s choice for a group', async () => {
    const { asha, ravi, team, general } = await setup()
    await phone(ravi)
    const choose = (alerts: string) => ravi.as('PATCH', `/api/channels/${general}/mine`, { alerts })
    await say(asha, general, 'Just talking')
    await settle()
    expect(pushed).toEqual([])
    await say(asha, general, 'Ravi!', { mentions: [ravi.id] })
    await vi.waitFor(() => expect(pushed).toMatchObject([{ to: ravi.id, title: 'Asha mentioned you', body: 'Ravi!', url: expect.stringContaining(`/t/${team}/chat/${general}`) }]))
    await choose('all')
    await say(asha, general, 'Everyone hears this')
    await vi.waitFor(() => expect(pushed.at(-1)).toMatchObject({ title: 'Asha in general', body: 'Everyone hears this' }))
    pushed.length = 0
    await choose('none')
    await say(asha, general, 'Ravi?', { mentions: [ravi.id] })
    await settle()
    expect(pushed).toEqual([])
    const mine = (await ravi.as('GET', `/api/teams/${team}/channels`)).body.find((c: { id: string }) => c.id === general)
    expect(mine).toMatchObject({ alerts: 'none', unread: 4 })
  })
  it('alerts for every direct message, and forgets browsers that are gone', async () => {
    const { asha, ravi, team } = await setup()
    await phone(ravi)
    await phone(ravi, 'gone')
    const { id } = (await asha.as('POST', `/api/teams/${team}/direct`, { userIds: [ravi.id] })).body
    await say(asha, id, 'Are you up?')
    await vi.waitFor(() => expect(pushed).toMatchObject([{ title: 'Asha', body: 'Are you up?' }]))
    await vi.waitFor(async () => expect((await s.db.execute(sql`select endpoint from device where user_id = ${ravi.id}`)).rows).toHaveLength(1))
  })
  it('holds alerts back in quiet hours without hiding anything', async () => {
    const { asha, ravi, team, general } = await setup()
    await phone(ravi)
    expect(await status(ravi.as('PATCH', '/api/me', { statusText: 'In class', statusUntil: inMs(HOUR), statusQuiet: true }))).toBe(204)
    await say(asha, general, 'Ravi, look', { mentions: [ravi.id] })
    await settle()
    expect(pushed).toEqual([])
    expect((await notices(ravi, team))[0]).toMatchObject({ kind: 'mention', read: false })
    const members = (await asha.as('GET', `/api/teams/${team}`)).body.members
    expect(members.find((m: { userId: string }) => m.userId === ravi.id).status).toMatchObject({ text: 'In class', quiet: true })
    await ravi.as('PATCH', '/api/me', { statusUntil: inMs(-HOUR) })
    expect((await ravi.as('GET', '/api/me')).body.status).toBeNull()
    await say(asha, general, 'Ravi, now?', { mentions: [ravi.id] })
    await vi.waitFor(() => expect(pushed).toHaveLength(1))
  })
  it('knows a night that passes midnight, where the person is', () => {
    const u = { statusText: '', statusUntil: null, statusQuiet: false, quietFrom: '22:00', quietTo: '07:00', timeZone: 'Asia/Kolkata' }
    expect(['16:29', '16:30', '01:29', '01:30'].map((t) => isQuiet(u, new Date(`2026-12-26T${t}:00Z`)))).toEqual([false, true, true, false])
  })
})

describe('repeating tasks', () => {
  it('makes the next one when it is finished, exactly once', async () => {
    const { asha, ravi, project } = await setup()
    const id = await add(asha, project, 'Water the plants', { dueOn: today, startsOn: shiftDay(today, -1), repeat: 'weekly', assigneeId: ravi.id, labels: ['garden'] })
    await Promise.all([ravi.as('POST', `/api/tasks/${id}/done`, { done: true }), asha.as('POST', `/api/tasks/${id}/done`, { done: true })])
    await asha.as('POST', `/api/tasks/${id}/done`, { done: false })
    await asha.as('POST', `/api/tasks/${id}/done`, { done: true })
    const all = await tasks(asha, project)
    expect(all).toHaveLength(2)
    expect(all.find((t) => t.id !== id)).toMatchObject({ title: 'Water the plants', kind: 'todo', dueOn: shiftDay(today, 7), startsOn: shiftDay(today, 6), repeat: 'weekly', labels: ['garden'], assignee: { userId: ravi.id }, key: 'FAIR-2' })
  })
  it('gives every task its own number when several repeat at once', async () => {
    const { asha, project, p } = await setup()
    const ids = await Promise.all(['A', 'B', 'C'].map((t) => add(asha, project, t, { repeat: 'daily', dueOn: today })))
    await asha.as('POST', `/api/projects/${project}/tasks/bulk`, { ids, changes: { columnId: p.columns.at(-1)!.id } })
    expect(new Set((await tasks(asha, project)).map((t) => t.key)).size).toBe(6)
  })
  it('comes back to the 31st after a short month', () => {
    expect(nextRepeat('2027-01-31', 'monthly', 31, '2027-01-31')).toBe('2027-02-28')
    expect(nextRepeat('2027-02-28', 'monthly', 31, '2027-02-28')).toBe('2027-03-31')
    expect(nextRepeat('2026-12-25', 'weekdays', 25, '2026-12-25')).toBe('2026-12-28')
    expect(nextRepeat('2026-01-05', 'weekly', 5, '2026-12-26')).toBe('2026-12-28')
  })
})

describe('planning', () => {
  it('keeps start and end in order, and says which tasks are waited for', async () => {
    const { asha, project } = await setup()
    expect(await status(asha.as('POST', `/api/projects/${project}/tasks`, { title: 'x', startsOn: '2026-02-02', dueOn: '2026-02-01' }))).toBe(400)
    const [a, b] = [await add(asha, project, 'A', { startsOn: '2026-02-01', dueOn: '2026-02-10' }), await add(asha, project, 'B')]
    expect(await status(asha.as('PATCH', `/api/tasks/${a}`, { startsOn: '2026-02-11' }))).toBe(400)
    await asha.as('PATCH', `/api/tasks/${a}`, { dueOn: '2026-01-20' })
    await asha.as('POST', `/api/tasks/${a}/links`, { toId: b, kind: 'blocks' })
    const all = await tasks(asha, project)
    expect(all.find((t) => t.id === a)).toMatchObject({ startsOn: '2026-01-20', dueOn: '2026-01-20', waitsFor: [] })
    expect(all.find((t) => t.id === b)).toMatchObject({ blocked: true, waitsFor: [a] })
  })
  it('checks a field\'s value, and forgets it when the field goes', async () => {
    const { asha, ravi, gita, project } = await setup()
    const field = (data: object, p = asha) => status(p.as('POST', `/api/projects/${project}/fields`, data))
    expect(await field({ name: 'Size', kind: 'choice', options: [] })).toBe(400)
    expect(await field({ name: 'Size', kind: 'choice', options: ['S', 'L'] })).toBe(204)
    expect(await field({ name: 'size', kind: 'text' })).toBe(409)
    expect(await field({ name: 'Cost', kind: 'number' }, gita)).toBe(404)
    expect(await field({ name: 'Cost', kind: 'number' }, ravi)).toBe(204)
    const { fields }: ProjectDetail = (await asha.as('GET', `/api/projects/${project}`)).body
    const [size, cost] = [fields.find((f) => f.name === 'Size')!.id, fields.find((f) => f.name === 'Cost')!.id]
    const t = await add(asha, project, 'Tent', { fields: { [size]: 'L' } })
    const set = (values: object) => status(asha.as('PATCH', `/api/tasks/${t}`, { fields: values }))
    expect(await set({ [size]: 'XXL' })).toBe(400)
    expect(await set({ [cost]: 'lots' })).toBe(400)
    expect(await set({ [randomUUID()]: 'x' })).toBe(400)
    expect(await set({ [cost]: 250 })).toBe(204)
    expect((await tasks(asha, project))[0]!.fields).toEqual({ [size]: 'L', [cost]: 250 })
    await asha.as('DELETE', `/api/projects/${project}/fields/${size}`)
    expect(await set({ [cost]: null })).toBe(204)
    expect((await tasks(asha, project))[0]!.fields).toEqual({})
  })
  it('starts a project from a template, ready-made or saved', async () => {
    const { asha, ravi, gita, team, project } = await setup()
    const make = async (template: string, key: string, p = asha) => p.as('POST', `/api/teams/${team}/projects`, { name: key, key, look: 'lime', template })
    const event = (await make('event', 'EVT')).body.id
    expect((await tasks(asha, event)).length).toBeGreaterThan(5)
    const next = await add(asha, event, 'One more')
    expect((await tasks(asha, event)).find((t) => t.id === next)!.key).toBe('EVT-9')
    expect((await make('nope', 'NOPE')).status).toBe(404)
    const t = await add(asha, project, 'Order tents', { assigneeId: ravi.id, dueOn: today, priority: 'high' })
    await asha.as('POST', `/api/tasks/${t}/done`, { done: true })
    await ravi.as('POST', `/api/projects/${project}/template`, { name: 'Every fair' })
    const [saved] = (await asha.as('GET', `/api/teams/${team}/templates`)).body
    expect(saved).toMatchObject({ name: 'Every fair', tasks: 1, by: 'Ravi' })
    const copy = (await make(saved.id, 'COPY')).body.id
    expect(await tasks(asha, copy)).toMatchObject([{ title: 'Order tents', priority: 'high', kind: 'todo', assignee: null, dueOn: null, completedAt: null }])
    // Another team's template can't be used, even with its id.
    const zed = await s.person('Zed'), other = await s.makeTeam(zed)
    expect((await zed.as('POST', `/api/teams/${other}/projects`, { name: 'x', key: 'XX', look: 'lime', template: saved.id })).status).toBe(404)
    expect(await status(gita.as('GET', `/api/teams/${team}/templates`))).toBe(403)
    expect(await status(zed.as('DELETE', `/api/templates/${saved.id}`))).toBe(404)
  })
  it('counts each person\'s open work, and moves goals as tasks finish', async () => {
    const { asha, ravi, gita, team, project } = await setup()
    const t = await add(asha, project, 'Late one', { assigneeId: ravi.id, dueOn: shiftDay(today, -3), estimate: 3 })
    await add(asha, project, 'Someday', { assigneeId: ravi.id })
    await add(asha, project, 'Far off', { assigneeId: ravi.id, dueOn: shiftDay(today, 30), estimate: 2 })
    const load = async (): Promise<Load> => (await asha.as('GET', `/api/teams/${team}/workload?tz=UTC`)).body.find((l: Load) => l.userId === ravi.id)
    expect(await load()).toMatchObject({ late: 1, thisWeek: 0, later: 1, undated: 1, points: 5 })
    expect(await status(ravi.as('POST', `/api/teams/${team}/goals`, { name: 'A great fair', projectIds: [project] }))).toBe(204)
    const goal = async (): Promise<Goal> => (await asha.as('GET', `/api/teams/${team}/goals`)).body[0]
    expect(await goal()).toMatchObject({ done: 0, total: 3, owner: { name: 'Ravi' } })
    await asha.as('POST', `/api/tasks/${t}/done`, { done: true })
    expect(await goal()).toMatchObject({ done: 1, total: 3, projects: [{ name: 'Summer fair', done: 1 }] })
    expect(await load()).toMatchObject({ late: 0, points: 2 })
    expect((await asha.as('GET', `/api/teams/${team}/workload?tz=UTC`)).body.find((l: Load) => l.userId === asha.id)).toMatchObject({ late: 0, undated: 0 })
    for (const path of ['goals', 'workload']) expect(await status(gita.as('GET', `/api/teams/${team}/${path}`))).toBe(403)
    const zed = await s.person('Zed'), other = await s.makeTeam(zed)
    expect(await status(zed.as('POST', `/api/teams/${other}/goals`, { name: 'x', projectIds: [project] }))).toBe(400)
  })
  it('only takes real places on the hill', async () => {
    const { asha, project } = await setup()
    const t = await add(asha, project, 'Tents')
    expect(await status(asha.as('PATCH', `/api/tasks/${t}`, { hill: 101 }))).toBe(400)
    await asha.as('PATCH', `/api/tasks/${t}`, { hill: 40 })
    expect((await tasks(asha, project))[0]!.hill).toBe(40)
  })
})

describe('request forms', () => {
  it('turns a stranger\'s request into a task, and tells them nothing', async () => {
    const { asha, ravi, gita, team, project } = await setup()
    await asha.as('PUT', `/api/projects/${project}/form`, { title: 'Ask for a stall', intro: 'Tell us what you need.' })
    const form = async (p = asha): Promise<FormDetail> => (await p.as('GET', `/api/projects/${project}/form`)).body.form
    const token = (await form()).url.split('/').at(-1)!
    const shown = await s.call('GET', `/api/forms/${token}`)
    expect(shown.body).toEqual({ title: 'Ask for a stall', intro: 'Tell us what you need.' })
    const send = (data: object, t = token) => s.call('POST', `/api/forms/${t}`, { body: { title: 'A stall for cakes', name: 'Meera', ...data }, headers: { origin: 'https://elsewhere.example' } })
    expect((await send({ title: '' })).status).toBe(400)
    const sent = await send({ contact: 'meera@example.test', wantedOn: today, details: 'By the gate' })
    expect(sent.status).toBe(204)
    expect(sent.body).toBeUndefined()
    expect((await send({ website: 'http://spam.example' })).status).toBe(204)
    expect((await form()).entries).toHaveLength(1)
    expect(await tasks(asha, project)).toEqual([])
    expect((await notices(asha, team))[0]).toMatchObject({ kind: 'form', projectId: project, text: 'Meera: A stall for cakes' })
    expect(await notices(ravi, team)).toEqual([])
    expect(await status(gita.as('GET', `/api/projects/${project}/form`))).toBe(404)
    const entry = (await form(ravi)).entries[0]!
    expect(await status(gita.as('POST', `/api/requests/${entry.id}/accept`, {}))).toBe(404)
    const both = await Promise.all([asha, ravi].map((p) => status(p.as('POST', `/api/requests/${entry.id}/accept`, { assigneeId: ravi.id }))))
    expect(both.sort()).toEqual([201, 404])
    expect(await tasks(asha, project)).toMatchObject([{ title: 'A stall for cakes', dueOn: today, assignee: { userId: ravi.id } }])
    const calendar: Calendar = (await ravi.as('GET', `/api/teams/${team}/calendar?from=${today}&to=${today}&tz=UTC`)).body
    expect(calendar.tasks.map((t) => t.title)).toEqual(['A stall for cakes'])
    await asha.as('POST', `/api/projects/${project}/form/new-link`)
    expect((await send({})).status).toBe(404)
    await asha.as('PUT', `/api/projects/${project}/form`, { title: 'Ask for a stall', open: false })
    expect((await send({}, (await form()).url.split('/').at(-1))).status).toBe(404)
  })
  it('limits how much one address can send', async () => {
    const limited = await startTestServer({ limits: true })
    const statuses = []
    for (let i = 0; i < 7; i++) statuses.push((await limited.call('POST', '/api/forms/unknown', { body: { title: 'x', name: 'y' } })).status)
    await limited.stop()
    expect(statuses).toEqual([404, 404, 404, 404, 404, 429, 429])
  })
})

describe('shared pages', () => {
  it('puts two people\'s edits together, and keeps both when they clash', () => {
    const base = 'Plan\n\nTents: ?\n\nFood: ?'
    expect(joinEdits('Plan\n\nTents: 12\n\nFood: ?', base, 'Plan\n\nTents: ?\n\nFood: dosa')).toEqual({ body: 'Plan\n\nTents: 12\n\nFood: dosa', doubled: false })
    const clash = joinEdits('Plan\n\nTents: 12\n\nFood: ?', base, 'Plan\n\nTents: 9\n\nFood: ?')
    expect(clash).toEqual({ body: 'Plan\n\nTents: 9\nTents: 12\n\nFood: ?', doubled: true })
  })
  it('follows the rules of its group or project', async () => {
    const { asha, ravi, gita, team, project, hidden, general } = await setup()
    const make = async (p: Person, place: object) => p.as('POST', `/api/teams/${team}/pages`, { title: 'Notes', ...place })
    const open = (await make(asha, { projectId: project })).body.id, secret = (await make(asha, { channelId: hidden })).body.id
    expect((await make(ravi, { channelId: hidden })).status).toBe(404)
    expect((await make(asha, {})).status).toBe(400)
    expect((await make(asha, { channelId: general, projectId: project })).status).toBe(400)
    expect((await ravi.as('GET', `/api/teams/${team}/pages`)).body.map((p: { id: string }) => p.id)).toEqual([open])
    expect((await gita.as('GET', `/api/teams/${team}/pages`)).body).toEqual([])
    for (const [method, path] of [['GET', ''], ['PUT', ''], ['DELETE', ''], ['GET', '/versions']] as const) expect(await status(ravi.as(method, `/api/pages/${secret}${path}`, method === 'PUT' ? { title: 'x', body: '', version: 1 } : undefined))).toBe(404)
    // The private page's name isn't in the team's history either.
    expect(JSON.stringify((await ravi.as('GET', `/api/teams/${team}/activity`)).body)).not.toContain(secret)
    await asha.as('PUT', `/api/projects/${project}/guests/${gita.id}`, { added: true })
    expect(await status(gita.as('GET', `/api/pages/${open}`))).toBe(200)
    expect(await status(gita.as('PUT', `/api/pages/${open}`, { title: 'x', body: '', version: 1 }))).toBe(403)
  })
  it('saves together, keeps versions, and only draws cards for tasks the reader may see', async () => {
    const { asha, ravi, team, project, general } = await setup()
    await add(asha, project, 'Order tents')
    const id = (await asha.as('POST', `/api/teams/${team}/pages`, { title: 'Plan', channelId: general })).body.id
    const save = async (p: Person, body: string, version: number, title = 'Plan') => (await p.as('PUT', `/api/pages/${id}`, { title, body, version })).body
    expect(await save(asha, 'One\n\nTwo', 1)).toMatchObject({ version: 2, joined: false })
    expect(await save(asha, 'One, see FAIR-1\n\nTwo', 2)).toMatchObject({ version: 3 })
    expect(await save(ravi, 'One\n\nTwo\n\nThree', 2, 'Our plan')).toMatchObject({ version: 4, joined: true, doubled: false })
    const seen: PageDetail = (await ravi.as('GET', `/api/pages/${id}`)).body
    expect(seen).toMatchObject({ title: 'Our plan', body: 'One, see FAIR-1\n\nTwo\n\nThree', tasks: [{ key: 'FAIR-1', title: 'Order tents', done: false }] })
    expect((await asha.as('GET', `/api/pages/${id}/versions`)).body.map((v: { by: string }) => v.by)).toEqual(['Ravi', 'Asha', 'Asha', 'Asha'])
    const helper = await s.person('Helper')
    await s.join(team, asha, helper, 'guest')
    await asha.as('POST', `/api/channels/${general}/members`, { userIds: [helper.id] })
    expect((await helper.as('GET', `/api/pages/${id}`)).body.tasks).toEqual([])
  })
})

it('leaves no way in for someone who is not in the team', async () => {
  const { asha, team, project, general } = await setup()
  const m = await say(asha, general, 'Hello'), t = await add(asha, project, 'x')
  const zed = await s.person('Zed')
  const tries: [string, string, object?][] = [
    ['GET', `/api/teams/${team}/later`], ['GET', `/api/teams/${team}/saved`], ['GET', `/api/teams/${team}/checkins`], ['GET', `/api/teams/${team}/pages`], ['GET', `/api/teams/${team}/goals`],
    ['GET', `/api/teams/${team}/templates`], ['GET', `/api/teams/${team}/workload`], ['GET', `/api/teams/${team}/calendar?from=${today}&to=${today}`], ['GET', `/api/projects/${project}/form`], ['GET', `/api/projects/${project}/form/qr`],
    ['POST', `/api/projects/${project}/template`, { name: 'x' }], ['POST', `/api/projects/${project}/fields`, { name: 'x', kind: 'text' }], ['PUT', `/api/projects/${project}/form`, { title: 'x' }],
    ['PATCH', `/api/channels/${general}/mine`, { starred: true }], ['POST', `/api/channels/${general}/later`, { body: 'x', sendAt: inMs(HOUR) }], ['POST', `/api/channels/${general}/polls`, { id: randomUUID(), question: 'x', options: ['a', 'b'] }],
    ['POST', `/api/channels/${general}/events`, { title: 'x', startsAt: inMs(HOUR) }], ['PUT', `/api/messages/${m}/save`, {}], ['POST', `/api/messages/${m}/forward`, { id: randomUUID(), channelId: general }],
    ['PUT', `/api/messages/${m}/vote`, { optionIds: [] }], ['PUT', `/api/messages/${m}/answer`, { answer: 'yes' }], ['PATCH', `/api/tasks/${t}`, { hill: 3 }], ['POST', '/api/decisions', { projectId: project, text: 'x' }],
  ]
  for (const [method, url, data] of tries) expect([url, await status(zed.as(method, url, data))]).toEqual([url, 404])
  expect((await s.db.select().from(task).where(eq(task.id, t)))[0]!.hill).toBeNull()
})
