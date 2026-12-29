import { BADGES, changeRoleInput, createTeamInput, updateTeamInput, type BadgeId, type TeamDetail, type TeamSummary } from '@collabtask/shared'
import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { statusOf } from './alerts.ts'
import { canInvite, HttpError, isAdmin, requireAdmin, requireMember } from './access.ts'
import type { Calls } from './calls.ts'
import type { Database } from './db.ts'
import type { Live } from './live.ts'
import { channel, channelMember, decision, invite, joinRequest, project, projectGuest, task, team, teamMember, user } from './schema.ts'
import { addToChannel, addToDefaultGroups, createDefaultGroup } from './chat.ts'
import { record } from './history.ts'

/** When version 3 goes out. Accounts made earlier get the early badge. */
const V3 = new Date('2027-02-01')

type TeamParams = { Params: { teamId: string } }
type PersonParams = { Params: { teamId: string; userId: string } }

export function teamRoutes(app: FastifyInstance, db: Database, live: Live, calls: Calls) {
  app.get('/api/teams', async (req): Promise<TeamSummary[]> =>
    db
      .select({ id: team.id, name: team.name, color: team.color, role: teamMember.role })
      .from(teamMember)
      .innerJoin(team, eq(team.id, teamMember.teamId))
      .where(eq(teamMember.userId, req.userId))
      .orderBy(asc(teamMember.joinedAt)))

  app.post('/api/teams', async (req, reply): Promise<TeamSummary> => {
    const input = createTeamInput.parse(req.body)
    const created = await db.transaction(async (tx) => {
      const [row] = await tx.insert(team).values(input).returning()
      await tx.insert(teamMember).values({ teamId: row!.id, userId: req.userId, role: 'owner' })
      await createDefaultGroup(tx, row!.id, req.userId)
      await record(tx, { teamId: row!.id, actorId: req.userId, kind: 'joined' })
      return row!
    })
    live.joined(created.id, req.userId)
    reply.code(201)
    return { id: created.id, name: created.name, color: created.color, role: 'owner' }
  })

  app.get<TeamParams>('/api/teams/:teamId', async (req): Promise<TeamDetail> => {
    const { team: t, role } = await requireMember(db, req.params.teamId, req.userId)
    const admin = isAdmin(role)
    const members = await db
      .select({ u: user, role: teamMember.role, joinedAt: teamMember.joinedAt })
      .from(teamMember)
      .innerJoin(user, eq(user.id, teamMember.userId))
      .where(eq(teamMember.teamId, t.id))
      .orderBy(asc(teamMember.joinedAt), asc(user.id))
    const requests = admin
      ? await db
          .select({ userId: user.id, name: user.name, email: user.email, role: joinRequest.role, createdAt: joinRequest.createdAt, channelName: channel.name })
          .from(joinRequest)
          .innerJoin(user, eq(user.id, joinRequest.userId))
          .leftJoin(channel, eq(channel.id, joinRequest.channelId))
          .where(eq(joinRequest.teamId, t.id))
          .orderBy(asc(joinRequest.createdAt))
      : []
    return {
      id: t.id,
      name: t.name,
      color: t.color,
      role,
      membersCanInvite: t.membersCanInvite,
      canInvite: canInvite(role, t.membersCanInvite),
      members: members.map(({ u, role, joinedAt }) => ({
        userId: u.id, name: u.name, role, joinedAt: joinedAt.toISOString(), lastSeenAt: u.lastSeenAt?.toISOString() ?? null, online: live.isOnline(u.id),
        organization: u.organization ?? '', status: statusOf(u), avatar: u.avatar, banner: u.banner, jobTitle: u.jobTitle, about: u.about, ...(admin && { email: u.email }),
      })),
      requests: requests.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
    }
  })

  app.get<PersonParams>('/api/teams/:teamId/people/:userId/badges', async (req): Promise<{ id: BadgeId; name: string }[]> => {
    const { team: t } = await requireMember(db, req.params.teamId, req.userId)
    const who = req.params.userId
    const [them] = await db.select({ since: user.createdAt }).from(teamMember).innerJoin(user, eq(user.id, teamMember.userId)).where(and(eq(teamMember.teamId, t.id), eq(teamMember.userId, who)))
    if (!them) throw new HttpError(404, "That person isn't in this team.")
    // Only counts from this team, so a badge never hints at what someone does elsewhere.
    const { rows: [n] } = await db.execute<Record<'lifted' | 'kept' | 'brought' | 'decided' | 'helped', number>>(sql`select
      (select count(*)::int from ${project} p where p.team_id = ${t.id} and p.created_by = ${who}
        and exists (select 1 from ${task} k where k.project_id = p.id and k.type <> 'epic')
        and not exists (select 1 from ${task} k where k.project_id = p.id and k.type <> 'epic' and k.completed_at is null)) as lifted,
      (select count(*)::int from ${task} k join ${project} p on p.id = k.project_id where p.team_id = ${t.id} and k.assignee_id = ${who} and k.promised and k.completed_at::date <= coalesce(k.due_on, k.completed_at::date)) as kept,
      (select coalesce(sum(i.uses), 0)::int from ${invite} i where i.team_id = ${t.id} and i.created_by = ${who}) as brought,
      (select count(*)::int from ${decision} d join ${project} p on p.id = d.project_id where p.team_id = ${t.id} and d.decided_by = ${who}) as decided,
      (select count(*)::int from ${task} k join ${project} p on p.id = k.project_id where p.team_id = ${t.id} and k.assignee_id = ${who} and k.completed_at is not null and p.created_by is distinct from ${who}) as helped`)
    const earned: Record<BadgeId, boolean> = { 'first-lift': n!.lifted > 0, promise: n!.kept >= 10, host: n!.brought >= 5, compass: n!.decided >= 10, helper: n!.helped >= 20, early: them.since < V3 }
    return (Object.keys(BADGES) as BadgeId[]).filter((id) => earned[id]).map((id) => ({ id, name: BADGES[id] }))
  })

  app.patch<TeamParams>('/api/teams/:teamId', async (req, reply) => {
    const { team: t } = await requireAdmin(db, req.params.teamId, req.userId)
    await db.update(team).set(updateTeamInput.parse(req.body)).where(eq(team.id, t.id))
    live.teamChanged(t.id)
    return reply.code(204).send()
  })

  app.delete<TeamParams>('/api/teams/:teamId', async (req, reply) => {
    const { team: t, role } = await requireMember(db, req.params.teamId, req.userId)
    if (role !== 'owner') throw new HttpError(403, 'Only the owner can delete the team.')
    await db.delete(team).where(eq(team.id, t.id))
    live.teamDeleted(t.id)
    await calls.recheck()
    return reply.code(204).send()
  })

  app.patch<PersonParams>('/api/teams/:teamId/members/:userId', async (req, reply) => {
    const { team: t } = await requireAdmin(db, req.params.teamId, req.userId)
    const { role } = changeRoleInput.parse(req.body)
    const changed = await db.transaction(async (tx) => {
      const rows = await tx.update(teamMember).set({ role }).where(notOwner(t.id, req.params.userId)).returning()
      if (rows.length && role !== 'guest') await addToDefaultGroups(tx, t.id, req.params.userId)
      return rows
    })
    if (!changed.length) throw new HttpError(404, "That person isn't in the team, or is its owner.")
    live.joined(t.id, req.params.userId)
    return reply.code(204).send()
  })

  // Remove someone, or leave the team yourself.
  app.delete<PersonParams>('/api/teams/:teamId/members/:userId', async (req, reply) => {
    const leaving = req.params.userId === req.userId
    const { team: t } = await (leaving ? requireMember : requireAdmin)(db, req.params.teamId, req.userId)
    const removed = await db.transaction(async (tx) => {
      const gone = await tx.delete(teamMember).where(notOwner(t.id, req.params.userId)).returning()
      if (!gone.length) return gone
      const who = req.params.userId
      const projects = () => tx.select({ id: project.id }).from(project).where(eq(project.teamId, t.id))
      // Direct messages stay for the other person. The access check already keeps this one out.
      const groups = tx.select({ id: channel.id }).from(channel).where(and(eq(channel.teamId, t.id), ne(channel.kind, 'dm')))
      await tx.delete(channelMember).where(and(eq(channelMember.userId, who), inArray(channelMember.channelId, groups)))
      await tx.delete(projectGuest).where(and(eq(projectGuest.userId, who), inArray(projectGuest.projectId, projects())))
      await tx.update(task).set({ assigneeId: null }).where(and(eq(task.assigneeId, who), inArray(task.projectId, projects())))
      const [person] = await tx.select({ name: user.name }).from(user).where(eq(user.id, who))
      await record(tx, { teamId: t.id, actorId: req.userId, kind: 'left', title: person?.name ?? null })
      return gone
    })
    if (!removed.length) {
      throw leaving
        ? new HttpError(409, "The owner can't leave. Delete the team instead.")
        : new HttpError(404, "That person isn't in the team, or is its owner.")
    }
    live.left(t.id, req.params.userId)
    await calls.recheck()
    return reply.code(204).send()
  })

  app.post<PersonParams>('/api/teams/:teamId/requests/:userId/approve', async (req, reply) => {
    const { team: t } = await requireAdmin(db, req.params.teamId, req.userId)
    await db.transaction(async (tx) => {
      const [request] = await tx.delete(joinRequest).where(pending(t.id, req.params.userId)).returning()
      if (!request) throw new HttpError(404, 'This request was already answered.')
      await tx.insert(teamMember).values({ teamId: t.id, userId: request.userId, role: request.role }).onConflictDoNothing().returning().then(async (added) => {
        if (!added.length) return
        if (request.role !== 'guest') await addToDefaultGroups(tx, t.id, request.userId)
        await record(tx, { teamId: t.id, actorId: request.userId, kind: 'joined' })
      })
      if (request.channelId) await addToChannel(tx, request.channelId, [request.userId])
    })
    live.joined(t.id, req.params.userId)
    return reply.code(204).send()
  })

  app.delete<PersonParams>('/api/teams/:teamId/requests/:userId', async (req, reply) => {
    const { team: t } = await requireAdmin(db, req.params.teamId, req.userId)
    await db.delete(joinRequest).where(pending(t.id, req.params.userId))
    live.teamChanged(t.id)
    return reply.code(204).send()
  })
}

const notOwner = (teamId: string, userId: string) =>
  and(eq(teamMember.teamId, teamId), eq(teamMember.userId, userId), ne(teamMember.role, 'owner'))
const pending = (teamId: string, userId: string) => and(eq(joinRequest.teamId, teamId), eq(joinRequest.userId, userId))
