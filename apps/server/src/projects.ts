import {
  columnInput, completeSprintInput, createProjectInput, createSprintInput, orderInput, startSprintInput, TEMPLATES, timeZone as zone, updateProjectInput, updateSprintInput,
  type Burndown, type ProjectDetail, type ProjectSummary, type Sprint,
} from '@collabtask/shared'
import { and, asc, count, eq, inArray, ne, sql } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { HttpError, parseId, requireMaker, requireMember, requireProject, type Db, type Need } from './access.ts'
import type { Database } from './db.ts'
import { record, visibleProject } from './history.ts'
import type { Live } from './live.ts'
import { boardColumn, project, projectField, projectGuest, projectTemplate, sprint, task, teamMember, user } from './schema.ts'

type TeamParams = { Params: { teamId: string } }
type ProjectParams = { Params: { projectId: string } }
type ColumnParams = { Params: { columnId: string } }
type SprintParams = { Params: { sprintId: string } }

const toSprint = ({ id, name, goal, state, startsOn, endsOn, completedAt }: typeof sprint.$inferSelect): Sprint =>
  ({ id, name, goal, state, startsOn, endsOn, completedAt: completedAt?.toISOString() ?? null })

/** Puts ids in this order, 0 upwards. One statement, so two people can't leave it half done. */
export const setOrder = (tx: Db, table: typeof task | typeof boardColumn, ids: string[]) =>
  tx.execute(sql`update ${table} set position = o.n from (select id, n from unnest(${sql.param(ids)}::uuid[]) with ordinality as x(id, n)) o where ${table.id} = o.id`)

/** Locks a project's board, so moves, column changes and numbering happen one at a time. */
export const lockProject = async (tx: Db, projectId: string) =>
  (await tx.select().from(project).where(eq(project.id, projectId)).for('update'))[0]!

