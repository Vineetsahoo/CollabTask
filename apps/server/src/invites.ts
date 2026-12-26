import { randomBytes, randomInt } from 'node:crypto'
import { createInviteInput, normaliseCode, type AcceptResult, type Invite, type InvitePreview, type InviteStatus } from '@collabtask/shared'
import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import QRCode from 'qrcode'
import { z } from 'zod'
import { canInvite, HttpError, isAdmin, parseId, requireChannel, requireMember } from './access.ts'
import type { Database } from './db.ts'
import type { Live } from './live.ts'
import { channel, channelMember, invite, joinRequest, team, teamMember, user } from './schema.ts'
import { addToChannel, addToDefaultGroups } from './chat.ts'
import { notify, record } from './history.ts'

// No 0/O or 1/I/L, because people read these aloud.
const CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
const newCode = () => Array.from({ length: 8 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join('')

type TeamParams = { Params: { teamId: string } }
type InviteParams = { Params: { teamId: string; inviteId: string } }
type KeyParams = { Params: { key: string } }
type InviteRow = typeof invite.$inferSelect

/** An invite only works while the person who made it may still invite people. */
function statusOf(row: InviteRow, creatorCanInvite: boolean): InviteStatus {
  if (row.cancelledAt || !creatorCanInvite) return 'cancelled'
  if (row.expiresAt <= new Date()) return 'expired'
  if (row.maxUses !== null && row.uses >= row.maxUses) return 'full'
  return 'active'
}

const REFUSALS: Record<Exclude<InviteStatus, 'active'>, string> = {
  cancelled: 'This invite was cancelled.',
  expired: 'This invite has expired.',
  full: 'This invite has been used as many times as it allows.',
}

export function inviteRoutes(app: FastifyInstance, db: Database, live: Live, publicUrl: string) {
  const inviteUrl = (row: InviteRow) => `${publicUrl}/join/${row.token}`

  const withPeople = (tx: Pick<Database, 'select'>) =>
    tx
      .select({ invite, team, inviterName: user.name, creatorRole: teamMember.role, channelName: channel.name, creatorInChannel: channelMember.userId })
      .from(invite)
      .innerJoin(team, eq(team.id, invite.teamId))
      .innerJoin(user, eq(user.id, invite.createdBy))
      .leftJoin(teamMember, and(eq(teamMember.teamId, invite.teamId), eq(teamMember.userId, invite.createdBy)))
      .leftJoin(channel, eq(channel.id, invite.channelId))
      .leftJoin(channelMember, and(eq(channelMember.channelId, invite.channelId), eq(channelMember.userId, invite.createdBy)))
  type Found = Awaited<ReturnType<typeof withPeople>>[number]
  const status = (row: Found) => statusOf(
    row.invite,
    !!row.creatorRole && canInvite(row.creatorRole, row.team.membersCanInvite) && (!row.invite.channelId || !!row.creatorInChannel),
  )
  const toInvite = (row: Found): Invite => ({
    id: row.invite.id,
    url: inviteUrl(row.invite),
    code: row.invite.code,
    role: row.invite.role,
    needsApproval: row.invite.needsApproval,
    maxUses: row.invite.maxUses,
    uses: row.invite.uses,
    createdBy: row.inviterName,
    expiresAt: row.invite.expiresAt.toISOString(),
    status: status(row),
  })

  async function requireInviter(teamId: string, userId: string) {
    const row = await requireMember(db, teamId, userId)
    if (!canInvite(row.role, row.team.membersCanInvite)) throw new HttpError(403, 'Ask an owner or admin to invite people.')
    return row
  }
  /**
   * Admins manage every invite, and other people only their own. A group's invites also need you to be
   * in the group, or an admin could let themselves into a private one.
   */
  const visibleTo = (teamId: string, userId: string, admin: boolean) =>
    and(
      eq(invite.teamId, teamId),
      admin ? undefined : eq(invite.createdBy, userId),
      or(isNull(invite.channelId), sql`exists (select 1 from ${channelMember} where ${channelMember.channelId} = ${invite.channelId} and ${channelMember.userId} = ${userId})`),
    )

  app.get<TeamParams>('/api/teams/:teamId/invites', async (req): Promise<Invite[]> => {
    const { team: t, role } = await requireInviter(req.params.teamId, req.userId)
    const { channelId } = z.object({ channelId: z.uuid().optional() }).parse(req.query)
    const rows = await withPeople(db).where(and(visibleTo(t.id, req.userId, isAdmin(role)), channelId ? eq(invite.channelId, channelId) : isNull(invite.channelId))).orderBy(desc(invite.createdAt)).limit(50)
    return rows.map(toInvite)
  })

  app.post<TeamParams>('/api/teams/:teamId/invites', async (req, reply): Promise<Invite> => {
    const { team: t } = await requireInviter(req.params.teamId, req.userId)
    const { expiresInDays, ...input } = createInviteInput.parse(req.body)
    if (input.channelId) {
      const { channel: c } = await requireChannel(db, input.channelId, req.userId)
      if (c.teamId !== t.id || c.kind === 'dm') throw new HttpError(400, "That group can't be shared.")
    }
    const [created] = await db
      .insert(invite)
      .values({
        ...input,
        teamId: t.id,
        createdBy: req.userId,
        token: randomBytes(24).toString('base64url'),
        code: newCode(),
        expiresAt: new Date(Date.now() + expiresInDays * 86_400_000),
      })
      .returning()
    const [row] = await withPeople(db).where(eq(invite.id, created!.id))
    live.teamChanged(t.id)
    reply.code(201)
    return toInvite(row!)
  })

  app.delete<InviteParams>('/api/teams/:teamId/invites/:inviteId', async (req, reply) => {
    const { team: t, role } = await requireMember(db, req.params.teamId, req.userId)
    const cancelled = await db
      .update(invite)
      .set({ cancelledAt: new Date() })
      .where(and(eq(invite.id, parseId(req.params.inviteId)), visibleTo(t.id, req.userId, isAdmin(role))))
      .returning({ id: invite.id })
    if (!cancelled.length) throw new HttpError(404, "This invite doesn't exist.")
    live.teamChanged(t.id)
    return reply.code(204).send()
  })

  app.get<InviteParams>('/api/teams/:teamId/invites/:inviteId/qr.png', async (req, reply) => {
    const { team: t, role } = await requireInviter(req.params.teamId, req.userId)
    const [row] = await db
      .select()
      .from(invite)
      .where(and(eq(invite.id, parseId(req.params.inviteId)), visibleTo(t.id, req.userId, isAdmin(role))))
    if (!row) throw new HttpError(404, "This invite doesn't exist.")
    const png = await QRCode.toBuffer(inviteUrl(row), { width: 1024, margin: 4, color: { dark: '#0a1230', light: '#FFFFFF' } })
    return reply.type('image/png').header('cache-control', 'private, no-store').send(png)
  })

  // A link and a short code open the same invite.
  const byKey = (key: string) => or(eq(invite.token, key), eq(invite.code, normaliseCode(key)))
  const unknownInvite = () => new HttpError(404, "We can't find this invite. Check the link or code.")
  // Short codes can be guessed in theory, so allow only a few tries a minute.
  const guard = { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }

  app.get<KeyParams>('/api/invites/:key', { config: { ...guard.config, public: true } }, async (req): Promise<InvitePreview> => {
    const [row] = await withPeople(db).where(byKey(req.params.key))
    if (!row) throw unknownInvite()
    return {
      teamName: row.team.name,
      teamColor: row.team.color,
      channelName: row.channelName,
      inviterName: row.inviterName,
      needsApproval: row.invite.needsApproval,
      status: status(row),
    }
  })

  app.post<KeyParams>('/api/invites/:key/accept', guard, async (req): Promise<AcceptResult> => {
    const accepted = await live.save(async (tx, tell): Promise<AcceptResult> => {
      // Locked, so two people can't both take the last place.
      const [row] = await withPeople(tx).where(byKey(req.params.key)).for('update', { of: invite })
      if (!row) throw unknownInvite()
      const teamId = row.team.id
      const { channelId } = row.invite
      const person = { teamId, userId: req.userId, role: row.invite.role }

      const [member] = await tx.select({ role: teamMember.role }).from(teamMember).where(and(eq(teamMember.teamId, teamId), eq(teamMember.userId, req.userId)))
      const [inGroup] = channelId ? await tx.select().from(channelMember).where(and(eq(channelMember.channelId, channelId), eq(channelMember.userId, req.userId))) : []
      if (member && (!channelId || inGroup)) return { result: 'already-member', teamId, channelId }

      const state = status(row)
      if (state !== 'active') throw new HttpError(410, `${REFUSALS[state]} Ask ${row.inviterName} for a new one.`)

      if (row.invite.needsApproval) {
        const [asked] = await tx.select().from(joinRequest).where(and(eq(joinRequest.teamId, teamId), eq(joinRequest.userId, req.userId)))
        await tx.insert(joinRequest).values({ ...person, channelId }).onConflictDoUpdate({ target: [joinRequest.teamId, joinRequest.userId], set: { channelId } })
        const admins = await tx.select({ id: teamMember.userId }).from(teamMember).where(and(eq(teamMember.teamId, teamId), inArray(teamMember.role, ['owner', 'admin'])))
        if (!asked) await notify(tx, tell, admins.map((a) => a.id), { teamId, kind: 'request', actorId: req.userId, text: row.channelName ?? row.team.name })
        return { result: 'waiting', teamId, channelId }
      }
      const added = await tx.insert(teamMember).values(person).onConflictDoNothing().returning()
      if (added.length) {
        if (person.role !== 'guest') await addToDefaultGroups(tx, teamId, req.userId)
        await record(tx, { teamId, actorId: req.userId, kind: 'joined', to: row.channelName })
      }
      if (channelId) {
        await addToChannel(tx, channelId, [req.userId])
        tell.channels.add(channelId)
      }
      await tx.delete(joinRequest).where(and(eq(joinRequest.teamId, teamId), eq(joinRequest.userId, req.userId)))
      await tx.update(invite).set({ uses: sql`${invite.uses} + 1` }).where(eq(invite.id, row.invite.id))
      return { result: 'joined', teamId, channelId }
    })
    if (accepted.result === 'joined') live.joined(accepted.teamId, req.userId)
    if (accepted.result === 'waiting') live.teamChanged(accepted.teamId)
    return accepted
  })
}
