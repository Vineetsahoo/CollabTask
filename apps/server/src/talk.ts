import { randomUUID } from 'node:crypto'
import {
  answerInput, changeLaterInput, checkinInput, eventInput, forwardInput, myChannelInput, pollInput, saveInput, sendLaterInput, voteInput,
  type Checkin, type Later, type Round, type Saved,
} from '@collabtask/shared'
import { and, asc, count, desc, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { HttpError, parseId, requireChannel, requireMember, type Db } from './access.ts'
import { loadMessages, postMessage, requireMessage } from './chat.ts'
import type { Database } from './db.ts'
import { attachFiles, fileInfo } from './files.ts'
import type { Live, Tell } from './live.ts'
import { channel, channelMember, checkin, event, eventAnswer, file, later, message, poll, pollOption, pollVote, saved, teamMember, user } from './schema.ts'
import { nextOn } from './time.ts'

type TeamParams = { Params: { teamId: string } }
type ChannelParams = { Params: { channelId: string } }
type MessageParams = { Params: { messageId: string } }
const posting = { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }

/** Words from a private group or a direct message only go somewhere else when the person says so knowingly. */
export function mustBeSure(from: { kind: string }, sure: boolean) {
  if (from.kind !== 'public' && !sure) throw new HttpError(409, 'This was said in private. Check that you want more people to see it.')
}
/** A time that has just passed is fine: it goes out straight away. */
function soon(iso: string) {
  const at = new Date(iso)
  if (at.getTime() < Date.now() - 60_000) throw new HttpError(400, 'That time has already passed.')
  if (at.getTime() > Date.now() + 366 * 86_400_000) throw new HttpError(400, 'Pick a time within a year.')
  return at
}

export function talkRoutes(app: FastifyInstance, db: Database, live: Live) {
  // ---- My own settings for a group ----
  app.patch<ChannelParams>('/api/channels/:channelId/mine', async (req, reply) => {
    const { channel: c } = await requireChannel(db, req.params.channelId, req.userId)
    const input = myChannelInput.parse(req.body)
    await live.save(async (tx, tell) => {
      await tx.update(channelMember).set(input).where(and(eq(channelMember.channelId, c.id), eq(channelMember.userId, req.userId)))
      tell.people.add(req.userId)
    })
    return reply.code(204).send()
  })

  // ---- Send later ----
  app.get<TeamParams>('/api/teams/:teamId/later', async (req): Promise<Later[]> => {
    const { team } = await requireMember(db, req.params.teamId, req.userId)
    const rows = (await db.select({ l: later }).from(later).innerJoin(channel, eq(channel.id, later.channelId))
      .where(and(eq(later.userId, req.userId), eq(channel.teamId, team.id))).orderBy(asc(later.sendAt))).map((r) => r.l)
    const mentioned = [...new Set(rows.flatMap((r) => r.mentions))]
    const [files, names] = await Promise.all([
      rows.length ? db.select({ ...fileInfo, laterId: file.laterId }).from(file).where(inArray(file.laterId, rows.map((r) => r.id))) : [],
      mentioned.length ? db.select({ userId: user.id, name: user.name }).from(user).where(inArray(user.id, mentioned)) : [],
    ])
    return rows.map((r) => ({
      id: r.id, channelId: r.channelId, body: r.body, sendAt: r.sendAt.toISOString(), problem: r.problem,
      mentions: names.filter((n) => r.mentions.includes(n.userId)), files: files.filter((f) => f.laterId === r.id).map(({ laterId: _, ...f }) => f),
    }))
  })
  app.post<ChannelParams>('/api/channels/:channelId/later', posting, async (req, reply) => {
    const { channel: c } = await requireChannel(db, req.params.channelId, req.userId)
    const { fileIds, sendAt, ...input } = sendLaterInput.parse(req.body)
    const at = soon(sendAt)
    const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(later).where(eq(later.userId, req.userId))
    if (n >= 100) throw new HttpError(409, 'You already have 100 messages waiting. Send or cancel some first.')
    await live.save(async (tx, tell) => {
      const [made] = await tx.insert(later).values({ ...input, channelId: c.id, userId: req.userId, sendAt: at }).returning()
      await attachFiles(tx, fileIds, req.userId, { laterId: made!.id })
      tell.due.push(at)
      tell.notices.add(req.userId)
    })
    return reply.code(204).send()
  })
  type LaterParams = { Params: { laterId: string } }
  const waiting = (id: string, userId: string) => and(eq(later.id, parseId(id)), eq(later.userId, userId))
  const alreadySent = () => new HttpError(404, 'This message was already sent, or cancelled.')
  app.patch<LaterParams>('/api/later/:laterId', async (req, reply) => {
    const { sendAt, body } = changeLaterInput.parse(req.body)
    await live.save(async (tx, tell) => {
      const [done] = await tx.update(later).set({ ...(body !== undefined && { body }), ...(sendAt && { sendAt: soon(sendAt) }), problem: null }).where(waiting(req.params.laterId, req.userId)).returning()
      if (!done) throw alreadySent()
      tell.due.push(done.sendAt)
      tell.notices.add(req.userId)
    })
    return reply.code(204).send()
  })
  app.delete<LaterParams>('/api/later/:laterId', async (req, reply) => {
    await live.save(async (tx, tell) => {
      const [gone] = await tx.delete(later).where(waiting(req.params.laterId, req.userId)).returning()
      if (!gone) throw alreadySent()
      tell.notices.add(req.userId)
    })
    return reply.code(204).send()
  })

  // ---- Saved for me ----
  app.get<TeamParams>('/api/teams/:teamId/saved', async (req): Promise<Saved[]> => {
    const { team, role } = await requireMember(db, req.params.teamId, req.userId)
    // Joined with who is in the group now, so leaving a group takes its messages out of here too.
    const rows = await db.select({ id: saved.messageId, remindAt: saved.remindAt, savedAt: saved.createdAt, name: channel.name, kind: channel.kind }).from(saved)
      .innerJoin(message, eq(message.id, saved.messageId)).innerJoin(channel, eq(channel.id, message.channelId))
      .innerJoin(channelMember, and(eq(channelMember.channelId, channel.id), eq(channelMember.userId, saved.userId)))
      .where(and(eq(saved.userId, req.userId), eq(channel.teamId, team.id))).orderBy(desc(saved.createdAt)).limit(200)
    if (!rows.length) return []
    const messages = await loadMessages(db, inArray(message.id, rows.map((r) => r.id)), { userId: req.userId, guest: role === 'guest' }, true, 200)
    return rows.map((r) => ({
      message: messages.find((m) => m.id === r.id)!, channelName: r.kind === 'dm' ? 'Direct message' : r.name,
      remindAt: r.remindAt?.toISOString() ?? null, savedAt: r.savedAt.toISOString(),
    }))
  })
  app.put<MessageParams>('/api/messages/:messageId/save', async (req, reply) => {
    const { m } = await requireMessage(db, req.params.messageId, req.userId)
    const { remindAt } = saveInput.parse(req.body)
    if (m.deletedAt) throw new HttpError(409, 'That message was deleted.')
    const when = remindAt ? soon(remindAt) : null
    await live.save(async (tx, tell) => {
      await tx.insert(saved).values({ userId: req.userId, messageId: m.id, remindAt: when }).onConflictDoUpdate({ target: [saved.userId, saved.messageId], set: { remindAt: when } })
      if (when) tell.due.push(when)
      tell.notices.add(req.userId)
    })
    return reply.code(204).send()
  })
  app.delete<MessageParams>('/api/messages/:messageId/save', async (req, reply) => {
    await live.save(async (tx, tell) => {
      await tx.delete(saved).where(and(eq(saved.userId, req.userId), eq(saved.messageId, parseId(req.params.messageId))))
      tell.notices.add(req.userId)
    })
    return reply.code(204).send()
  })

  // ---- Forward ----
  app.post<MessageParams>('/api/messages/:messageId/forward', posting, async (req, reply) => {
    const { m, channel: from } = await requireMessage(db, req.params.messageId, req.userId)
    const { id, channelId, note, sure } = forwardInput.parse(req.body)
    const { channel: to } = await requireChannel(db, channelId, req.userId)
    if (to.teamId !== from.teamId) throw new HttpError(400, 'Pick a group from the same team.')
    if (m.deletedAt) throw new HttpError(409, 'That message was deleted.')
    if (from.id !== to.id) mustBeSure(from, sure)
    const [author] = m.authorId ? await db.select({ name: user.name }).from(user).where(eq(user.id, m.authorId)) : []
    // Passing on something that was itself passed on keeps who said it first.
    const forwarded = m.forwarded && !m.body ? m.forwarded : {
      author: author?.name ?? 'CollabTask', at: m.createdAt.toISOString(), body: m.body,
      from: from.kind === 'public' ? from.name : from.kind === 'dm' ? 'a direct message' : 'a private group',
    }
    await live.save(async (tx, tell) => {
      await postMessage(tx, tell, to.id, { id, body: note, authorId: req.userId, forwarded })
      const have = await tx.select({ id: file.id }).from(file).where(eq(file.messageId, id)).limit(1)
      if (!have.length) await tx.execute(sql`insert into file (user_id, message_id, name, type, size, data) select ${req.userId}, ${id}, name, type, size, data from file where message_id = ${m.id}`)
    })
    return reply.code(204).send()
  })

  // ---- Polls ----
  app.post<ChannelParams>('/api/channels/:channelId/polls', posting, async (req, reply) => {
    const { channel: c } = await requireChannel(db, req.params.channelId, req.userId)
    const { id, question, multiple, options } = pollInput.parse(req.body)
    await live.save(async (tx, tell) => {
      await postMessage(tx, tell, c.id, { id, body: question, authorId: req.userId, kind: 'poll' })
      const [made] = await tx.insert(poll).values({ messageId: id, multiple }).onConflictDoNothing().returning()
      if (made) await tx.insert(pollOption).values(options.map((label, position) => ({ messageId: id, label, position })))
    })
    return reply.code(204).send()
  })
  app.put<MessageParams>('/api/messages/:messageId/vote', async (req, reply) => {
    const { m } = await requireMessage(db, req.params.messageId, req.userId)
    const optionIds = [...new Set(voteInput.parse(req.body).optionIds)]
    await live.save(async (tx, tell) => {
      const [p] = await tx.select().from(poll).where(eq(poll.messageId, m.id)).for('update')
      if (!p) throw new HttpError(404, 'This poll was deleted.')
      if (p.closed) throw new HttpError(409, 'This poll is closed.')
      const options = (await tx.select({ id: pollOption.id }).from(pollOption).where(eq(pollOption.messageId, m.id))).map((o) => o.id)
      if (optionIds.some((o) => !options.includes(o)) || (!p.multiple && optionIds.length > 1)) throw new HttpError(400, "That answer isn't in this poll.")
      await tx.delete(pollVote).where(and(eq(pollVote.userId, req.userId), inArray(pollVote.optionId, options)))
      if (optionIds.length) await tx.insert(pollVote).values(optionIds.map((optionId) => ({ optionId, userId: req.userId })))
      tell.channels.add(m.channelId)
    })
    return reply.code(204).send()
  })
  app.post<MessageParams>('/api/messages/:messageId/close', async (req, reply) => {
    const { m, canManage } = await requireMessage(db, req.params.messageId, req.userId)
    if (m.authorId !== req.userId && !canManage) throw new HttpError(403, 'Only the person who asked can close this poll.')
    const { closed } = z.object({ closed: z.boolean() }).parse(req.body)
    await live.save(async (tx, tell) => {
      await tx.update(poll).set({ closed }).where(eq(poll.messageId, m.id))
      tell.channels.add(m.channelId)
    })
    return reply.code(204).send()
  })

  // ---- Events ----
  app.post<ChannelParams>('/api/channels/:channelId/events', posting, async (req, reply) => {
    const { channel: c } = await requireChannel(db, req.params.channelId, req.userId)
    const { title, place, startsAt, endsAt } = eventInput.parse(req.body)
    const at = soon(startsAt), id = randomUUID()
    await live.save(async (tx, tell) => {
      await postMessage(tx, tell, c.id, { id, body: title, authorId: req.userId, kind: 'event' })
      await tx.insert(event).values({ messageId: id, title, place, startsAt: at, endsAt: endsAt ? new Date(endsAt) : null })
      await tx.insert(eventAnswer).values({ messageId: id, userId: req.userId, answer: 'yes' })
      tell.due.push(new Date(at.getTime() - 30 * 60_000))
    })
    reply.code(201)
    return { id }
  })
  app.put<MessageParams>('/api/messages/:messageId/answer', async (req, reply) => {
    const { m } = await requireMessage(db, req.params.messageId, req.userId)
    const { answer } = answerInput.parse(req.body)
    await live.save(async (tx, tell) => {
      const [e] = await tx.select({ startsAt: event.startsAt }).from(event).where(eq(event.messageId, m.id))
      if (!e) throw new HttpError(404, 'This event was cancelled.')
      await tx.insert(eventAnswer).values({ messageId: m.id, userId: req.userId, answer }).onConflictDoUpdate({ target: [eventAnswer.messageId, eventAnswer.userId], set: { answer } })
      tell.due.push(new Date(e.startsAt.getTime() - 30 * 60_000))
      tell.channels.add(m.channelId)
    })
    return reply.code(204).send()
  })

  // ---- Check-ins ----
  app.get<TeamParams>('/api/teams/:teamId/checkins', async (req): Promise<Checkin[]> => {
    const { team, role } = await requireMember(db, req.params.teamId, req.userId)
    const rows = await db.select({ c: checkin, name: channel.name, madeBy: channel.createdBy }).from(checkin).innerJoin(channel, eq(channel.id, checkin.channelId))
      .innerJoin(channelMember, and(eq(channelMember.channelId, channel.id), eq(channelMember.userId, req.userId)))
      .where(eq(channel.teamId, team.id)).orderBy(asc(checkin.createdAt))
    return rows.map(({ c, name, madeBy }) => ({
      id: c.id, channelId: c.channelId, channelName: name, question: c.question, days: c.days, time: c.time, timeZone: c.timeZone, paused: c.paused, nextAt: c.nextAt.toISOString(),
      canManage: role === 'owner' || role === 'admin' || [c.createdBy, madeBy].includes(req.userId),
    }))
  })
  app.post<ChannelParams>('/api/channels/:channelId/checkins', async (req, reply) => {
    const { channel: c, role } = await requireChannel(db, req.params.channelId, req.userId)
    if (role === 'guest') throw new HttpError(403, "Guests can't set up check-ins.")
    if (c.kind === 'dm') throw new HttpError(409, 'Check-ins need a group.')
    const input = checkinInput.parse(req.body)
    await live.save(async (tx, tell) => {
      const [{ n } = { n: 0 }] = await tx.select({ n: count() }).from(checkin).where(eq(checkin.channelId, c.id))
      if (n >= 10) throw new HttpError(409, 'A group can have up to 10 check-ins.')
      const nextAt = nextOn(input.days, input.time, input.timeZone)
      await tx.insert(checkin).values({ ...input, channelId: c.id, createdBy: req.userId, nextAt })
      tell.due.push(nextAt)
      tell.channels.add(c.id)
    })
    return reply.code(204).send()
  })
  type CheckinParams = { Params: { checkinId: string } }
  async function requireCheckin(id: string, userId: string, change = true) {
    const [c] = await db.select().from(checkin).where(eq(checkin.id, parseId(id)))
    if (!c) throw new HttpError(404, "This check-in doesn't exist any more.")
    const { canManage } = await requireChannel(db, c.channelId, userId)
    if (change && !canManage && c.createdBy !== userId) throw new HttpError(403, 'Only an admin or the person who set this up can change it.')
    return c
  }
  app.patch<CheckinParams>('/api/checkins/:checkinId', async (req, reply) => {
    const c = await requireCheckin(req.params.checkinId, req.userId)
    const { paused } = z.object({ paused: z.boolean() }).parse(req.body)
    await live.save(async (tx, tell) => {
      const nextAt = nextOn(c.days, c.time, c.timeZone)
      await tx.update(checkin).set({ paused, nextAt }).where(eq(checkin.id, c.id))
      if (!paused) tell.due.push(nextAt)
      tell.channels.add(c.channelId)
    })
    return reply.code(204).send()
  })
  app.delete<CheckinParams>('/api/checkins/:checkinId', async (req, reply) => {
    const c = await requireCheckin(req.params.checkinId, req.userId)
    await live.save(async (tx, tell) => {
      await tx.delete(checkin).where(eq(checkin.id, c.id))
      tell.channels.add(c.channelId)
    })
    return reply.code(204).send()
  })
  /** The last times it was asked, with everyone's answers together. */
  app.get<CheckinParams>('/api/checkins/:checkinId/rounds', async (req): Promise<Round[]> => {
    const c = await requireCheckin(req.params.checkinId, req.userId, false)
    const asked = await db.select({ id: message.id, at: message.createdAt }).from(message).where(and(eq(message.checkinId, c.id), isNull(message.deletedAt))).orderBy(desc(message.seq)).limit(10)
    if (!asked.length) return []
    const [answers, people] = await Promise.all([
      db.select({ parentId: message.parentId, userId: message.authorId, name: user.name, body: message.body, at: message.createdAt }).from(message).leftJoin(user, eq(user.id, message.authorId))
        .where(and(inArray(message.parentId, asked.map((a) => a.id)), isNull(message.deletedAt))).orderBy(asc(message.seq)),
      inGroup(db, c.channelId),
    ])
    return asked.map((a) => {
      const mine = answers.filter((x) => x.parentId === a.id)
      return {
        messageId: a.id, at: a.at.toISOString(),
        answers: mine.map((x) => ({ by: x.userId && x.name ? { userId: x.userId, name: x.name } : null, body: x.body, at: x.at.toISOString() })),
        waiting: people.filter((p) => !mine.some((x) => x.userId === p.userId)).map(({ userId, name }) => ({ userId, name })),
      }
    })
  })
}

/** People in a group who are still in the team. */
export const inGroup = (db: Db, channelId: string) => db.select({ userId: user.id, name: user.name, alerts: channelMember.alerts }).from(channelMember)
  .innerJoin(channel, eq(channel.id, channelMember.channelId)).innerJoin(user, eq(user.id, channelMember.userId))
  .innerJoin(teamMember, and(eq(teamMember.userId, user.id), eq(teamMember.teamId, channel.teamId)))
  .where(eq(channelMember.channelId, channelId)).orderBy(asc(user.name))

export async function askCheckin(tx: Db, tell: Tell, c: typeof checkin.$inferSelect) {
  const id = randomUUID()
  await postMessage(tx, tell, c.channelId, { id, body: c.question, authorId: null, kind: 'checkin', checkinId: c.id })
  return id
}
