import { randomUUID } from 'node:crypto'
import {
  bulkInput, commentInput, createTaskInput, editMessageInput, linkInput, moveTaskInput, ruleInput, updateTaskInput,
  type Rule, type TaskDetail, type TaskRef, type TaskSummary, type UpdateTaskInput,
} from '@collabtask/shared'
import { alias } from 'drizzle-orm/pg-core'
import { and, asc, desc, eq, inArray, isNotNull, max, ne, or, sql, type SQL } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { HttpError, parseId, requireChannel, requireMaker, requireMember, requireProject, requireTask, type Db } from './access.ts'
import { postMessage } from './chat.ts'
import type { Database } from './db.ts'
import { fileInfo } from './files.ts'
import { notify, record, visibleProject, type Entry } from './history.ts'
import type { Live, Tell } from './live.ts'
import { lockProject, setOrder } from './projects.ts'
import { boardColumn, channel, comment, file, message, project, projectGuest, rule, sprint, task, taskLink, teamMember, timeEntry, user } from './schema.ts'

type TeamParams = { Params: { teamId: string } }
type ProjectParams = { Params: { projectId: string } }
type TaskParams = { Params: { taskId: string } }
type Project = typeof project.$inferSelect
type Task = typeof task.$inferSelect
type Column = typeof boardColumn.$inferSelect

const keyOf = (p: { key: string }, t: { number: number }) => `${p.key}-${t.number}`
const base = (p: Project, t: Task, actorId: string | null) =>
  ({ teamId: p.teamId, projectId: p.id, taskId: t.id, actorId, taskKey: keyOf(p, t), title: t.title }) satisfies Omit<Entry, 'kind'>

const nameOf = async (tx: Db, userId: string | null) =>
  userId ? (await tx.select({ name: user.name }).from(user).where(eq(user.id, userId)))[0]?.name ?? null : null

/** Every id a task points at must belong to the same project, and the person must be able to see it. */
async function checkFields(tx: Db, p: Project, input: UpdateTaskInput, self?: string) {
  if (input.assigneeId) {
    const [ok] = await tx.select({ role: teamMember.role, guest: projectGuest.userId }).from(teamMember)
      .leftJoin(projectGuest, and(eq(projectGuest.projectId, p.id), eq(projectGuest.userId, teamMember.userId)))
      .where(and(eq(teamMember.teamId, p.teamId), eq(teamMember.userId, input.assigneeId)))
    if (!ok || (ok.role === 'guest' && !ok.guest)) throw new HttpError(400, "That person can't see this project, so they can't be given its tasks.")
  }
  if (input.columnId) {
    const [ok] = await tx.select().from(boardColumn).where(and(eq(boardColumn.id, input.columnId), eq(boardColumn.projectId, p.id)))
    if (!ok) throw new HttpError(400, 'That column is not on this board any more.')
  }
  if (input.sprintId) {
    const [ok] = await tx.select().from(sprint).where(and(eq(sprint.id, input.sprintId), eq(sprint.projectId, p.id), ne(sprint.state, 'done')))
    if (!ok) throw new HttpError(400, "That sprint can't take new tasks.")
  }
  if (input.parentId) {
    // Walk up from the new parent. Meeting this task again would make a loop.
    const { rows } = await tx.execute<{ id: string; project_id: string }>(sql`
      with recursive up as (select id, parent_id, project_id, 1 as depth from task where id = ${input.parentId}
        union all select t.id, t.parent_id, t.project_id, depth + 1 from task t join up on t.id = up.parent_id where depth < 20)
      select id, project_id from up`)
    if (rows[0]?.project_id !== p.id) throw new HttpError(400, 'Pick a parent task from the same project.')
    if (rows.some((r) => r.id === self)) throw new HttpError(400, "A task can't sit inside itself.")
  }
}

