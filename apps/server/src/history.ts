import type { Activity, ActivityKind, Notification } from '@collabtask/shared'
import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, ne, or, sql } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { requireMember, type Db } from './access.ts'
import type { Database } from './db.ts'
import type { Live, Tell } from './live.ts'
import { activity, boardColumn, notification, project, projectGuest, task, teamMember, user } from './schema.ts'

export type Entry = Omit<typeof activity.$inferInsert, 'id' | 'at'>
/** Always called inside the same transaction as the change, so the history can't drift from the truth. */
export const record = (tx: Db, entry: Entry | Entry[]) => tx.insert(activity).values(entry as Entry[])

type Notice = Omit<typeof notification.$inferInsert, 'id' | 'createdAt' | 'readAt' | 'userId'>
/** Never notifies people about their own actions. */
export async function notify(tx: Db, tell: Tell, userIds: (string | null | undefined)[], notice: Notice) {
  const people = [...new Set(userIds)].filter((id): id is string => !!id && id !== notice.actorId)
  if (!people.length) return
  await tx.insert(notification).values(people.map((userId) => ({ ...notice, userId, text: notice.text.slice(0, 200) }))).onConflictDoNothing()
  people.forEach((id) => tell.notices.add(id))
}

/** The part of a query that hides projects a guest was not added to. */
export const visibleProject = (userId: string, guest: boolean) =>
  guest ? sql`exists (select 1 from ${projectGuest} where ${projectGuest.projectId} = ${project.id} and ${projectGuest.userId} = ${userId})` : undefined

/** Reminds people once about each open task that is due tomorrow, today or already late. */
export async function remindAboutDueTasks(live: Live) {
  await live.save(async (tx, tell) => {
    const soon = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)
    const due = await tx
      .select({ id: task.id, title: task.title, dueOn: task.dueOn, userId: task.assigneeId, teamId: project.teamId })
      .from(task)
      .innerJoin(project, eq(project.id, task.projectId))
      .innerJoin(teamMember, and(eq(teamMember.teamId, project.teamId), eq(teamMember.userId, task.assigneeId)))
      .innerJoin(boardColumn, eq(boardColumn.id, task.columnId))
      .where(and(ne(boardColumn.kind, 'done'), lte(task.dueOn, soon),
        sql`not exists (select 1 from ${notification} where ${notification.onceKey} = 'due:' || ${task.id} || ':' || ${task.dueOn} || ':' || ${task.assigneeId})`))
      .limit(500)
    for (const t of due) {
      await notify(tx, tell, [t.userId], { teamId: t.teamId, kind: 'due', text: t.title, taskId: t.id, onceKey: `due:${t.id}:${t.dueOn}:${t.userId}` })
    }
  })
}

const activityQuery = z.object({
  projectId: z.uuid().optional(),
  taskId: z.uuid().optional(),
  userId: z.string().max(100).optional(),
  kind: z.string().max(200).optional(),
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
  before: z.coerce.number().int().optional(),
})

export function historyRoutes(app: FastifyInstance, db: Database, live: Live) {
  app.get<{ Params: { teamId: string } }>('/api/teams/:teamId/activity', async (req): Promise<Activity[]> => {
    const { team, role } = await requireMember(db, req.params.teamId, req.userId)
    const q = activityQuery.parse(req.query)
    const guest = role === 'guest'
    const rows = await db
      .select({ a: activity, name: user.name })
      .from(activity)
      .leftJoin(user, eq(user.id, activity.actorId))
      .leftJoin(project, eq(project.id, activity.projectId))
      .where(and(
        eq(activity.teamId, team.id),
        guest ? and(isNotNull(activity.projectId), visibleProject(req.userId, true)) : undefined,
        q.projectId ? eq(activity.projectId, q.projectId) : undefined,
        q.taskId ? eq(activity.taskId, q.taskId) : undefined,
        q.userId ? eq(activity.actorId, q.userId) : undefined,
        q.kind ? inArray(activity.kind, q.kind.split(',') as ActivityKind[]) : undefined,
        q.from ? gte(activity.at, new Date(q.from)) : undefined,
        q.to ? lt(activity.at, new Date(q.to)) : undefined,
        q.before ? lt(activity.id, q.before) : undefined,
      ))
      .orderBy(desc(activity.id))
      .limit(50)
    return rows.map(({ a, name }) => ({
      id: a.id, at: a.at.toISOString(), actor: a.actorId && name ? { userId: a.actorId, name } : null,
      kind: a.kind, projectId: a.projectId, taskId: a.taskId, taskKey: a.taskKey, title: a.title, from: a.from, to: a.to,
    }))
  })

  app.get<{ Params: { teamId: string } }>('/api/teams/:teamId/notifications', async (req): Promise<Notification[]> => {
    const { team } = await requireMember(db, req.params.teamId, req.userId)
    const rows = await db
      .select({ n: notification, name: user.name })
      .from(notification)
      .leftJoin(user, eq(user.id, notification.actorId))
      .where(and(eq(notification.userId, req.userId), eq(notification.teamId, team.id)))
      .orderBy(desc(notification.createdAt))
      .limit(60)
    return rows.map(({ n, name }) => ({
      id: n.id, kind: n.kind, at: n.createdAt.toISOString(), read: !!n.readAt, from: name, text: n.text,
      channelId: n.channelId, messageId: n.messageId, taskId: n.taskId,
    }))
  })

  app.post<{ Params: { teamId: string } }>('/api/teams/:teamId/notifications/read', async (req, reply) => {
    const { team } = await requireMember(db, req.params.teamId, req.userId)
    const only = z.object({ ids: z.array(z.uuid()).max(100).optional(), channelId: z.uuid().optional(), taskId: z.uuid().optional() }).parse(req.body ?? {})
    await live.save(async (tx, tell) => {
      const changed = await tx.update(notification).set({ readAt: new Date() }).where(and(
        eq(notification.userId, req.userId), eq(notification.teamId, team.id), isNull(notification.readAt),
        only.ids ? inArray(notification.id, only.ids) : undefined,
        or(only.channelId ? eq(notification.channelId, only.channelId) : undefined, only.taskId ? eq(notification.taskId, only.taskId) : undefined),
      )).returning({ id: notification.id })
      if (changed.length) tell.notices.add(req.userId)
    })
    return reply.code(204).send()
  })
}

