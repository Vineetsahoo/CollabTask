import { changeRoleInput, createTeamInput, updateTeamInput, type TeamDetail, type TeamSummary } from '@collabtask/shared'
import { and, asc, eq, ne } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { canInvite, HttpError, isAdmin, requireAdmin, requireMember } from './access.ts'
import type { Database } from './db.ts'
import type { Live } from './live.ts'
import { joinRequest, team, teamMember, user } from './schema.ts'

type TeamParams = { Params: { teamId: string } }
type PersonParams = { Params: { teamId: string; userId: string } }

export function teamRoutes(app: FastifyInstance, db: Database, live: Live) {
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
      .select({ userId: user.id, name: user.name, email: user.email, role: teamMember.role, joinedAt: teamMember.joinedAt })
      .from(teamMember)
      .innerJoin(user, eq(user.id, teamMember.userId))
      .where(eq(teamMember.teamId, t.id))
      .orderBy(asc(teamMember.joinedAt), asc(user.id))
    const requests = admin
      ? await db
          .select({ userId: user.id, name: user.name, email: user.email, role: joinRequest.role, createdAt: joinRequest.createdAt })
          .from(joinRequest)
          .innerJoin(user, eq(user.id, joinRequest.userId))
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
      members: members.map(({ email, joinedAt, ...m }) => ({ ...m, joinedAt: joinedAt.toISOString(), ...(admin && { email }) })),
      requests: requests.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
    }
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
    return reply.code(204).send()
  })

  app.patch<PersonParams>('/api/teams/:teamId/members/:userId', async (req, reply) => {
    const { team: t } = await requireAdmin(db, req.params.teamId, req.userId)
    const { role } = changeRoleInput.parse(req.body)
    const changed = await db.update(teamMember).set({ role }).where(notOwner(t.id, req.params.userId)).returning()
    if (!changed.length) throw new HttpError(404, "That person isn't in the team, or is its owner.")
    live.teamChanged(t.id)
    return reply.code(204).send()
  })

  // Remove someone, or leave the team yourself.
  app.delete<PersonParams>('/api/teams/:teamId/members/:userId', async (req, reply) => {
    const leaving = req.params.userId === req.userId
    const { team: t } = await (leaving ? requireMember : requireAdmin)(db, req.params.teamId, req.userId)
    const removed = await db.delete(teamMember).where(notOwner(t.id, req.params.userId)).returning()
    if (!removed.length) {
      throw leaving
        ? new HttpError(409, "The owner can't leave. Delete the team instead.")
        : new HttpError(404, "That person isn't in the team, or is its owner.")
    }
    live.left(t.id, req.params.userId)
    return reply.code(204).send()
  })

  app.post<PersonParams>('/api/teams/:teamId/requests/:userId/approve', async (req, reply) => {
    const { team: t } = await requireAdmin(db, req.params.teamId, req.userId)
    await db.transaction(async (tx) => {
      const [request] = await tx.delete(joinRequest).where(pending(t.id, req.params.userId)).returning()
      if (!request) throw new HttpError(404, 'This request was already answered.')
      await tx.insert(teamMember).values({ teamId: t.id, userId: request.userId, role: request.role }).onConflictDoNothing()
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
