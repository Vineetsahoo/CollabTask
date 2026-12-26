import { logTimeInput, PRIORITIES, type Report, type SearchResults, type TimeEntry } from '@collabtask/shared'
import { and, asc, desc, eq, gte, isNull, lt, or, sql, type SQL } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { HttpError, parseId, requireMember, requireProject, requireTask, type Db } from './access.ts'
import type { Database } from './db.ts'
import { record, visibleProject } from './history.ts'
import type { Live } from './live.ts'
import { timeZone } from './projects.ts'
import { boardColumn, channel, channelMember, message, project, task, teamMember, timeEntry, user } from './schema.ts'

type TeamParams = { Params: { teamId: string } }
type TaskParams = { Params: { taskId: string } }
const range = z.object({ from: z.iso.date(), to: z.iso.date(), tz: timeZone, projectId: z.uuid().optional() })
  .refine((r) => r.to >= r.from && Date.parse(r.to) - Date.parse(r.from) <= 366 * 86_400_000, 'Pick a range of up to a year.')

const toEntry = (r: { e: typeof timeEntry.$inferSelect; number: number; key: string; title: string; projectId: string; projectName: string; name: string }): TimeEntry => ({
  id: r.e.id, taskId: r.e.taskId, taskKey: `${r.key}-${r.number}`, taskTitle: r.title, projectId: r.projectId, projectName: r.projectName,
  person: { userId: r.e.userId, name: r.name }, startedAt: r.e.startedAt.toISOString(), endedAt: r.e.endedAt?.toISOString() ?? null,
  minutes: Math.round(((r.e.endedAt ?? new Date()).getTime() - r.e.startedAt.getTime()) / 60_000), note: r.e.note,
})
const entries = (db: Db, where: SQL | undefined) => db
  .select({ e: timeEntry, number: task.number, key: project.key, title: task.title, projectId: project.id, projectName: project.name, name: user.name })
  .from(timeEntry).innerJoin(task, eq(task.id, timeEntry.taskId)).innerJoin(project, eq(project.id, task.projectId)).innerJoin(user, eq(user.id, timeEntry.userId))
  .where(where).orderBy(desc(timeEntry.startedAt)).limit(500)

