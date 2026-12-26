import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import type { Activity, ProjectDetail, Report, TaskDetail, TaskSummary } from '@collabtask/shared'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { remindAboutDueTasks } from '../src/history.ts'
import { createLive } from '../src/live.ts'
import { PUBLIC_URL, startTestServer, type TestServer } from './helpers.ts'

let s: TestServer
beforeAll(async () => void (s = await startTestServer()))
afterAll(() => s.stop())
type Person = Awaited<ReturnType<TestServer['person']>>
const today = new Date().toISOString().slice(0, 10)
const span = `from=${new Date(Date.now() - 6 * 86_400_000).toISOString().slice(0, 10)}&to=${today}`

async function setup(role?: string) {
  const [asha, ravi] = [await s.person('Asha'), await s.person('Ravi')]
  const team = await s.makeTeam(asha)
  await s.join(team, asha, ravi, role)
  const id = (await asha.as('POST', `/api/teams/${team}/projects`, { name: 'Summer fair', key: 'FAIR', look: 'coral' })).body.id as string
  const p: ProjectDetail = (await asha.as('GET', `/api/projects/${id}`)).body
  const [todo, doing, , done] = p.columns.map((c) => c.id) as [string, string, string, string]
  return { asha, ravi, team, id, todo, doing, done }
}
const add = async (p: Person, project: string, title: string, more = {}) => (await p.as('POST', `/api/projects/${project}/tasks`, { title, ...more })).body.id as string
const tasks = async (p: Person, project: string): Promise<TaskSummary[]> => (await p.as('GET', `/api/projects/${project}/tasks`)).body
const detail = async (p: Person, id: string): Promise<TaskDetail> => (await p.as('GET', `/api/tasks/${id}`)).body
const history = async (p: Person, team: string, q = ''): Promise<Activity[]> => (await p.as('GET', `/api/teams/${team}/activity${q}`)).body

it('numbers tasks without gaps or repeats when many are made at once', async () => {
  const { asha, id } = await setup()
  await Promise.all(Array.from({ length: 10 }, (_, i) => add(asha, id, `Task ${i}`)))
  const keys = (await tasks(asha, id)).map((t) => t.key).sort()
  expect(keys).toEqual(Array.from({ length: 10 }, (_, i) => `FAIR-${i + 1}`).sort())
})

it('keeps card order exact, even when two people move cards at once', async () => {
  const { asha, ravi, id, todo, doing } = await setup()
  const [a, b, c, d] = [await add(asha, id, 'A'), await add(asha, id, 'B'), await add(asha, id, 'C'), await add(asha, id, 'D')]
  const titles = async (column: string) => (await tasks(asha, id)).filter((t) => t.columnId === column).map((t) => t.title)
  await asha.as('POST', `/api/tasks/${d}/move`, { columnId: todo, beforeId: a })
  expect(await titles(todo)).toEqual(['D', 'A', 'B', 'C'])
  await Promise.all([
    asha.as('POST', `/api/tasks/${a}/move`, { columnId: doing, beforeId: null }),
    ravi.as('POST', `/api/tasks/${b}/move`, { columnId: doing, beforeId: null }),
    ravi.as('POST', `/api/tasks/${c}/move`, { columnId: todo, beforeId: d }),
  ])
  expect(await titles(todo)).toEqual(['C', 'D'])
  expect((await titles(doing)).sort()).toEqual(['A', 'B'])
})

it('ticks a task off and back on, moving it between columns', async () => {
  const { asha, id, todo, done } = await setup()
  const t = await add(asha, id, 'Book the band')
  const tick = async (value: boolean) => { await asha.as('POST', `/api/tasks/${t}/done`, { done: value }); return detail(asha, t) }
  expect(await tick(true)).toMatchObject({ columnId: done, completedAt: expect.any(String) })
  expect(await tick(true)).toMatchObject({ columnId: done })
  expect(await tick(false)).toMatchObject({ columnId: todo, completedAt: null })
})

it('writes down who changed what, from what, to what', async () => {
  const { asha, ravi, team, id, done } = await setup()
  const t = await add(asha, id, 'Book the band')
  await ravi.as('PATCH', `/api/tasks/${t}`, { priority: 'urgent', assigneeId: ravi.id, title: 'Book the brass band' })
  await ravi.as('PATCH', `/api/tasks/${t}`, { priority: 'urgent' })
  await ravi.as('POST', `/api/tasks/${t}/move`, { columnId: done, beforeId: null })
  const log = (await history(asha, team, `?taskId=${t}`)).map((a) => [a.actor?.name, a.kind, a.from, a.to])
  expect(log).toEqual([
    ['Ravi', 'moved', 'To do', 'Done'],
    ['Ravi', 'assignee', null, 'Ravi'],
    ['Ravi', 'priority', 'medium', 'urgent'],
    ['Ravi', 'title', 'Book the band', 'Book the brass band'],
    ['Asha', 'created', null, null],
  ])
  expect((await detail(asha, t)).completedAt).not.toBeNull()
  // History outlives the task it is about.
  await asha.as('DELETE', `/api/tasks/${t}`)
  expect((await history(asha, team))[0]).toMatchObject({ kind: 'deleted', taskKey: 'FAIR-1', title: 'Book the brass band' })
})

