import { fieldInput, goalInput, shiftDay, weekdayIndex, type Answer, type Calendar, type Goal, type Load, type SavedTemplate, type TemplateData } from '@collabtask/shared'
import { and, asc, count, eq, gte, inArray, lt, lte, ne, sql } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { HttpError, isAdmin, parseId, requireMaker, requireMember, requireProject, type Db } from './access.ts'
import type { Database } from './db.ts'
import { record, visibleProject } from './history.ts'
import type { Live } from './live.ts'
import { timeZone } from './projects.ts'
import { boardColumn, channel, channelMember, event, eventAnswer, goal, goalProject, message, project, projectField, projectTemplate, task, teamMember, user } from './schema.ts'
import { listTasks } from './tasks.ts'
import { localTime, momentOf } from './time.ts'

type TeamParams = { Params: { teamId: string } }
type ProjectParams = { Params: { projectId: string } }

export function planRoutes(app: FastifyInstance, db: Database, live: Live) {
  // ---- Calendar ----
  app.get<TeamParams>('/api/teams/:teamId/calendar', async (req): Promise<Calendar> => {
    const { team, role } = await requireMember(db, req.params.teamId, req.userId)
    const { from, to, tz, projectId } = z.object({ from: z.iso.date(), to: z.iso.date(), tz: timeZone, projectId: z.uuid().optional() })
      .refine((r) => r.to >= r.from && Date.parse(r.to) - Date.parse(r.from) <= 100 * 86_400_000, 'Pick a range of up to three months.').parse(req.query)
    const [tasks, events] = await Promise.all([
      listTasks(db, and(eq(project.teamId, team.id), gte(task.dueOn, from), lte(task.dueOn, to), projectId ? eq(project.id, projectId) : undefined, visibleProject(req.userId, role === 'guest')), [asc(task.dueOn), asc(task.createdAt)], 1000),
      // Events belong to a group, so they are left out when looking at one project.
      projectId ? [] : db.select({ e: event, channelId: channel.id, name: channel.name, kind: channel.kind }).from(event).innerJoin(message, eq(message.id, event.messageId)).innerJoin(channel, eq(channel.id, message.channelId))
        .innerJoin(channelMember, and(eq(channelMember.channelId, channel.id), eq(channelMember.userId, req.userId)))
        .where(and(eq(channel.teamId, team.id), gte(event.startsAt, momentOf(from, '00:00', tz)), lt(event.startsAt, momentOf(shiftDay(to, 1), '00:00', tz)))).orderBy(asc(event.startsAt)).limit(200),
    ])
    const answers = events.length
      ? await db.select({ messageId: eventAnswer.messageId, answer: eventAnswer.answer, userId: user.id, name: user.name }).from(eventAnswer).innerJoin(user, eq(user.id, eventAnswer.userId)).where(inArray(eventAnswer.messageId, events.map((e) => e.e.messageId))).orderBy(asc(user.name))
      : []
    return {
      tasks,
      events: events.map(({ e, channelId, name, kind }) => {
        const all = answers.filter((a) => a.messageId === e.messageId)
        return {
          messageId: e.messageId, channelId, channelName: kind === 'dm' ? 'Direct message' : name, title: e.title, place: e.place, startsAt: e.startsAt.toISOString(), endsAt: e.endsAt?.toISOString() ?? null,
          answers: all.map(({ userId, name, answer }) => ({ userId, name, answer })), mine: (all.find((a) => a.userId === req.userId)?.answer ?? null) as Answer | null,
        }
      }),
    }
  })

  // ---- Workload ----
  /** Open work for each person. "This week" ends on Sunday, where the reader is. */
  app.get<TeamParams>('/api/teams/:teamId/workload', async (req): Promise<Load[]> => {
    const { team } = await requireMaker(db, req.params.teamId, req.userId)
    const { tz } = z.object({ tz: timeZone }).parse(req.query)
    const today = localTime(tz).day, sunday = shiftDay(today, (7 - weekdayIndex(today)) % 7)
    const n = (test: ReturnType<typeof sql>) => sql<number>`(count(*) filter (where ${test}))::int`
    return db.select({
      userId: user.id, name: user.name,
      late: n(sql`${task.dueOn} < ${today} and ${boardColumn.kind} <> 'done'`), thisWeek: n(sql`${task.dueOn} between ${today} and ${sunday} and ${boardColumn.kind} <> 'done'`),
      later: n(sql`${task.dueOn} > ${sunday} and ${boardColumn.kind} <> 'done'`), undated: n(sql`${task.id} is not null and ${task.dueOn} is null and ${boardColumn.kind} <> 'done'`),
      points: sql<number>`(coalesce(sum(${task.estimate}) filter (where ${boardColumn.kind} <> 'done'), 0))::int`,
    }).from(teamMember).innerJoin(user, eq(user.id, teamMember.userId))
      .leftJoin(task, and(eq(task.assigneeId, user.id), ne(task.type, 'epic'), inArray(task.projectId, db.select({ id: project.id }).from(project).where(eq(project.teamId, team.id)))))
      .leftJoin(boardColumn, eq(boardColumn.id, task.columnId))
      .where(eq(teamMember.teamId, team.id)).groupBy(user.id).orderBy(asc(sql`lower(${user.name})`))
  })

  // ---- Goals ----
  app.get<TeamParams>('/api/teams/:teamId/goals', async (req): Promise<Goal[]> => {
    const { team, role } = await requireMaker(db, req.params.teamId, req.userId)
    const [goals, parts] = await Promise.all([
      db.select({ g: goal, name: user.name }).from(goal).leftJoin(user, eq(user.id, goal.ownerId)).where(eq(goal.teamId, team.id)).orderBy(sql`${goal.dueOn} asc nulls last`, asc(goal.createdAt)),
      db.select({
        goalId: goalProject.goalId, id: project.id, name: project.name, total: sql<number>`count(${task.id})::int`, done: sql<number>`(count(${task.id}) filter (where ${boardColumn.kind} = 'done'))::int`,
      }).from(goalProject).innerJoin(goal, eq(goal.id, goalProject.goalId)).innerJoin(project, eq(project.id, goalProject.projectId))
        .leftJoin(task, and(eq(task.projectId, project.id), ne(task.type, 'epic'))).leftJoin(boardColumn, eq(boardColumn.id, task.columnId))
        .where(eq(goal.teamId, team.id)).groupBy(goalProject.goalId, project.id).orderBy(asc(project.name)),
    ])
    return goals.map(({ g, name }) => {
      const projects = parts.filter((p) => p.goalId === g.id).map(({ goalId: _, ...p }) => p)
      return {
        id: g.id, name: g.name, dueOn: g.dueOn, owner: g.ownerId && name ? { userId: g.ownerId, name } : null, projects,
        done: projects.reduce((n, p) => n + p.done, 0), total: projects.reduce((n, p) => n + p.total, 0), canManage: isAdmin(role) || g.ownerId === req.userId,
      }
    })
  })
  async function link(tx: Db, teamId: string, goalId: string, projectIds: string[]) {
    const ids = [...new Set(projectIds)]
    await tx.delete(goalProject).where(eq(goalProject.goalId, goalId))
    if (!ids.length) return
    const found = await tx.select({ id: project.id }).from(project).where(and(eq(project.teamId, teamId), inArray(project.id, ids)))
    if (found.length !== ids.length) throw new HttpError(400, "One of those projects isn't in this team.")
    await tx.insert(goalProject).values(ids.map((projectId) => ({ goalId, projectId })))
  }
  app.post<TeamParams>('/api/teams/:teamId/goals', async (req, reply) => {
    const { team } = await requireMaker(db, req.params.teamId, req.userId)
    const { projectIds, ...input } = goalInput.parse(req.body)
    await live.save(async (tx, tell) => {
      const [{ n } = { n: 0 }] = await tx.select({ n: count() }).from(goal).where(eq(goal.teamId, team.id))
      if (n >= 100) throw new HttpError(409, 'A team can have up to 100 goals.')
      const [made] = await tx.insert(goal).values({ ...input, teamId: team.id, ownerId: req.userId }).returning()
      await link(tx, team.id, made!.id, projectIds)
      await record(tx, { teamId: team.id, actorId: req.userId, kind: 'goal', title: input.name })
      tell.teams.add(team.id)
    })
    return reply.code(204).send()
  })
  type GoalParams = { Params: { goalId: string } }
  async function requireGoal(id: string, userId: string) {
    const [g] = await db.select().from(goal).where(eq(goal.id, parseId(id)))
    if (!g) throw new HttpError(404, "This goal doesn't exist any more.")
    const { role } = await requireMaker(db, g.teamId, userId)
    if (!isAdmin(role) && g.ownerId !== userId) throw new HttpError(403, 'Only an admin or the person who set this goal can change it.')
    return g
  }
  app.put<GoalParams>('/api/goals/:goalId', async (req, reply) => {
    const g = await requireGoal(req.params.goalId, req.userId)
    const { projectIds, ...input } = goalInput.parse(req.body)
    await live.save(async (tx, tell) => {
      await tx.update(goal).set(input).where(eq(goal.id, g.id))
      await link(tx, g.teamId, g.id, projectIds)
      tell.teams.add(g.teamId)
    })
    return reply.code(204).send()
  })
  app.delete<GoalParams>('/api/goals/:goalId', async (req, reply) => {
    const g = await requireGoal(req.params.goalId, req.userId)
    await live.save(async (tx, tell) => {
      await tx.delete(goal).where(eq(goal.id, g.id))
      tell.teams.add(g.teamId)
    })
    return reply.code(204).send()
  })

  // ---- A project's own fields ----
  app.post<ProjectParams>('/api/projects/:projectId/fields', async (req, reply) => {
    const { project: p } = await requireProject(db, req.params.projectId, req.userId, 'edit')
    const input = fieldInput.parse(req.body)
    await live.save(async (tx, tell) => {
      const all = await tx.select({ name: projectField.name }).from(projectField).where(eq(projectField.projectId, p.id))
      if (all.length >= 10) throw new HttpError(409, 'A project can have up to 10 fields of its own.')
      if (all.some((f) => f.name.toLowerCase() === input.name.toLowerCase())) throw new HttpError(409, 'There is already a field with that name.')
      await tx.insert(projectField).values({ ...input, options: input.kind === 'choice' ? [...new Set(input.options)] : [], projectId: p.id })
      tell.projects.add(p.id)
    })
    return reply.code(204).send()
  })
  app.delete<{ Params: { projectId: string; fieldId: string } }>('/api/projects/:projectId/fields/:fieldId', async (req, reply) => {
    const { project: p } = await requireProject(db, req.params.projectId, req.userId, 'edit')
    const id = parseId(req.params.fieldId)
    await live.save(async (tx, tell) => {
      const [gone] = await tx.delete(projectField).where(and(eq(projectField.id, id), eq(projectField.projectId, p.id))).returning()
      if (!gone) return
      await tx.update(task).set({ fields: sql`${task.fields} - ${id}` }).where(and(eq(task.projectId, p.id), sql`${task.fields} ? ${id}`))
      tell.projects.add(p.id)
    })
    return reply.code(204).send()
  })

  // ---- Templates ----
  app.get<TeamParams>('/api/teams/:teamId/templates', async (req): Promise<SavedTemplate[]> => {
    const { team } = await requireMaker(db, req.params.teamId, req.userId)
    const rows = await db.select({ t: projectTemplate, name: user.name }).from(projectTemplate).leftJoin(user, eq(user.id, projectTemplate.createdBy)).where(eq(projectTemplate.teamId, team.id)).orderBy(asc(projectTemplate.createdAt))
    return rows.map(({ t, name }) => ({ id: t.id, name: t.name, by: name, tasks: t.data.tasks.length }))
  })
  /** Copies the shape of a project: columns, fields and tasks. Never people, dates, comments or files. */
  app.post<ProjectParams>('/api/projects/:projectId/template', async (req, reply) => {
    const { project: p } = await requireProject(db, req.params.projectId, req.userId, 'edit')
    const { name } = z.object({ name: z.string().trim().min(1, 'Give the template a name.').max(60, 'Use 60 characters or fewer.') }).parse(req.body)
    const [columns, fields, tasks, [{ n } = { n: 0 }]] = await Promise.all([
      db.select().from(boardColumn).where(eq(boardColumn.projectId, p.id)).orderBy(asc(boardColumn.position)),
      db.select().from(projectField).where(eq(projectField.projectId, p.id)).orderBy(asc(projectField.createdAt)),
      db.select().from(task).where(eq(task.projectId, p.id)).orderBy(asc(task.number)).limit(100),
      db.select({ n: count() }).from(projectTemplate).where(eq(projectTemplate.teamId, p.teamId)),
    ])
    if (n >= 50) throw new HttpError(409, 'A team can have up to 50 templates. Delete one first.')
    const open = columns.findIndex((c) => c.kind !== 'done')
    const data: TemplateData = {
      columns: columns.map(({ name, kind, wipLimit }) => ({ name, kind, wipLimit })),
      fields: fields.map(({ name, kind, options }) => ({ name, kind, options })),
      // Everything starts undone again.
      tasks: tasks.map((t) => {
        const at = columns.findIndex((c) => c.id === t.columnId)
        return { title: t.title, description: t.description, type: t.type, priority: t.priority, labels: t.labels, estimate: t.estimate, column: columns[at]!.kind === 'todo' ? at : open }
      }),
    }
    await live.save(async (tx, tell) => {
      await tx.insert(projectTemplate).values({ teamId: p.teamId, name, data, createdBy: req.userId })
      tell.teams.add(p.teamId)
    })
    return reply.code(204).send()
  })
  app.delete<{ Params: { templateId: string } }>('/api/templates/:templateId', async (req, reply) => {
    const [t] = await db.select().from(projectTemplate).where(eq(projectTemplate.id, parseId(req.params.templateId)))
    if (!t) throw new HttpError(404, "This template doesn't exist any more.")
    const { role } = await requireMaker(db, t.teamId, req.userId)
    if (!isAdmin(role) && t.createdBy !== req.userId) throw new HttpError(403, 'Only an admin or the person who saved this template can delete it.')
    await live.save(async (tx, tell) => {
      await tx.delete(projectTemplate).where(eq(projectTemplate.id, t.id))
      tell.teams.add(t.teamId)
    })
    return reply.code(204).send()
  })
}
