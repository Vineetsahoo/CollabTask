import { decisionInput, pageInput, savePageInput, TASK_KEY, type Away, type Decision, type PageDetail, type PageInfo, type PageVersion, type SavedPage, type TaskCard } from '@collabtask/shared'
import { and, asc, desc, eq, gt, inArray, isNull, lt, ne, or, sql, type SQL } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { diff3Merge } from 'node-diff3'
import { HttpError, isAdmin, parseId, requireChannel, requireMember, requireProject, type Db } from './access.ts'
import { requireMessage } from './chat.ts'
import type { Database } from './db.ts'
import { listNotices, record, visibleProject } from './history.ts'
import type { Live, Tell } from './live.ts'
import { activity, boardColumn, channel, channelMember, decision, message, notification, page, pageVersion, project, task, teamMember, user } from './schema.ts'
import { mustBeSure } from './talk.ts'
import { listTasks } from './tasks.ts'
import { localTime } from './time.ts'

type TeamParams = { Params: { teamId: string } }
type ProjectParams = { Params: { projectId: string } }
type PageParams = { Params: { pageId: string } }
const KEPT_VERSIONS = 50

/** Two people's edits to the same page. Different lines are combined, and where both changed the same lines, both are kept. */
export function joinEdits(mine: string, base: string, theirs: string) {
  let doubled = false
  const lines = diff3Merge(mine.split('\n'), base.split('\n'), theirs.split('\n'), { excludeFalseConflicts: true }).flatMap((part) => {
    if (part.ok) return part.ok
    doubled = true
    return [...part.conflict!.b, ...part.conflict!.a]
  })
  return { body: lines.join('\n'), doubled }
}