it('keeps guests to the projects they were added to, and out of editing', async () => {
  const { asha, ravi: guest, team, id, done } = await setup('guest')
  const t = await add(asha, id, 'Secret surprise')
  await asha.as('POST', `/api/tasks/${t}/time`, { startedAt: new Date(Date.now() - 3_600_000).toISOString(), minutes: 30, note: '' })
  expect((await guest.as('GET', `/api/teams/${team}/projects`)).body).toEqual([])
  for (const url of [`/api/projects/${id}`, `/api/projects/${id}/tasks`, `/api/tasks/${t}`]) expect((await guest.as('GET', url)).status).toBe(404)
  expect((await guest.as('POST', `/api/tasks/${t}/timer`)).status).toBe(404)
  expect((await guest.as('GET', `/api/teams/${team}/search?q=secret`)).body.tasks).toEqual([])
  expect(await history(guest, team)).toEqual([])
  expect((await guest.as('GET', `/api/teams/${team}/report?${span}`)).body).toMatchObject({ created: 0, minutes: 0, projects: [], people: [] })
  expect((await asha.as('PATCH', `/api/tasks/${t}`, { assigneeId: guest.id })).status).toBe(400)

  await asha.as('PUT', `/api/projects/${id}/guests/${guest.id}`, { added: true })
  expect((await guest.as('GET', `/api/tasks/${t}`)).body).toMatchObject({ title: 'Secret surprise', canEdit: false })
  expect((await guest.as('POST', `/api/tasks/${t}/comments`, { body: 'Looks good' })).status).toBe(204)
  const refused = await Promise.all([
    guest.as('PATCH', `/api/tasks/${t}`, { title: 'x' }),
    guest.as('POST', `/api/tasks/${t}/move`, { columnId: done, beforeId: null }),
    guest.as('DELETE', `/api/tasks/${t}`),
    guest.as('POST', `/api/projects/${id}/tasks`, { title: 'x' }),
    guest.as('POST', `/api/projects/${id}/tasks/bulk`, { ids: [t], remove: true }),
    guest.as('POST', `/api/projects/${id}/sprints`, { name: 'x' }),
    guest.as('GET', `/api/teams/${team}/rules`),
  ])
  expect(refused.map((r) => r.status)).toEqual(refused.map(() => 403))
})

it('gives nothing at all to someone from another team', async () => {
  const a = await setup(), b = await setup()
  const t = await add(a.asha, a.id, 'Ours'), theirs = await add(b.asha, b.id, 'Theirs')
  const out = b.asha
  const calls = await Promise.all([
    ...['activity', 'projects', 'channels', 'notifications', 'my-tasks', 'rules', 'search?q=ours', `report?${span}`, `time?${span}`].map((x) => out.as('GET', `/api/teams/${a.team}/${x}`)),
    out.as('GET', `/api/projects/${a.id}`), out.as('PATCH', `/api/projects/${a.id}`, { name: 'x' }), out.as('DELETE', `/api/projects/${a.id}`),
    out.as('GET', `/api/tasks/${t}`), out.as('PATCH', `/api/tasks/${t}`, { title: 'x' }), out.as('DELETE', `/api/tasks/${t}`),
    out.as('POST', `/api/tasks/${t}/comments`, { body: 'x' }), out.as('POST', `/api/tasks/${t}/timer`),
    out.as('PATCH', `/api/columns/${a.todo}`, { name: 'x', kind: 'todo', wipLimit: null }), out.as('DELETE', `/api/columns/${a.todo}`),
  ])
  expect(calls.map((c) => c.status)).toEqual(calls.map(() => 404))
  // Nor by pointing their own tasks at ours.
  expect((await out.as('POST', `/api/tasks/${theirs}/move`, { columnId: a.todo, beforeId: null })).status).toBe(400)
  expect((await out.as('PATCH', `/api/tasks/${theirs}`, { parentId: t })).status).toBe(400)
  expect((await out.as('PATCH', `/api/tasks/${theirs}`, { assigneeId: a.asha.id })).status).toBe(400)
  expect((await out.as('POST', `/api/tasks/${theirs}/links`, { toId: t, kind: 'blocks' })).status).toBe(400)
  await out.as('POST', `/api/projects/${b.id}/tasks/bulk`, { ids: [t], remove: true })
  expect(await tasks(a.asha, a.id)).toHaveLength(1)
})