/** Moves a task and rewrites the order of the column it lands in, while the board is locked. */
async function placeTask(tx: Db, tell: Tell, p: Project, t: Task, columnId: string, beforeId: string | null, actorId: string | null) {
  const columns = await tx.select().from(boardColumn).where(eq(boardColumn.projectId, p.id))
  const from = columns.find((c) => c.id === t.columnId)!
  const to = columns.find((c) => c.id === columnId)
  if (!to) throw new HttpError(400, 'That column is not on this board any more.')
  const order = (await tx.select({ id: task.id }).from(task).where(and(eq(task.columnId, to.id), ne(task.id, t.id))).orderBy(asc(task.position), asc(task.number))).map((x) => x.id)
  const at = beforeId ? order.indexOf(beforeId) : -1
  order.splice(at < 0 ? order.length : at, 0, t.id)
  if (from.id !== to.id) {
    const done = to.kind === 'done'
    await tx.update(task).set({ columnId: to.id, completedAt: done ? t.completedAt ?? new Date() : null }).where(eq(task.id, t.id))
    await record(tx, { ...base(p, t, actorId), kind: 'moved', from: from.name, to: to.name })
  }
  await setOrder(tx, task, order)
  tell.projects.add(p.id)
  return from.id === to.id ? undefined : { from, to }
}

/** Saves changed fields with one history entry each. Unchanged fields are left alone. */
async function changeTask(tx: Db, tell: Tell, p: Project, t: Task, input: UpdateTaskInput, actorId: string | null) {
  await checkFields(tx, p, input, t.id)
  const { columnId, ...fields } = input
  const entries: Entry[] = []
  const log = (kind: Entry['kind'], from: string | null, to: string | null) => entries.push({ ...base(p, t, actorId), title: input.title ?? t.title, kind, from, to })
  const changed = <K extends keyof typeof fields>(k: K) => fields[k] !== undefined && JSON.stringify(fields[k]) !== JSON.stringify(t[k])

  if (changed('title')) log('title', t.title, fields.title!)
  if (changed('description')) log('description', null, null)
  if (changed('type')) log('type', t.type, fields.type!)
  if (changed('priority')) log('priority', t.priority, fields.priority!)
  if (changed('labels')) log('labels', t.labels.join(', ') || null, fields.labels!.join(', ') || null)
  if (changed('dueOn')) log('due', t.dueOn, fields.dueOn!)
  if (changed('estimate')) log('estimate', t.estimate?.toString() ?? null, fields.estimate?.toString() ?? null)
  if (changed('assigneeId')) {
    log('assignee', await nameOf(tx, t.assigneeId), await nameOf(tx, fields.assigneeId!))
    await notify(tx, tell, [fields.assigneeId], { teamId: p.teamId, kind: 'assigned', actorId, taskId: t.id, text: input.title ?? t.title })
  }
  if (changed('sprintId')) {
    const names = await tx.select({ id: sprint.id, name: sprint.name }).from(sprint).where(eq(sprint.projectId, p.id))
    const name = (id: string | null) => names.find((s) => s.id === id)?.name ?? null
    log('sprint', name(t.sprintId), name(fields.sprintId!))
  }
  if (changed('parentId')) {
    const parent = async (id: string | null) => (id ? (await tx.select({ title: task.title }).from(task).where(eq(task.id, id)))[0]?.title ?? null : null)
    log('parent', await parent(t.parentId), await parent(fields.parentId!))
  }
  if (entries.length) {
    await tx.update(task).set(fields).where(eq(task.id, t.id))
    await record(tx, entries)
    tell.projects.add(p.id)
  }
  return columnId && columnId !== t.columnId ? placeTask(tx, tell, p, { ...t, title: input.title ?? t.title }, columnId, null, actorId) : undefined
}

/**
 * Runs a project's workflows after a task is made or moved. What a workflow does never sets off
 * another one, so two of them can't chase each other forever.
 */