export function projectRoutes(app: FastifyInstance, db: Database, live: Live) {
  app.get<TeamParams>('/api/teams/:teamId/projects', async (req): Promise<ProjectSummary[]> => {
    const { team, role } = await requireMember(db, req.params.teamId, req.userId)
    return db
      .select({
        id: project.id, name: project.name, key: project.key, look: project.look, shape: project.shape,
        total: sql<number>`count(${task.id})::int`,
        done: sql<number>`(count(${task.id}) filter (where ${boardColumn.kind} = 'done'))::int`,
        late: sql<number>`(count(${task.id}) filter (where ${boardColumn.kind} <> 'done' and ${task.dueOn} < (now() at time zone (select ${user.timeZone} from ${user} where ${user.id} = ${req.userId}))::date))::int`,
        next: sql<string | null>`(array_agg(${task.title} order by ${task.dueOn} asc nulls last, ${boardColumn.position}, ${task.position}) filter (where ${boardColumn.kind} <> 'done'))[1]`,
      })
      .from(project)
      .leftJoin(task, and(eq(task.projectId, project.id), ne(task.type, 'epic')))
      .leftJoin(boardColumn, eq(boardColumn.id, task.columnId))
      .where(and(eq(project.teamId, team.id), visibleProject(req.userId, role === 'guest')))
      .groupBy(project.id)
      .orderBy(asc(project.createdAt))
  })

  app.post<TeamParams>('/api/teams/:teamId/projects', async (req, reply) => {
    const { team } = await requireMaker(db, req.params.teamId, req.userId)
    const { template, ...input } = createProjectInput.parse(req.body)
    const [own] = z.uuid().safeParse(template).success
      ? await db.select({ data: projectTemplate.data }).from(projectTemplate).where(and(eq(projectTemplate.id, template), eq(projectTemplate.teamId, team.id))) : []
    const start = own?.data ?? TEMPLATES.find((t) => t.id === template)?.data
    if (!start) throw new HttpError(404, 'That template was deleted. Pick another one.')
    const id = await live.save(async (tx, tell) => {
      const [made] = await tx.insert(project).values({ ...input, teamId: team.id, createdBy: req.userId }).onConflictDoNothing().returning()
      if (!made) throw new HttpError(409, `Another project already uses ${input.key}. Pick different letters.`)
      const columns = await tx.insert(boardColumn).values(start.columns.map((c, position) => ({ ...c, projectId: made.id, position }))).returning()
      columns.sort((a, b) => a.position - b.position)
      if (start.fields?.length) await tx.insert(projectField).values(start.fields.map((f) => ({ ...f, projectId: made.id })))
      if (start.tasks.length) {
        await tx.insert(task).values(start.tasks.map(({ column = 0, ...t }, i) => ({ ...t, projectId: made.id, number: i + 1, position: i, columnId: columns[column]!.id, reporterId: req.userId })))
        await tx.update(project).set({ lastNumber: start.tasks.length }).where(eq(project.id, made.id))
      }
      await record(tx, { teamId: team.id, projectId: made.id, actorId: req.userId, kind: 'project', title: made.name })
      tell.projects.add(made.id)
      return made.id
    })
    reply.code(201)
    return { id }
  })

  app.get<ProjectParams>('/api/projects/:projectId', async (req): Promise<ProjectDetail> => {
    const { project: p, canEdit, canManage } = await requireProject(db, req.params.projectId, req.userId)
    const [columns, sprints, guests, fields] = await Promise.all([
      db.select({ id: boardColumn.id, name: boardColumn.name, kind: boardColumn.kind, wipLimit: boardColumn.wipLimit }).from(boardColumn).where(eq(boardColumn.projectId, p.id)).orderBy(asc(boardColumn.position)),
      db.select().from(sprint).where(eq(sprint.projectId, p.id)).orderBy(asc(sprint.createdAt)),
      db.select({ id: projectGuest.userId }).from(projectGuest).where(eq(projectGuest.projectId, p.id)),
      db.select({ id: projectField.id, name: projectField.name, kind: projectField.kind, options: projectField.options }).from(projectField).where(eq(projectField.projectId, p.id)).orderBy(asc(projectField.createdAt), asc(projectField.name)),
    ])
    return { id: p.id, teamId: p.teamId, name: p.name, key: p.key, look: p.look, shape: p.shape, columns, sprints: sprints.map(toSprint), guestIds: guests.map((g) => g.id), fields, canEdit, canManage }
  })

  app.patch<ProjectParams>('/api/projects/:projectId', async (req, reply) => {
    const { project: p } = await requireProject(db, req.params.projectId, req.userId, 'manage')
    const input = updateProjectInput.parse(req.body)
    await live.save(async (tx, tell) => {
      await tx.update(project).set(input).where(eq(project.id, p.id))
      tell.projects.add(p.id)
    })
    return reply.code(204).send()
  })

  app.delete<ProjectParams>('/api/projects/:projectId', async (req, reply) => {
    const { project: p } = await requireProject(db, req.params.projectId, req.userId, 'manage')
    await live.save(async (tx, tell) => {
      await tx.delete(project).where(eq(project.id, p.id))
      await record(tx, { teamId: p.teamId, actorId: req.userId, kind: 'deleted', title: p.name })
      tell.teams.add(p.teamId)
    })
    return reply.code(204).send()
  })

  // Guests only see a project after someone adds them here.
  app.put<{ Params: { projectId: string; userId: string } }>('/api/projects/:projectId/guests/:userId', async (req, reply) => {
    const { project: p } = await requireProject(db, req.params.projectId, req.userId, 'manage')
    const { added } = z.object({ added: z.boolean() }).parse(req.body)
    const { userId } = req.params
    const [guest] = await db.select().from(teamMember).where(and(eq(teamMember.teamId, p.teamId), eq(teamMember.userId, userId), eq(teamMember.role, 'guest')))
    if (!guest) throw new HttpError(400, "That person isn't a guest in this team.")
    await live.save(async (tx, tell) => {
      if (added) await tx.insert(projectGuest).values({ projectId: p.id, userId }).onConflictDoNothing()
      else {
        await tx.delete(projectGuest).where(and(eq(projectGuest.projectId, p.id), eq(projectGuest.userId, userId)))
        await tx.update(task).set({ assigneeId: null }).where(and(eq(task.projectId, p.id), eq(task.assigneeId, userId)))
      }
      tell.projects.add(p.id)
      tell.people.add(userId)
    })
    return reply.code(204).send()
  })

  // ---- Columns ----
  app.post<ProjectParams>('/api/projects/:projectId/columns', async (req, reply) => {
    const { project: p } = await requireProject(db, req.params.projectId, req.userId, 'edit')
    const input = columnInput.parse(req.body)
    await live.save(async (tx, tell) => {
      await lockProject(tx, p.id)
      const [{ n } = { n: 0 }] = await tx.select({ n: count() }).from(boardColumn).where(eq(boardColumn.projectId, p.id))
      if (n >= 12) throw new HttpError(409, 'A board can have up to 12 columns.')
      await tx.insert(boardColumn).values({ ...input, projectId: p.id, position: 1000 })
      const all = await tx.select({ id: boardColumn.id }).from(boardColumn).where(eq(boardColumn.projectId, p.id)).orderBy(asc(boardColumn.position))
      await setOrder(tx, boardColumn, all.map((c) => c.id))
      tell.projects.add(p.id)
    })
    return reply.code(204).send()
  })
  app.post<ProjectParams>('/api/projects/:projectId/columns/order', async (req, reply) => {
    const { project: p } = await requireProject(db, req.params.projectId, req.userId, 'edit')
    const { ids } = orderInput.parse(req.body)
    await live.save(async (tx, tell) => {
      await lockProject(tx, p.id)
      const all = await tx.select({ id: boardColumn.id }).from(boardColumn).where(eq(boardColumn.projectId, p.id))
      if (all.length !== new Set(ids).size || all.some((c) => !ids.includes(c.id))) throw new HttpError(409, 'The columns just changed. Try again.')
      await setOrder(tx, boardColumn, ids)
      tell.projects.add(p.id)
    })
    return reply.code(204).send()
  })

  async function requireColumn(columnId: string, userId: string) {
    const [c] = await db.select().from(boardColumn).where(eq(boardColumn.id, parseId(columnId)))
    if (!c) throw new HttpError(404, "This column doesn't exist any more.")
    return { column: c, ...(await requireProject(db, c.projectId, userId, 'edit')) }
  }
  /** Work can only finish, or start, if there is somewhere to put it. */
  async function keepBothEnds(tx: Db, projectId: string) {
    const kinds = (await tx.select({ kind: boardColumn.kind }).from(boardColumn).where(eq(boardColumn.projectId, projectId))).map((c) => c.kind)
    if (!kinds.includes('done') || kinds.every((k) => k === 'done')) throw new HttpError(409, 'A board needs at least one open column and one done column.')
  }

  app.patch<ColumnParams>('/api/columns/:columnId', async (req, reply) => {
    const { column: c, project: p } = await requireColumn(req.params.columnId, req.userId)
    const input = columnInput.parse(req.body)
    await live.save(async (tx, tell) => {
      await lockProject(tx, p.id)
      await tx.update(boardColumn).set(input).where(eq(boardColumn.id, c.id))
      await keepBothEnds(tx, p.id)
      if ((input.kind === 'done') !== (c.kind === 'done')) {
        await tx.update(task).set({ completedAt: input.kind === 'done' ? new Date() : null }).where(eq(task.columnId, c.id))
      }
      tell.projects.add(p.id)
    })
    return reply.code(204).send()
  })
  app.delete<ColumnParams>('/api/columns/:columnId', async (req, reply) => {
    const { column: c, project: p } = await requireColumn(req.params.columnId, req.userId)
    await live.save(async (tx, tell) => {
      await lockProject(tx, p.id)
      const [{ n } = { n: 0 }] = await tx.select({ n: count() }).from(task).where(eq(task.columnId, c.id))
      if (n) throw new HttpError(409, `Move the ${n === 1 ? 'task' : `${n} tasks`} out of ${c.name} first.`)
      await tx.delete(boardColumn).where(eq(boardColumn.id, c.id))
      await keepBothEnds(tx, p.id)
      tell.projects.add(p.id)
    })
    return reply.code(204).send()
  })

  // ---- Sprints ----
  async function requireSprint(sprintId: string, userId: string, need: Need = 'edit') {
    const [s] = await db.select().from(sprint).where(eq(sprint.id, parseId(sprintId)))
    if (!s) throw new HttpError(404, "This sprint doesn't exist, or you can't see it.")
    return { sprint: s, ...(await requireProject(db, s.projectId, userId, need)) }
  }
  app.post<ProjectParams>('/api/projects/:projectId/sprints', async (req, reply) => {
    const { project: p } = await requireProject(db, req.params.projectId, req.userId, 'edit')
    const input = createSprintInput.parse(req.body)
    const id = await live.save(async (tx, tell) => {
      const [made] = await tx.insert(sprint).values({ ...input, projectId: p.id }).returning()
      tell.projects.add(p.id)
      return made!.id
    })
    reply.code(201)
    return { id }
  })
  app.patch<SprintParams>('/api/sprints/:sprintId', async (req, reply) => {
    const { sprint: s, project: p } = await requireSprint(req.params.sprintId, req.userId)
    const input = updateSprintInput.parse(req.body)
    await live.save(async (tx, tell) => {
      await tx.update(sprint).set(input).where(eq(sprint.id, s.id))
      tell.projects.add(p.id)
    })
    return reply.code(204).send()
  })
  app.delete<SprintParams>('/api/sprints/:sprintId', async (req, reply) => {
    const { sprint: s, project: p } = await requireSprint(req.params.sprintId, req.userId)
    if (s.state !== 'planned') throw new HttpError(409, 'Only a sprint that has not started can be deleted.')
    await live.save(async (tx, tell) => {
      await tx.delete(sprint).where(eq(sprint.id, s.id))
      tell.projects.add(p.id)
    })
    return reply.code(204).send()
  })
  app.post<SprintParams>('/api/sprints/:sprintId/start', async (req, reply) => {
    const { sprint: s, project: p } = await requireSprint(req.params.sprintId, req.userId)
    const input = startSprintInput.parse(req.body)
    await live.save(async (tx, tell) => {
      await lockProject(tx, p.id)
      const [running] = await tx.select().from(sprint).where(and(eq(sprint.projectId, p.id), eq(sprint.state, 'active')))
      if (running) throw new HttpError(409, `Finish ${running.name} before starting another sprint.`)
      const [started] = await tx.update(sprint).set({ ...input, state: 'active' }).where(and(eq(sprint.id, s.id), eq(sprint.state, 'planned'))).returning()
      if (!started) throw new HttpError(409, 'This sprint was already started.')
      await record(tx, { teamId: p.teamId, projectId: p.id, actorId: req.userId, kind: 'sprint-started', title: s.name })
      tell.projects.add(p.id)
    })
    return reply.code(204).send()
  })
  app.post<SprintParams>('/api/sprints/:sprintId/complete', async (req, reply) => {
    const { sprint: s, project: p } = await requireSprint(req.params.sprintId, req.userId)
    const { moveTo } = completeSprintInput.parse(req.body)
    await live.save(async (tx, tell) => {
      await lockProject(tx, p.id)
      if (moveTo) {
        const [next] = await tx.select().from(sprint).where(and(eq(sprint.id, moveTo), eq(sprint.projectId, p.id), eq(sprint.state, 'planned')))
        if (!next) throw new HttpError(400, "That sprint can't take the unfinished tasks.")
      }
      const all = await tx.select({ id: task.id, kind: boardColumn.kind }).from(task).innerJoin(boardColumn, eq(boardColumn.id, task.columnId)).where(eq(task.sprintId, s.id))
      const [finished] = await tx.update(sprint).set({ state: 'done', completedAt: new Date(), finalTotal: all.length }).where(and(eq(sprint.id, s.id), eq(sprint.state, 'active'))).returning()
      if (!finished) throw new HttpError(409, "This sprint isn't running.")
      const open = all.filter((t) => t.kind !== 'done').map((t) => t.id)
      if (open.length) await tx.update(task).set({ sprintId: moveTo }).where(inArray(task.id, open))
      await record(tx, { teamId: p.teamId, projectId: p.id, actorId: req.userId, kind: 'sprint-completed', title: s.name, to: `${all.length - open.length} of ${all.length} done` })
      tell.projects.add(p.id)
    })
    return reply.code(204).send()
  })

  app.get<SprintParams>('/api/sprints/:sprintId/burndown', async (req): Promise<Burndown> => {
    const { sprint: s } = await requireSprint(req.params.sprintId, req.userId, 'see')
    if (!s.startsOn || !s.endsOn) throw new HttpError(409, "This sprint hasn't started yet.")
    const { tz } = z.object({ tz: timeZone }).parse(req.query)
    const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(task).where(eq(task.sprintId, s.id))
    const total = s.finalTotal ?? n
    const { rows } = await db.execute<{ day: string; done: number; past: boolean }>(sql`
      select to_char(d, 'YYYY-MM-DD') as day, d::date <= (now() at time zone ${tz})::date as past,
        (select count(*)::int from task where sprint_id = ${s.id} and (completed_at at time zone ${tz})::date <= d::date) as done
      from generate_series(${s.startsOn}::timestamp, ${s.endsOn}::timestamp, interval '1 day') d order by d`)
    return {
      sprint: toSprint(s), total,
      days: rows.map((r, i) => ({ day: r.day, left: r.past ? total - r.done : null, ideal: total * (1 - (i + 1) / rows.length) })),
    }
  })
}

/** Days start and end where the reader is, not where the server is. */
export const timeZone = zone.default('UTC')