it('runs a sprint: one at a time, unfinished work moves on, and the burndown adds up', async () => {
  const { asha, team, id, done } = await setup()
  const make = async (name: string) => (await asha.as('POST', `/api/projects/${id}/sprints`, { name })).body.id as string
  const [one, two] = [await make('Sprint 1'), await make('Sprint 2')]
  const [a, b] = [await add(asha, id, 'A', { sprintId: one }), await add(asha, id, 'B', { sprintId: one })]
  const dates = { startsOn: today, endsOn: new Date(Date.now() + 4 * 86_400_000).toISOString().slice(0, 10) }
  expect((await asha.as('POST', `/api/sprints/${one}/start`, dates)).status).toBe(204)
  expect((await asha.as('POST', `/api/sprints/${two}/start`, dates)).status).toBe(409)
  await asha.as('POST', `/api/tasks/${a}/move`, { columnId: done, beforeId: null })
  const { body: chart } = await asha.as('GET', `/api/sprints/${one}/burndown?tz=UTC`)
  expect(chart.total).toBe(2)
  expect(chart.days).toHaveLength(5)
  expect(chart.days[0]).toMatchObject({ day: today, left: 1 })
  expect(chart.days[4]).toMatchObject({ left: null, ideal: 0 })
  expect((await asha.as('POST', `/api/sprints/${one}/complete`, { moveTo: two })).status).toBe(204)
  expect(Object.fromEntries((await tasks(asha, id)).map((t) => [t.id, t.sprintId]))).toEqual({ [a]: one, [b]: two })
  // The finished sprint still remembers how much it started with.
  expect((await asha.as('GET', `/api/sprints/${one}/burndown?tz=UTC`)).body.total).toBe(2)
  expect((await history(asha, team, '?kind=sprint-completed'))[0]).toMatchObject({ to: '1 of 2 done' })
})

it('handles subtasks, blockers and columns safely', async () => {
  const { asha, id, todo, done } = await setup()
  const [a, b] = [await add(asha, id, 'Parent'), await add(asha, id, 'Child')]
  await asha.as('PATCH', `/api/tasks/${b}`, { parentId: a })
  expect((await asha.as('PATCH', `/api/tasks/${a}`, { parentId: b })).status).toBe(400)
  expect((await asha.as('PATCH', `/api/tasks/${a}`, { parentId: a })).status).toBe(400)
  await asha.as('POST', `/api/tasks/${b}/links`, { toId: a, kind: 'blocks' })
  expect((await tasks(asha, id)).find((t) => t.id === a)).toMatchObject({ blocked: true, subtasks: 1, subtasksDone: 0 })
  await asha.as('PATCH', `/api/tasks/${b}`, { columnId: done })
  expect((await tasks(asha, id)).find((t) => t.id === a)).toMatchObject({ blocked: false, subtasksDone: 1 })
  expect((await detail(asha, a)).links).toMatchObject([{ id: b, how: 'blocked by', done: true }])
  expect((await asha.as('DELETE', `/api/columns/${todo}`)).status).toBe(409)
  expect((await asha.as('PATCH', `/api/columns/${done}`, { name: 'Done', kind: 'doing', wipLimit: null })).status).toBe(409)
})

it('turns a chat message into a task, and shows its progress in the chat', async () => {
  const { asha, ravi, team, id, done } = await setup()
  const secret = (await asha.as('POST', `/api/teams/${team}/channels`, { name: 'Planning', private: true })).body.id
  const message = randomUUID()
  await asha.as('POST', `/api/channels/${secret}/messages`, { id: message, body: 'We need a tent' })
  expect((await ravi.as('POST', `/api/projects/${id}/tasks`, { title: 'x', sourceMessageId: message })).status).toBe(404)
  const t = await add(asha, id, 'Rent a tent', { sourceMessageId: message })
  await ravi.as('POST', `/api/tasks/${t}/move`, { columnId: done, beforeId: null })
  expect((await asha.as('GET', `/api/channels/${secret}/messages`)).body.messages[0].tasks).toMatchObject([{ key: 'FAIR-1', column: 'Done', done: true }])
  expect((await detail(asha, t)).source).toMatchObject({ channelName: 'Planning' })
  // Ravi can see the task, but not that a private group exists.
  expect((await detail(ravi, t)).source).toBeNull()
})