async function runRules(tx: Db, tell: Tell, p: Project, taskId: string, event: { created: true } | { from: Column; to: Column }) {
  const wanted = 'created' in event
    ? eq(rule.trigger, 'created')
    : or(and(eq(rule.trigger, 'moved'), eq(rule.columnId, event.to.id)), event.to.kind === 'done' && event.from.kind !== 'done' ? eq(rule.trigger, 'done') : undefined)
  const rules = await tx.select().from(rule).where(and(eq(rule.projectId, p.id), rule.enabled, wanted)).orderBy(asc(rule.createdAt))
  for (const r of rules) {
    const [t] = await tx.select().from(task).where(eq(task.id, taskId))
    if (!t) return
    const what = 'created' in event ? 'was created' : r.trigger === 'done' ? 'is done' : `moved to ${event.to.name}`
    let ran = false
    if (r.action === 'post' && r.channelId) {
      await postMessage(tx, tell, r.channelId, { id: randomUUID(), authorId: null, body: `${keyOf(p, t)} ${t.title} ${what}.` })
      ran = true
    } else if (r.userId) {
      // The person may have left, or lost access, since the workflow was made.
      const allowed = await checkFields(tx, p, { assigneeId: r.userId }).then(() => true, (error) => { if (error instanceof HttpError) return false; throw error })
      if (allowed && r.action === 'assign' && t.assigneeId !== r.userId) {
        await changeTask(tx, tell, p, t, { assigneeId: r.userId }, null)
        ran = true
      } else if (allowed && r.action === 'notify') {
        await notify(tx, tell, [r.userId], { teamId: p.teamId, kind: 'workflow', taskId: t.id, text: `${t.title} ${what}` })
        ran = true
      }
    }
    if (ran) await tx.update(rule).set({ runs: sql`${rule.runs} + 1`, lastRunAt: new Date() }).where(eq(rule.id, r.id))
  }
}

const assignee = alias(user, 'assignee')
const child = alias(task, 'child')
const childColumn = alias(boardColumn, 'child_column')
const blocker = alias(task, 'blocker')
const blockerColumn = alias(boardColumn, 'blocker_column')

export async function listTasks(db: Db, where: SQL | undefined, order: SQL[] = [asc(boardColumn.position), asc(task.position), asc(task.number)], limit = 2000): Promise<TaskSummary[]> {
  const children = (extra: SQL) => sql<number>`(select count(*)::int from ${task} ${child} join ${boardColumn} ${childColumn} on ${childColumn.id} = ${child.columnId} where ${child.parentId} = ${task.id} ${extra})`
  const rows = await db.select({
    t: task, key: project.key, projectName: project.name, column: boardColumn.name, kind: boardColumn.kind, assigneeName: assignee.name,
    comments: sql<number>`(select count(*)::int from ${comment} where ${comment.taskId} = ${task.id})`,
    subtasks: children(sql``), subtasksDone: children(sql`and ${childColumn.kind} = 'done'`),
    blocked: sql<boolean>`exists (select 1 from ${taskLink} join ${task} ${blocker} on ${blocker.id} = ${taskLink.fromId} join ${boardColumn} ${blockerColumn} on ${blockerColumn.id} = ${blocker.columnId} where ${taskLink.toId} = ${task.id} and ${taskLink.kind} = 'blocks' and ${blockerColumn.kind} <> 'done')`,
  }).from(task)
    .innerJoin(project, eq(project.id, task.projectId)).innerJoin(boardColumn, eq(boardColumn.id, task.columnId)).leftJoin(assignee, eq(assignee.id, task.assigneeId))
    // shortcut: a project's first 2,000 tasks, add paging when one gets that big.
    .where(where).orderBy(...order).limit(limit)
  return rows.map(({ t, key, assigneeName, ...r }) => ({
    ...r, id: t.id, key: `${key}-${t.number}`, projectId: t.projectId, title: t.title, type: t.type, priority: t.priority, columnId: t.columnId,
    sprintId: t.sprintId, parentId: t.parentId, assignee: t.assigneeId && assigneeName ? { userId: t.assigneeId, name: assigneeName } : null,
    labels: t.labels, dueOn: t.dueOn, estimate: t.estimate, createdAt: t.createdAt.toISOString(), completedAt: t.completedAt?.toISOString() ?? null,
  }))
}