export function togetherRoutes(app: FastifyInstance, db: Database, live: Live) {
  // ---- Decisions ----
  async function listDecisions(where: SQL | undefined, viewer: { userId: string; admin: boolean }, limit: number): Promise<Decision[]> {
    const rows = await db.select({ d: decision, p: project, by: user.name, channelId: channel.id, channelName: channel.name, kind: channel.kind, inIt: channelMember.userId }).from(decision)
      .innerJoin(project, eq(project.id, decision.projectId)).leftJoin(user, eq(user.id, decision.decidedBy))
      .leftJoin(message, eq(message.id, decision.messageId)).leftJoin(channel, eq(channel.id, message.channelId))
      .leftJoin(channelMember, and(eq(channelMember.channelId, channel.id), eq(channelMember.userId, viewer.userId)))
      .where(where).orderBy(desc(decision.createdAt)).limit(limit)
    return rows.map(({ d, p, by, channelId, channelName, kind, inIt }) => ({
      id: d.id, projectId: p.id, projectName: p.name, text: d.text, at: d.createdAt.toISOString(), by: d.decidedBy && by ? { userId: d.decidedBy, name: by } : null,
      // Where it was said is only shown to people who can go there.
      source: inIt && channelId && d.messageId ? { channelId, channelName: kind === 'dm' ? 'a direct message' : channelName!, messageId: d.messageId } : null,
      canRemove: viewer.admin || d.decidedBy === viewer.userId || p.createdBy === viewer.userId,
    }))
  }
  app.get<ProjectParams>('/api/projects/:projectId/decisions', async (req): Promise<Decision[]> => {
    const { project: p, role } = await requireProject(db, req.params.projectId, req.userId)
    return listDecisions(eq(decision.projectId, p.id), { userId: req.userId, admin: isAdmin(role) }, 500)
  })
  app.post('/api/decisions', async (req, reply) => {
    const { projectId, text, messageId, sure } = decisionInput.parse(req.body)
    const { project: p } = await requireProject(db, projectId, req.userId, 'edit')
    if (messageId) {
      const { m, channel: c } = await requireMessage(db, messageId, req.userId)
      if (c.teamId !== p.teamId) throw new HttpError(400, 'That message belongs to another team.')
      if (m.deletedAt) throw new HttpError(409, 'That message was deleted.')
      mustBeSure(c, sure)
    }
    await live.save(async (tx, tell) => {
      const [made] = await tx.insert(decision).values({ projectId: p.id, messageId, text, decidedBy: req.userId }).onConflictDoNothing().returning()
      if (!made) throw new HttpError(409, 'That message is already marked as a decision.')
      await record(tx, { teamId: p.teamId, projectId: p.id, actorId: req.userId, kind: 'decision', title: text.slice(0, 200) })
      tell.projects.add(p.id)
      if (messageId) await tellChat(tx, tell, messageId)
    })
    return reply.code(204).send()
  })
  const tellChat = async (tx: Db, tell: Tell, messageId: string) => {
    const [m] = await tx.select({ channelId: message.channelId }).from(message).where(eq(message.id, messageId))
    if (m) tell.channels.add(m.channelId)
  }
  app.delete<{ Params: { decisionId: string } }>('/api/decisions/:decisionId', async (req, reply) => {
    const [d] = await db.select().from(decision).where(eq(decision.id, parseId(req.params.decisionId)))
    if (!d) throw new HttpError(404, "This decision doesn't exist any more.")
    const { canManage } = await requireProject(db, d.projectId, req.userId)
    if (!canManage && d.decidedBy !== req.userId) throw new HttpError(403, 'Only an admin or the person who marked this can take it back.')
    await live.save(async (tx, tell) => {
      await tx.delete(decision).where(eq(decision.id, d.id))
      tell.projects.add(d.projectId)
      if (d.messageId) await tellChat(tx, tell, d.messageId)
    })
    return reply.code(204).send()
  })

  // ---- While you were away ----
  app.get<TeamParams>('/api/teams/:teamId/away', async (req): Promise<Away> => {
    const { team, role } = await requireMember(db, req.params.teamId, req.userId)
    const [me] = await db.select({ awayFrom: user.awayFrom, timeZone: user.timeZone, caughtUpAt: teamMember.caughtUpAt, joinedAt: teamMember.joinedAt }).from(teamMember)
      .innerJoin(user, eq(user.id, teamMember.userId)).where(and(eq(teamMember.teamId, team.id), eq(teamMember.userId, req.userId)))
    const { awayFrom, caughtUpAt, joinedAt, timeZone } = me!
    const returned = !!awayFrom && awayFrom > joinedAt && (!caughtUpAt || caughtUpAt < awayFrom)
    const start = returned ? awayFrom : caughtUpAt ?? new Date(Date.now() - 86_400_000)
    // Nobody reads a year of news, and nothing from before they joined is news to them.
    const since = new Date(Math.max(start.getTime(), joinedAt.getTime(), Date.now() - 30 * 86_400_000))
    const visible = and(eq(project.teamId, team.id), visibleProject(req.userId, role === 'guest'))
    const today = localTime(timeZone).day, soon = new Date(Date.parse(today) + 86_400_000).toISOString().slice(0, 10)
    const [decisions, done, slipped, mine, notices, busy] = await Promise.all([
      listDecisions(and(visible, gt(decision.createdAt, since), or(isNull(decision.decidedBy), ne(decision.decidedBy, req.userId))), { userId: req.userId, admin: isAdmin(role) }, 30),
      db.select({ t: task, key: project.key, projectName: project.name, by: sql<string | null>`(select u.name from ${activity} a join ${user} u on u.id = a.actor_id where a.task_id = ${task.id} and a.kind = 'moved' order by a.id desc limit 1)` })
        .from(task).innerJoin(project, eq(project.id, task.projectId)).where(and(visible, gt(task.completedAt, since))).orderBy(desc(task.completedAt)).limit(30),
      listTasks(db, and(visible, task.promised, lt(task.dueOn, today), ne(boardColumn.kind, 'done'), or(isNull(task.assigneeId), ne(task.assigneeId, req.userId))), [asc(task.dueOn)], 20),
      listTasks(db, and(visible, eq(task.assigneeId, req.userId), ne(boardColumn.kind, 'done'), sql`${task.dueOn} <= ${soon}`), [asc(task.dueOn)], 20),
      listNotices(db, and(eq(notification.userId, req.userId), eq(notification.teamId, team.id), isNull(notification.readAt), inArray(notification.kind, ['mention', 'reply', 'comment', 'request', 'form', 'unsent', 'checkin'])), 20),
      db.select({
        channelId: channel.id, name: channel.name,
        messages: sql<number>`(select count(*)::int from ${message} where ${message.channelId} = ${channel.id} and ${message.seq} > ${channelMember.lastReadSeq} and ${message.parentId} is null and ${message.deletedAt} is null and ${message.authorId} is distinct from ${req.userId})`,
      }).from(channelMember).innerJoin(channel, eq(channel.id, channelMember.channelId))
        .where(and(eq(channelMember.userId, req.userId), eq(channel.teamId, team.id), ne(channel.kind, 'dm'), ne(channelMember.alerts, 'none'))),
    ])
    return {
      since: since.toISOString(), returned, decisions, slipped, mine, notices,
      done: done.map(({ t, key, projectName, by }) => ({ id: t.id, key: `${key}-${t.number}`, title: t.title, done: true, projectName, by, at: t.completedAt!.toISOString() })),
      busy: busy.filter((b) => b.messages > 0).sort((a, b) => b.messages - a.messages).slice(0, 5),
    }
  })
  app.post<TeamParams>('/api/teams/:teamId/away', async (req, reply) => {
    const { team } = await requireMember(db, req.params.teamId, req.userId)
    await live.save(async (tx, tell) => {
      await tx.update(teamMember).set({ caughtUpAt: new Date() }).where(and(eq(teamMember.teamId, team.id), eq(teamMember.userId, req.userId)))
      tell.notices.add(req.userId)
    })
    return reply.code(204).send()
  })

  // ---- Shared pages ----
  const pages = (where: SQL | undefined) => db.select({ p: page, by: user.name, groupName: channel.name, projectName: project.name }).from(page)
    .leftJoin(user, eq(user.id, page.editedBy)).leftJoin(channel, eq(channel.id, page.channelId)).leftJoin(project, eq(project.id, page.projectId)).where(where).orderBy(desc(page.editedAt)).limit(300)
  const toInfo = ({ p, by, groupName, projectName }: Awaited<ReturnType<typeof pages>>[number]): PageInfo => ({
    id: p.id, title: p.title, editedAt: p.editedAt.toISOString(), editedBy: by,
    place: p.channelId ? { kind: 'group', id: p.channelId, name: groupName! } : { kind: 'project', id: p.projectId!, name: projectName! },
  })
  app.get<TeamParams>('/api/teams/:teamId/pages', async (req): Promise<PageInfo[]> => {
    const { team, role } = await requireMember(db, req.params.teamId, req.userId)
    const mine = db.select({ id: channelMember.channelId }).from(channelMember).where(eq(channelMember.userId, req.userId))
    const seen = db.select({ id: project.id }).from(project).where(and(eq(project.teamId, team.id), visibleProject(req.userId, role === 'guest')))
    return (await pages(and(eq(page.teamId, team.id), or(inArray(page.channelId, mine), inArray(page.projectId, seen))))).map(toInfo)
  })

  /** A page follows the rules of the group or project it belongs to. Guests can read. */
  async function requirePlace(place: { channelId: string | null; projectId: string | null }, userId: string) {
    if (place.projectId) {
      const { project: p, canEdit, canManage } = await requireProject(db, place.projectId, userId)
      return { teamId: p.teamId, canEdit, canManage }
    }
    const { channel: c, role, canManage } = await requireChannel(db, place.channelId!, userId)
    return { teamId: c.teamId, canEdit: role !== 'guest', canManage }
  }
  async function requirePage(id: string, userId: string, edit = false) {
    const [p] = await db.select().from(page).where(eq(page.id, parseId(id)))
    if (!p) throw new HttpError(404, "This page doesn't exist, or you can't see it.")
    const access = await requirePlace(p, userId)
    if (edit && !access.canEdit) throw new HttpError(403, "Guests can read this page, but can't change it.")
    return { p, ...access }
  }
  const tellPlace = (tell: Tell, p: { channelId: string | null; projectId: string | null }) => void (p.channelId ? tell.channels.add(p.channelId) : tell.projects.add(p.projectId!))

  app.post<TeamParams>('/api/teams/:teamId/pages', async (req, reply) => {
    const { team } = await requireMember(db, req.params.teamId, req.userId)
    const input = pageInput.parse(req.body)
    const { teamId, canEdit } = await requirePlace(input, req.userId)
    if (teamId !== team.id) throw new HttpError(400, 'Pick a group or a project from this team.')
    if (!canEdit) throw new HttpError(403, "Guests can't make pages.")
    const id = await live.save(async (tx, tell) => {
      const [made] = await tx.insert(page).values({ ...input, teamId, editedBy: req.userId, createdBy: req.userId }).returning()
      await tx.insert(pageVersion).values({ pageId: made!.id, version: 1, title: input.title, body: '', editedBy: req.userId })
      // A private group's page isn't announced to the whole team.
      if (input.projectId) await record(tx, { teamId, projectId: input.projectId, actorId: req.userId, kind: 'page', title: input.title })
      tellPlace(tell, input)
      return made!.id
    })
    reply.code(201)
    return { id }
  })
  app.get<PageParams>('/api/pages/:pageId', async (req): Promise<PageDetail> => {
    const { p, canEdit, canManage } = await requirePage(req.params.pageId, req.userId)
    const { role } = await requireMember(db, p.teamId, req.userId)
    const [[info], tasks] = await Promise.all([pages(eq(page.id, p.id)), cards(p.teamId, p.body, req.userId, role === 'guest')])
    return { ...toInfo(info!), body: p.body, version: p.version, canEdit, canRemove: canManage || p.createdBy === req.userId, tasks }
  })
  /** Task keys written in a page turn into live cards, but only for tasks the reader may see. */
  async function cards(teamId: string, body: string, userId: string, guest: boolean): Promise<TaskCard[]> {
    const keys = [...new Set(body.match(TASK_KEY))].slice(0, 100)
    if (!keys.length) return []
    const key = sql<string>`${project.key} || '-' || ${task.number}`
    const rows = await db.select({ id: task.id, key, title: task.title, column: boardColumn.name, kind: boardColumn.kind, assignee: user.name }).from(task)
      .innerJoin(project, eq(project.id, task.projectId)).innerJoin(boardColumn, eq(boardColumn.id, task.columnId)).leftJoin(user, eq(user.id, task.assigneeId))
      .where(and(eq(project.teamId, teamId), inArray(key, keys), visibleProject(userId, guest)))
    return rows.map(({ kind, ...t }) => ({ ...t, done: kind === 'done' }))
  }
  app.put<PageParams>('/api/pages/:pageId', async (req): Promise<SavedPage> => {
    const { p: seen } = await requirePage(req.params.pageId, req.userId, true)
    const input = savePageInput.parse(req.body)
    return live.save(async (tx, tell) => {
      const [now] = await tx.select().from(page).where(eq(page.id, seen.id)).for('update')
      if (!now) throw new HttpError(404, 'This page was deleted while you were writing.')
      if (input.version > now.version) throw new HttpError(400, 'Open the page again, then save.')
      let { title, body } = input, doubled = false
      const joined = input.version < now.version && now.body !== body
      if (input.version < now.version) {
        const [base] = await tx.select().from(pageVersion).where(and(eq(pageVersion.pageId, now.id), eq(pageVersion.version, input.version)))
        if (!base) throw new HttpError(409, 'This page changed too much since you opened it. Copy your text, open it again and paste it in.')
        ;({ body, doubled } = joinEdits(body, base.body, now.body))
        if (body.length > 20_000) throw new HttpError(409, 'Together with the other changes, this page is too long. Shorten it and save again.')
        if (title === base.title) title = now.title
      }
      if (title === now.title && body === now.body) return { version: now.version, joined, doubled }
      const version = now.version + 1
      await tx.update(page).set({ title, body, version, editedBy: req.userId, editedAt: new Date() }).where(eq(page.id, now.id))
      await tx.insert(pageVersion).values({ pageId: now.id, version, title, body, editedBy: req.userId })
      await tx.delete(pageVersion).where(and(eq(pageVersion.pageId, now.id), lt(pageVersion.version, version - KEPT_VERSIONS + 1)))
      tellPlace(tell, now)
      return { version, joined, doubled }
    })
  })
  app.get<PageParams>('/api/pages/:pageId/versions', async (req): Promise<PageVersion[]> => {
    const { p } = await requirePage(req.params.pageId, req.userId)
    const rows = await db.select({ v: pageVersion, by: user.name }).from(pageVersion).leftJoin(user, eq(user.id, pageVersion.editedBy)).where(eq(pageVersion.pageId, p.id)).orderBy(desc(pageVersion.version)).limit(KEPT_VERSIONS)
    return rows.map(({ v, by }) => ({ version: v.version, title: v.title, body: v.body, at: v.at.toISOString(), by }))
  })
  app.delete<PageParams>('/api/pages/:pageId', async (req, reply) => {
    const { p, canManage } = await requirePage(req.params.pageId, req.userId)
    if (!canManage && p.createdBy !== req.userId) throw new HttpError(403, 'Only an admin or the person who made this page can delete it.')
    await live.save(async (tx, tell) => {
      await tx.delete(page).where(eq(page.id, p.id))
      tellPlace(tell, p)
    })
    return reply.code(204).send()
  })
}