it('runs workflows once each, without setting each other off', async () => {
  const { asha, ravi, team, id, doing, done } = await setup()
  const general = (await asha.as('GET', `/api/teams/${team}/channels`)).body[0].id
  const rule = (more: object) => asha.as('POST', `/api/teams/${team}/rules`, { name: 'Rule', projectId: id, ...more })
  expect((await rule({ trigger: 'created', action: 'assign', userId: ravi.id })).status).toBe(204)
  expect((await rule({ trigger: 'moved', columnId: doing, action: 'notify', userId: ravi.id })).status).toBe(204)
  expect((await rule({ trigger: 'done', action: 'post', channelId: general })).status).toBe(204)
  const t = await add(asha, id, 'Paint signs')
  expect((await detail(asha, t)).assignee?.name).toBe('Ravi')
  await asha.as('POST', `/api/tasks/${t}/move`, { columnId: doing, beforeId: null })
  await asha.as('POST', `/api/tasks/${t}/move`, { columnId: done, beforeId: null })
  expect((await asha.as('GET', `/api/channels/${general}/messages`)).body.messages).toMatchObject([{ author: null, body: 'FAIR-1 Paint signs is done.' }])
  expect((await ravi.as('GET', `/api/teams/${team}/notifications`)).body.map((n: { kind: string }) => n.kind).sort()).toEqual(['assigned', 'workflow'])
  expect((await asha.as('GET', `/api/teams/${team}/rules`)).body.map((r: { runs: number }) => r.runs)).toEqual([1, 1, 1])
})

it('runs one timer per person and adds time up in the report', async () => {
  const { asha, ravi, team, id, done } = await setup()
  const [a, b] = [await add(asha, id, 'A', { assigneeId: asha.id }), await add(asha, id, 'B')]
  await asha.as('POST', `/api/tasks/${a}/timer`)
  await asha.as('POST', `/api/tasks/${b}/timer`)
  expect((await asha.as('GET', '/api/timer')).body.timer.taskId).toBe(b)
  await asha.as('POST', '/api/timer/stop')
  expect((await asha.as('GET', '/api/timer')).body.timer).toBeNull()
  await ravi.as('POST', `/api/tasks/${a}/time`, { startedAt: new Date(Date.now() - 5_400_000).toISOString(), minutes: 90, note: 'Calls' })
  expect((await ravi.as('POST', `/api/tasks/${a}/time`, { startedAt: new Date().toISOString(), minutes: 90, note: '' })).status).toBe(400)
  await asha.as('POST', `/api/tasks/${a}/move`, { columnId: done, beforeId: null })
  const { body: report }: { body: Report } = await asha.as('GET', `/api/teams/${team}/report?${span}&tz=Asia/Kolkata`)
  expect(report).toMatchObject({ created: 2, completed: 1, open: 1, minutes: 92 })
  expect(report.days.reduce((n, d) => n + d.minutes, 0)).toBe(92)
  expect(report.people).toEqual([{ userId: asha.id, name: 'Asha', completed: 1, minutes: 2 }, { userId: ravi.id, name: 'Ravi', completed: 0, minutes: 90 }])
  expect((await asha.as('GET', `/api/teams/${team}/report?${span}&tz=Nowhere`)).status).toBe(400)
  const [mine] = (await ravi.as('GET', `/api/teams/${team}/time?${span}&mine=1`)).body
  expect((await asha.as('DELETE', `/api/time/${mine.id}`)).status).toBe(404)
  expect((await ravi.as('DELETE', `/api/time/${mine.id}`)).status).toBe(204)
})

it('searches messages, tasks, people and groups, treating % as plain text', async () => {
  const { asha, ravi, team, id } = await setup()
  const secret = (await asha.as('POST', `/api/teams/${team}/channels`, { name: 'Tent crew', private: true })).body.id
  await asha.as('POST', `/api/channels/${secret}/messages`, { id: randomUUID(), body: 'The tent is 50% paid' })
  await add(asha, id, 'Tent pegs')
  const find = async (p: Person, q: string) => (await p.as('GET', `/api/teams/${team}/search?q=${encodeURIComponent(q)}`)).body
  expect(await find(asha, 'tent')).toMatchObject({ messages: [{ channelName: 'Tent crew' }], tasks: [{ title: 'Tent pegs' }], channels: [{ name: 'Tent crew' }] })
  expect(await find(ravi, 'tent')).toMatchObject({ messages: [], tasks: [{ title: 'Tent pegs' }], channels: [] })
  expect((await find(asha, '0%')).messages).toHaveLength(1)
  expect((await find(asha, '%%')).messages).toHaveLength(0)
  expect((await find(asha, 'fair-1')).tasks).toHaveLength(1)
  expect((await find(asha, 'rav')).people).toMatchObject([{ name: 'Ravi' }])
})

it('reminds people about due tasks only once', async () => {
  const { asha, ravi, team, id } = await setup()
  const live = createLive(createServer(), PUBLIC_URL, s.db)
  await add(asha, id, 'Late one', { assigneeId: ravi.id, dueOn: today })
  await remindAboutDueTasks(live)
  await remindAboutDueTasks(live)
  expect((await ravi.as('GET', `/api/teams/${team}/notifications`)).body.filter((n: { kind: string }) => n.kind === 'due')).toHaveLength(1)
})