export function taskRoutes(app: FastifyInstance, db: Database, live: Live) {
  app.get<ProjectParams>('/api/projects/:projectId/tasks', async (req): Promise<TaskSummary[]> => {
    const { project: p } = await requireProject(db, req.params.projectId, req.userId)
    return listTasks(db, eq(task.projectId, p.id))
  })
  /** Everything given to me that isn't finished, soonest first. */
  app.get<TeamParams>('/api/teams/:teamId/my-tasks', async (req): Promise<TaskSummary[]> => {
    const { team, role } = await requireMember(db, req.params.teamId, req.userId)
    return listTasks(db, and(eq(project.teamId, team.id), eq(task.assigneeId, req.userId), ne(boardColumn.kind, 'done'), visibleProject(req.userId, role === 'guest')),
      [sql`${task.dueOn} asc nulls last`, asc(task.createdAt)], 300)
  })

  app.post<ProjectParams>('/api/projects/:projectId/tasks', async (req, reply) => {
    const { project: seen } = await requireProject(db, req.params.projectId, req.userId, 'edit')
    const { sourceMessageId, columnId, ...input } = createTaskInput.parse(req.body)
    if (sourceMessageId) {
      const [m] = await db.select({ channelId: message.channelId, deletedAt: message.deletedAt }).from(message).where(eq(message.id, sourceMessageId))
      if (!m || m.deletedAt) throw new HttpError(404, 'That message was deleted.')
      const { channel: c } = await requireChannel(db, m.channelId, req.userId)
      if (c.teamId !== seen.teamId) throw new HttpError(400, 'That message belongs to another team.')
    }
    const made = await live.save(async (tx, tell) => {
      const p = await lockProject(tx, seen.id)
      await checkFields(tx, p, { ...input, columnId })
      const [first] = await tx.select().from(boardColumn).where(and(eq(boardColumn.projectId, p.id), columnId ? eq(boardColumn.id, columnId) : ne(boardColumn.kind, 'done'))).orderBy(asc(boardColumn.position)).limit(1)
      const [{ last } = { last: 0 }] = await tx.select({ last: max(task.position) }).from(task).where(eq(task.columnId, first!.id))
      const number = p.lastNumber + 1
      await tx.update(project).set({ lastNumber: number }).where(eq(project.id, p.id))
      const [t] = await tx.insert(task).values({
        ...input, projectId: p.id, number, columnId: first!.id, position: (last ?? 0) + 1, reporterId: req.userId, sourceMessageId,
        completedAt: first!.kind === 'done' ? new Date() : null,
      }).returning()
      await record(tx, { ...base(p, t!, req.userId), kind: 'created' })
      await notify(tx, tell, [t!.assigneeId], { teamId: p.teamId, kind: 'assigned', actorId: req.userId, taskId: t!.id, text: t!.title })
      await runRules(tx, tell, p, t!.id, { created: true })
      tell.projects.add(p.id)
      return { id: t!.id, key: keyOf(p, t!) }
    })
    reply.code(201)
    return made
  })

  app.get<TaskParams>('/api/tasks/:taskId', async (req): Promise<TaskDetail> => {
    const { task: t, project: p, canEdit } = await requireTask(db, req.params.taskId, req.userId)
    const refs = (where: SQL | undefined) => db.select({ id: task.id, number: task.number, title: task.title, kind: boardColumn.kind }).from(task)
      .innerJoin(boardColumn, eq(boardColumn.id, task.columnId)).where(where).orderBy(asc(task.number))
    const toRef = (r: Awaited<ReturnType<typeof refs>>[number]): TaskRef => ({ id: r.id, key: keyOf(p, r), title: r.title, done: r.kind === 'done' })
    const [[summary], parent, children, links, comments, files, [time], [source], reporter] = await Promise.all([
      listTasks(db, eq(task.id, t.id)),
      t.parentId ? refs(eq(task.id, t.parentId)) : [],
      refs(eq(task.parentId, t.id)),
      db.select().from(taskLink).where(or(eq(taskLink.fromId, t.id), eq(taskLink.toId, t.id))),
      db.select({ c: comment, name: user.name }).from(comment).leftJoin(user, eq(user.id, comment.authorId)).where(eq(comment.taskId, t.id)).orderBy(asc(comment.createdAt)),
      db.select(fileInfo).from(file).where(eq(file.taskId, t.id)).orderBy(asc(file.createdAt)),
      db.select({ minutes: sql<number>`coalesce(sum(extract(epoch from (${timeEntry.endedAt} - ${timeEntry.startedAt})) / 60), 0)::int` }).from(timeEntry).where(and(eq(timeEntry.taskId, t.id), isNotNull(timeEntry.endedAt))),
      t.sourceMessageId
        ? db.select({ channelId: channel.id, channelName: channel.name, messageId: message.id, kind: channel.kind }).from(message).innerJoin(channel, eq(channel.id, message.channelId)).where(eq(message.id, t.sourceMessageId))
        : [],
      nameOf(db, t.reporterId),
    ])
    const linked = links.length ? await refs(inArray(task.id, links.map((l) => (l.fromId === t.id ? l.toId : l.fromId)))) : []
    // Only say where it came from to people who can open that conversation.
    const canOpen = source && await requireChannel(db, source.channelId, req.userId).then(() => true, () => false)
    const mentioned = [...new Set(comments.flatMap((c) => c.c.mentions))]
    const names = mentioned.length ? await db.select({ userId: user.id, name: user.name }).from(user).where(inArray(user.id, mentioned)) : []
    return {
      ...summary!, description: t.description, canEdit, files, minutes: time?.minutes ?? 0,
      reporter: t.reporterId && reporter ? { userId: t.reporterId, name: reporter } : null,
      parent: parent[0] ? toRef(parent[0]) : null,
      children: children.map(toRef),
      links: linked.map((r) => {
        const l = links.find((x) => x.fromId === r.id || x.toId === r.id)!
        return { ...toRef(r), how: l.kind === 'relates' ? 'relates to' as const : l.fromId === t.id ? 'blocks' as const : 'blocked by' as const }
      }),
      source: canOpen ? { channelId: source.channelId, channelName: source.kind === 'dm' ? 'a direct message' : source.channelName, messageId: source.messageId } : null,
      comment: comments.map(({ c, name }) => ({
        id: c.id, author: c.authorId && name ? { userId: c.authorId, name } : null, body: c.body,
        mentions: names.filter((n) => c.mentions.includes(n.userId)), createdAt: c.createdAt.toISOString(), edited: !!c.editedAt,
      })),
    }
  })

  /** Reads the task again inside the lock, so two people editing at once both get honest history. */
  const locked = async (tx: Db, projectId: string, taskId: string) => {
    const p = await lockProject(tx, projectId)
    const [t] = await tx.select().from(task).where(eq(task.id, taskId))
    if (!t) throw new HttpError(404, 'This task was deleted.')
    return { p, t }
  }
  app.patch<TaskParams>('/api/tasks/:taskId', async (req, reply) => {
    const { task: seen } = await requireTask(db, req.params.taskId, req.userId, 'edit')
    const input = updateTaskInput.parse(req.body)
    await live.save(async (tx, tell) => {
      const { p, t } = await locked(tx, seen.projectId, seen.id)
      const moved = await changeTask(tx, tell, p, t, input, req.userId)
      if (moved) await runRules(tx, tell, p, t.id, moved)
    })
    return reply.code(204).send()
  })
  app.post<TaskParams>('/api/tasks/:taskId/move', async (req, reply) => {
    const { task: seen } = await requireTask(db, req.params.taskId, req.userId, 'edit')
    const { columnId, beforeId } = moveTaskInput.parse(req.body)
    await live.save(async (tx, tell) => {
      const { p, t } = await locked(tx, seen.projectId, seen.id)
      const moved = await placeTask(tx, tell, p, t, columnId, beforeId, req.userId)
      if (moved) await runRules(tx, tell, p, t.id, moved)
    })
    return reply.code(204).send()
  })
  /** Ticking a task off, from anywhere: it goes to the board's first done column, or back to its first one. */
  app.post<TaskParams>('/api/tasks/:taskId/done', async (req, reply) => {
    const { task: seen } = await requireTask(db, req.params.taskId, req.userId, 'edit')
    const { done } = z.object({ done: z.boolean() }).parse(req.body)
    await live.save(async (tx, tell) => {
      const { p, t } = await locked(tx, seen.projectId, seen.id)
      const columns = await tx.select().from(boardColumn).where(eq(boardColumn.projectId, p.id)).orderBy(asc(boardColumn.position))
      if ((columns.find((c) => c.id === t.columnId)!.kind === 'done') === done) return
      const moved = await placeTask(tx, tell, p, t, columns.find((c) => (c.kind === 'done') === done)!.id, null, req.userId)
      if (moved) await runRules(tx, tell, p, t.id, moved)
    })
    return reply.code(204).send()
  })
  async function removeTask(tx: Db, p: Project, t: Task, actorId: string) {
    await record(tx, { ...base(p, t, actorId), taskId: null, kind: 'deleted' })
    await tx.delete(task).where(eq(task.id, t.id))
  }
  app.delete<TaskParams>('/api/tasks/:taskId', async (req, reply) => {
    const { task: seen } = await requireTask(db, req.params.taskId, req.userId, 'edit')
    await live.save(async (tx, tell) => {
      const { p, t } = await locked(tx, seen.projectId, seen.id)
      await removeTask(tx, p, t, req.userId)
      tell.projects.add(p.id)
    })
    return reply.code(204).send()
  })
  app.post<ProjectParams>('/api/projects/:projectId/tasks/bulk', async (req, reply) => {
    const { project: seen } = await requireProject(db, req.params.projectId, req.userId, 'edit')
    const { ids, changes, remove } = bulkInput.parse(req.body)
    await live.save(async (tx, tell) => {
      const p = await lockProject(tx, seen.id)
      // Tasks from any other project are simply not found.
      const tasks = await tx.select().from(task).where(and(eq(task.projectId, p.id), inArray(task.id, ids))).orderBy(asc(task.position))
      for (const t of tasks) {
        if (remove) await removeTask(tx, p, t, req.userId)
        else {
          const moved = await changeTask(tx, tell, p, t, changes!, req.userId)
          if (moved) await runRules(tx, tell, p, t.id, moved)
        }
      }
      tell.projects.add(p.id)
    })
    return reply.code(204).send()
  })

  // ---- Comments ----
  app.post<TaskParams>('/api/tasks/:taskId/comments', async (req, reply) => {
    const { task: t, project: p } = await requireTask(db, req.params.taskId, req.userId)
    const input = commentInput.parse(req.body)
    await live.save(async (tx, tell) => {
      const able = await tx.select({ id: teamMember.userId }).from(teamMember)
        .leftJoin(projectGuest, and(eq(projectGuest.projectId, p.id), eq(projectGuest.userId, teamMember.userId)))
        .where(and(eq(teamMember.teamId, p.teamId), or(ne(teamMember.role, 'guest'), isNotNull(projectGuest.userId))))
      const canSee = (id: string | null) => able.some((a) => a.id === id)
      const mentions = input.mentions.filter(canSee)
      await tx.insert(comment).values({ taskId: t.id, authorId: req.userId, body: input.body, mentions })
      await record(tx, { ...base(p, t, req.userId), kind: 'comment', to: input.body.slice(0, 200) })
      const notice = { teamId: p.teamId, actorId: req.userId, taskId: t.id, text: input.body }
      await notify(tx, tell, mentions, { ...notice, kind: 'mention' })
      await notify(tx, tell, [t.assigneeId, t.reporterId].filter((id) => canSee(id) && !mentions.includes(id!)), { ...notice, kind: 'comment' })
      tell.projects.add(p.id)
    })
    return reply.code(204).send()
  })
  type CommentParams = { Params: { commentId: string } }
  async function requireComment(commentId: string, userId: string) {
    const [c] = await db.select().from(comment).where(eq(comment.id, parseId(commentId)))
    if (!c) throw new HttpError(404, "This comment doesn't exist any more.")
    return { c, ...(await requireTask(db, c.taskId, userId)) }
  }
  app.patch<CommentParams>('/api/comments/:commentId', async (req, reply) => {
    const { c, project: p } = await requireComment(req.params.commentId, req.userId)
    if (c.authorId !== req.userId) throw new HttpError(403, 'You can only edit your own comments.')
    const { body } = editMessageInput.parse(req.body)
    await live.save(async (tx, tell) => {
      await tx.update(comment).set({ body, editedAt: new Date() }).where(eq(comment.id, c.id))
      tell.projects.add(p.id)
    })
    return reply.code(204).send()
  })
  app.delete<CommentParams>('/api/comments/:commentId', async (req, reply) => {
    const { c, project: p, canManage } = await requireComment(req.params.commentId, req.userId)
    if (c.authorId !== req.userId && !canManage) throw new HttpError(403, 'You can only delete your own comments.')
    await live.save(async (tx, tell) => {
      await tx.delete(comment).where(eq(comment.id, c.id))
      tell.projects.add(p.id)
    })
    return reply.code(204).send()
  })

  // ---- Links ----
  app.post<TaskParams>('/api/tasks/:taskId/links', async (req, reply) => {
    const { task: t, project: p } = await requireTask(db, req.params.taskId, req.userId, 'edit')
    const { toId, kind } = linkInput.parse(req.body)
    const [other] = await db.select().from(task).where(and(eq(task.id, toId), eq(task.projectId, p.id)))
    if (!other || other.id === t.id) throw new HttpError(400, 'Pick another task from the same project.')
    await live.save(async (tx, tell) => {
      await lockProject(tx, p.id)
      const [there] = await tx.select().from(taskLink).where(or(and(eq(taskLink.fromId, t.id), eq(taskLink.toId, toId)), and(eq(taskLink.fromId, toId), eq(taskLink.toId, t.id))))
      if (there) throw new HttpError(409, 'Those two tasks are already linked. Remove that link first.')
      await tx.insert(taskLink).values({ fromId: t.id, toId, kind })
      await record(tx, { ...base(p, t, req.userId), kind: 'link', to: `${kind === 'blocks' ? 'blocks' : 'relates to'} ${keyOf(p, other)}` })
      tell.projects.add(p.id)
    })
    return reply.code(204).send()
  })
  app.delete<{ Params: { taskId: string; otherId: string } }>('/api/tasks/:taskId/links/:otherId', async (req, reply) => {
    const { task: t, project: p } = await requireTask(db, req.params.taskId, req.userId, 'edit')
    const other = parseId(req.params.otherId)
    await live.save(async (tx, tell) => {
      const [gone] = await tx.delete(taskLink).where(or(and(eq(taskLink.fromId, t.id), eq(taskLink.toId, other)), and(eq(taskLink.fromId, other), eq(taskLink.toId, t.id)))).returning()
      if (!gone) return
      const [o] = await tx.select().from(task).where(eq(task.id, other))
      await record(tx, { ...base(p, t, req.userId), kind: 'unlink', from: o ? keyOf(p, o) : null })
      tell.projects.add(p.id)
    })
    return reply.code(204).send()
  })

  // ---- Workflows ----
  const toRule = ({ teamId: _, createdAt: __, lastRunAt, ...r }: typeof rule.$inferSelect): Rule => ({ ...r, lastRunAt: lastRunAt?.toISOString() ?? null })
  app.get<TeamParams>('/api/teams/:teamId/rules', async (req): Promise<Rule[]> => {
    const { team } = await requireMaker(db, req.params.teamId, req.userId)
    const rows = await db.select().from(rule).where(eq(rule.teamId, team.id)).orderBy(desc(rule.createdAt))
    // Don't show that a private group exists to people outside it.
    const mine = await db.execute<{ id: string }>(sql`select channel_id as id from channel_member where user_id = ${req.userId}`)
    const open = await db.select({ id: channel.id }).from(channel).where(and(eq(channel.teamId, team.id), eq(channel.kind, 'public')))
    const visible = new Set([...mine.rows, ...open].map((c) => c.id))
    return rows.filter((r) => !r.channelId || visible.has(r.channelId)).map(toRule)
  })
  app.post<TeamParams>('/api/teams/:teamId/rules', async (req, reply) => {
    const { team } = await requireMaker(db, req.params.teamId, req.userId)
    const input = ruleInput.parse(req.body)
    const { project: p } = await requireProject(db, input.projectId, req.userId, 'edit')
    if (p.teamId !== team.id) throw new HttpError(400, 'Pick a project from this team.')
    await checkFields(db, p, { columnId: input.trigger === 'moved' ? input.columnId! : undefined, assigneeId: input.action === 'post' ? null : input.userId })
    if (input.action === 'post') {
      const { channel: c } = await requireChannel(db, input.channelId!, req.userId)
      if (c.teamId !== team.id || c.kind === 'dm') throw new HttpError(400, 'Pick a group from this team.')
    }
    await live.save(async (tx, tell) => {
      await tx.insert(rule).values({
        ...input, teamId: team.id,
        columnId: input.trigger === 'moved' ? input.columnId : null,
        channelId: input.action === 'post' ? input.channelId : null,
        userId: input.action === 'post' ? null : input.userId,
      })
      await record(tx, { teamId: team.id, projectId: p.id, actorId: req.userId, kind: 'rule', title: input.name })
      tell.projects.add(p.id)
    })
    return reply.code(204).send()
  })
  type RuleParams = { Params: { ruleId: string } }
  async function requireRule(ruleId: string, userId: string) {
    const [r] = await db.select().from(rule).where(eq(rule.id, parseId(ruleId)))
    if (!r) throw new HttpError(404, "This workflow doesn't exist any more.")
    const access = await requireProject(db, r.projectId, userId, 'edit')
    if (r.channelId) {
      const [c] = await db.select({ kind: channel.kind }).from(channel).where(eq(channel.id, r.channelId))
      if (c?.kind === 'private') await requireChannel(db, r.channelId, userId)
    }
    return { r, ...access }
  }
  app.patch<RuleParams>('/api/rules/:ruleId', async (req, reply) => {
    const { r } = await requireRule(req.params.ruleId, req.userId)
    const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body)
    await live.save(async (tx, tell) => {
      await tx.update(rule).set({ enabled }).where(eq(rule.id, r.id))
      tell.projects.add(r.projectId)
    })
    return reply.code(204).send()
  })
  app.delete<RuleParams>('/api/rules/:ruleId', async (req, reply) => {
    const { r } = await requireRule(req.params.ruleId, req.userId)
    await live.save(async (tx, tell) => {
      await tx.delete(rule).where(eq(rule.id, r.id))
      tell.projects.add(r.projectId)
    })
    return reply.code(204).send()
  })
}