export function insightRoutes(app: FastifyInstance, db: Database, live: Live) {
  // ---- Time ----
  /** Stops my running timer, if there is one. Anything under a minute still counts as one. */
  async function stopTimer(tx: Db, userId: string) {
    const [e] = await tx.update(timeEntry).set({ endedAt: sql`greatest(now(), ${timeEntry.startedAt} + interval '1 minute')` })
      .where(and(eq(timeEntry.userId, userId), isNull(timeEntry.endedAt))).returning()
    if (!e) return
    const [t] = await tx.select({ t: task, p: project }).from(task).innerJoin(project, eq(project.id, task.projectId)).where(eq(task.id, e.taskId))
    await logged(tx, t!.p, t!.t, userId, (e.endedAt!.getTime() - e.startedAt.getTime()) / 60_000)
    return t!.p.id
  }
  const logged = (tx: Db, p: typeof project.$inferSelect, t: typeof task.$inferSelect, actorId: string, minutes: number) =>
    record(tx, { teamId: p.teamId, projectId: p.id, taskId: t.id, actorId, kind: 'time', taskKey: `${p.key}-${t.number}`, title: t.title, to: String(Math.round(minutes)) })

  app.get('/api/timer', async (req): Promise<{ timer: TimeEntry | null }> => {
    const [row] = await entries(db, and(eq(timeEntry.userId, req.userId), isNull(timeEntry.endedAt)))
    // If access to that project was lost, the timer can be stopped but its details stay hidden.
    if (row && !(await requireProject(db, row.projectId, req.userId).then(() => true, () => false))) return { timer: { ...toEntry(row), taskTitle: 'A task you can no longer see', projectName: '' } }
    return { timer: row ? toEntry(row) : null }
  })
  app.post<TaskParams>('/api/tasks/:taskId/timer', async (req, reply) => {
    const { task: t, project: p } = await requireTask(db, req.params.taskId, req.userId)
    await live.save(async (tx, tell) => {
      const stopped = await stopTimer(tx, req.userId)
      if (stopped) tell.projects.add(stopped)
      const [started] = await tx.insert(timeEntry).values({ taskId: t.id, userId: req.userId, startedAt: new Date() }).onConflictDoNothing().returning()
      if (!started) throw new HttpError(409, 'A timer was just started somewhere else. Try again.')
      tell.projects.add(p.id)
    })
    return reply.code(204).send()
  })
  app.post('/api/timer/stop', async (req, reply) => {
    await live.save(async (tx, tell) => {
      const stopped = await stopTimer(tx, req.userId)
      if (stopped) tell.projects.add(stopped)
    })
    return reply.code(204).send()
  })
  app.post<TaskParams>('/api/tasks/:taskId/time', async (req, reply) => {
    const { task: t, project: p } = await requireTask(db, req.params.taskId, req.userId)
    const { startedAt, minutes, note } = logTimeInput.parse(req.body)
    const start = new Date(startedAt), end = new Date(start.getTime() + minutes * 60_000)
    if (end.getTime() > Date.now() + 60_000) throw new HttpError(400, "That time hasn't happened yet.")
    await live.save(async (tx, tell) => {
      await tx.insert(timeEntry).values({ taskId: t.id, userId: req.userId, startedAt: start, endedAt: end, note })
      await logged(tx, p, t, req.userId, minutes)
      tell.projects.add(p.id)
    })
    return reply.code(204).send()
  })
  app.delete<{ Params: { entryId: string } }>('/api/time/:entryId', async (req, reply) => {
    await live.save(async (tx, tell) => {
      const [gone] = await tx.delete(timeEntry).where(and(eq(timeEntry.id, parseId(req.params.entryId)), eq(timeEntry.userId, req.userId))).returning()
      if (!gone) throw new HttpError(404, 'You can only delete your own time.')
      const [t] = await tx.select({ projectId: task.projectId }).from(task).where(eq(task.id, gone.taskId))
      if (t) tell.projects.add(t.projectId)
    })
    return reply.code(204).send()
  })
  app.get<TeamParams>('/api/teams/:teamId/time', async (req): Promise<TimeEntry[]> => {
    const { team, role } = await requireMember(db, req.params.teamId, req.userId)
    const q = range.and(z.object({ mine: z.literal('1').optional() })).parse(req.query)
    const day = (d: string) => sql`(${d}::date)::timestamp at time zone ${q.tz}`
    const rows = await entries(db, and(
      eq(project.teamId, team.id), visibleProject(req.userId, role === 'guest'),
      gte(timeEntry.startedAt, day(q.from)), lt(timeEntry.startedAt, sql`(${q.to}::date + 1)::timestamp at time zone ${q.tz}`),
      q.mine || role === 'guest' ? eq(timeEntry.userId, req.userId) : undefined, q.projectId ? eq(project.id, q.projectId) : undefined))
    return rows.map(toEntry)
  })

  // ---- Reports ----
  app.get<TeamParams>('/api/teams/:teamId/report', async (req): Promise<Report> => {
    const { team, role } = await requireMember(db, req.params.teamId, req.userId)
    const q = range.parse(req.query)
    const guest = role === 'guest'
    const inScope = and(eq(project.teamId, team.id), visibleProject(req.userId, guest), q.projectId ? eq(project.id, q.projectId) : undefined)
    const within = (when: SQL) => sql`(${when} at time zone ${q.tz})::date between ${q.from}::date and ${q.to}::date`
    const onDay = (when: SQL) => sql<string>`to_char(${when} at time zone ${q.tz}, 'YYYY-MM-DD')`
    const done = sql`${task.completedAt}`, made = sql`${task.createdAt}`, began = sql`${timeEntry.startedAt}`
    const minutes = sql<number>`(sum(extract(epoch from (${timeEntry.endedAt} - ${timeEntry.startedAt}))) / 60)::int`
    const n = sql<number>`count(*)::int`
    const tasks = (fields: { a: SQL<string>; n: SQL<number> }) => db.select(fields).from(task).innerJoin(project, eq(project.id, task.projectId)).innerJoin(boardColumn, eq(boardColumn.id, task.columnId))
    const time = (a: SQL<string>) => db.select({ a, n: minutes }).from(timeEntry).innerJoin(task, eq(task.id, timeEntry.taskId)).innerJoin(project, eq(project.id, task.projectId))
      .where(and(inScope, sql`${timeEntry.endedAt} is not null`, within(began))).groupBy(sql`1`)
    const isOpen = sql`${boardColumn.kind} <> 'done'`
    const [doneByDay, madeByDay, timeByDay, doneBy, timeBy, doneIn, timeIn, openIn, openAt, [late], projects, people] = await Promise.all([
      tasks({ a: onDay(done), n }).where(and(inScope, within(done))).groupBy(sql`1`),
      tasks({ a: onDay(made), n }).where(and(inScope, within(made))).groupBy(sql`1`),
      time(onDay(began)),
      tasks({ a: sql<string>`${task.assigneeId}`, n }).where(and(inScope, within(done))).groupBy(sql`1`),
      time(sql<string>`${timeEntry.userId}`),
      tasks({ a: sql<string>`${project.id}`, n }).where(and(inScope, within(done))).groupBy(sql`1`),
      time(sql<string>`${project.id}`),
      tasks({ a: sql<string>`${project.id}`, n }).where(and(inScope, isOpen)).groupBy(sql`1`),
      tasks({ a: sql<string>`${task.priority}`, n }).where(and(inScope, isOpen)).groupBy(sql`1`),
      tasks({ a: sql<string>`'late'`, n }).where(and(inScope, isOpen, sql`${task.dueOn} < (now() at time zone ${q.tz})::date`)),
      db.select({ id: project.id, name: project.name }).from(project).where(inScope).orderBy(asc(project.createdAt)),
      db.select({ userId: user.id, name: user.name }).from(teamMember).innerJoin(user, eq(user.id, teamMember.userId)).where(eq(teamMember.teamId, team.id)).orderBy(asc(user.name)),
    ])
    const get = (rows: { a: string; n: number }[], a: string) => rows.find((r) => r.a === a)?.n ?? 0
    const sum = (rows: { n: number }[]) => rows.reduce((total, r) => total + r.n, 0)
    const days: Report['days'] = []
    for (let d = Date.parse(q.from); d <= Date.parse(q.to); d += 86_400_000) {
      const day = new Date(d).toISOString().slice(0, 10)
      days.push({ day, completed: get(doneByDay, day), created: get(madeByDay, day), minutes: get(timeByDay, day) })
    }
    return {
      created: sum(madeByDay), completed: sum(doneByDay), open: sum(openIn), overdue: late?.n ?? 0, minutes: sum(timeByDay), days,
      people: people.map((p) => ({ ...p, completed: get(doneBy, p.userId), minutes: get(timeBy, p.userId) })).filter((p) => p.completed || p.minutes),
      projects: projects.map((p) => ({ ...p, completed: get(doneIn, p.id), open: get(openIn, p.id), minutes: get(timeIn, p.id) })),
      priorities: PRIORITIES.map((priority) => ({ priority, open: get(openAt, priority) })),
    }
  })

  // ---- Search ----
  app.get<TeamParams>('/api/teams/:teamId/search', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req): Promise<SearchResults> => {
    const { team, role } = await requireMember(db, req.params.teamId, req.userId)
    const { q } = z.object({ q: z.string().trim().min(2).max(100) }).parse(req.query)
    const guest = role === 'guest'
    const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`
    const inGroup = sql`exists (select 1 from ${channelMember} where ${channelMember.channelId} = ${channel.id} and ${channelMember.userId} = ${req.userId})`
    // shortcut: reads through the team's rows, add a pg_trgm index if a team ever has 100,000 messages.
    const [messages, tasks, people, channels] = await Promise.all([
      db.select({ id: sql<string>`coalesce(${message.parentId}, ${message.id})`, channelId: channel.id, channelName: channel.name, kind: channel.kind, author: user.name, body: message.body, at: message.createdAt })
        .from(message).innerJoin(channel, eq(channel.id, message.channelId)).leftJoin(user, eq(user.id, message.authorId))
        .where(and(eq(channel.teamId, team.id), inGroup, isNull(message.deletedAt), sql`${message.body} ilike ${like}`)).orderBy(desc(message.createdAt)).limit(12),
      db.select({ id: task.id, number: task.number, key: project.key, title: task.title, kind: boardColumn.kind, projectName: project.name })
        .from(task).innerJoin(project, eq(project.id, task.projectId)).innerJoin(boardColumn, eq(boardColumn.id, task.columnId))
        .where(and(eq(project.teamId, team.id), visibleProject(req.userId, guest),
          or(sql`${task.title} ilike ${like}`, sql`${task.description} ilike ${like}`, sql`${project.key} || '-' || ${task.number} ilike ${like}`)))
        .orderBy(sql`${boardColumn.kind} = 'done'`, desc(task.createdAt)).limit(12),
      db.select({ userId: user.id, name: user.name }).from(teamMember).innerJoin(user, eq(user.id, teamMember.userId))
        .where(and(eq(teamMember.teamId, team.id), sql`${user.name} ilike ${like}`)).orderBy(asc(user.name)).limit(8),
      db.select({ id: channel.id, name: channel.name, joined: sql<boolean>`${inGroup}` }).from(channel)
        .where(and(eq(channel.teamId, team.id), sql`${channel.kind} <> 'dm'`, guest ? inGroup : or(eq(channel.kind, 'public'), inGroup), sql`${channel.name} ilike ${like}`)).orderBy(asc(channel.name)).limit(8),
    ])
    return {
      messages: messages.map(({ kind, at, ...m }) => ({ ...m, channelName: kind === 'dm' ? 'Direct message' : m.channelName, at: at.toISOString() })),
      tasks: tasks.map((t) => ({ id: t.id, key: `${t.key}-${t.number}`, title: t.title, done: t.kind === 'done', projectName: t.projectName })),
      people, channels,
    }
  })
}
