import {
  createChannelInput, directInput, STICKERS, type Sticker, editMessageInput, peopleInput, pinInput, reactInput, readInput, sendMessageInput, updateChannelInput,
  type ChannelDetail, type ChannelSummary, type Forwarded, type Message, type MessageKind, type MessagePage, type Person,
} from '@collabtask/shared'
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, lt, ne, sql, type SQL } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { HttpError, parseId, requireChannel, requireMaker, requireMember, type Db } from './access.ts'
import type { Calls } from './calls.ts'
import type { Database } from './db.ts'
import { attachFiles, fileInfo } from './files.ts'
import { notify, visibleProject } from './history.ts'
import type { Live, Tell } from './live.ts'
import { boardColumn, channel, channelMember, decision, event, eventAnswer, file, message, poll, pollOption, pollVote, project, reaction, saved, task, teamMember, user } from './schema.ts'

type TeamParams = { Params: { teamId: string } }
type ChannelParams = { Params: { channelId: string } }
type MessageParams = { Params: { messageId: string } }

/** Every new team starts with one group that everyone but guests is in. */
export const createDefaultGroup = async (tx: Db, teamId: string, userId: string) => {
  const [group] = await tx.insert(channel).values({ teamId, kind: 'public', name: 'general', isDefault: true, createdBy: userId }).returning()
  await tx.insert(channelMember).values({ channelId: group!.id, userId })
}
/** New people start with nothing unread, whatever was said before they arrived. */
export async function addToChannel(tx: Db, channelId: string, userIds: string[]) {
  if (!userIds.length) return []
  const [row] = await tx.select({ lastSeq: channel.lastSeq, kind: channel.kind }).from(channel).where(eq(channel.id, channelId))
  return tx.insert(channelMember).values(userIds.map((userId) => ({ channelId, userId, lastReadSeq: row!.lastSeq, alerts: row!.kind === 'dm' ? 'all' as const : 'mentions' as const }))).onConflictDoNothing().returning()
}
export async function addToDefaultGroups(tx: Db, teamId: string, userId: string) {
  const groups = await tx.select({ id: channel.id }).from(channel).where(and(eq(channel.teamId, teamId), channel.isDefault))
  for (const g of groups) await addToChannel(tx, g.id, [userId])
}

async function onlyTeamMembers(tx: Db, teamId: string, userIds: string[]) {
  const wanted = [...new Set(userIds)]
  if (!wanted.length) return []
  const found = await tx.select({ id: teamMember.userId }).from(teamMember).where(and(eq(teamMember.teamId, teamId), inArray(teamMember.userId, wanted)))
  if (found.length !== wanted.length) throw new HttpError(400, "One of those people isn't in this team.")
  return wanted
}

const nameTaken = (error: unknown): never => {
  const cause = (error as { cause?: { constraint?: string } }).cause ?? (error as { constraint?: string })
  if (cause?.constraint === 'channel_name') throw new HttpError(409, 'There is already a group with that name.')
  throw error
}

interface NewMessage {
  id: string
  body: string
  sticker?: Sticker | null
  authorId: string | null
  parentId?: string | null
  mentions?: string[]
  fileIds?: string[]
  kind?: MessageKind
  checkinId?: string
  forwarded?: Forwarded
  /** Written earlier, so sending it doesn't mean its author has read the group. */
  scheduled?: boolean
}
export async function postMessage(tx: Db, tell: Tell, channelId: string, input: NewMessage) {
  // Locked, so messages get their numbers one at a time and in order.
  const [group] = await tx.select().from(channel).where(eq(channel.id, channelId)).for('update')
  if (!group) throw new HttpError(404, "This group doesn't exist any more.")
  const [already] = await tx.select({ channelId: message.channelId, authorId: message.authorId }).from(message).where(eq(message.id, input.id))
  if (already) {
    if (already.channelId !== channelId || already.authorId !== input.authorId) throw new HttpError(409, 'That message could not be sent. Try again.')
    return
  }
  let parent: { authorId: string | null } | undefined
  if (input.parentId) {
    ;[parent] = await tx.select({ authorId: message.authorId }).from(message)
      .where(and(eq(message.id, input.parentId), eq(message.channelId, channelId), isNull(message.parentId), isNull(message.deletedAt)))
    if (!parent) throw new HttpError(404, 'The message you are replying to was removed.')
  }
  const members = await tx.select({ id: channelMember.userId, alerts: channelMember.alerts }).from(channelMember)
    .innerJoin(teamMember, and(eq(teamMember.userId, channelMember.userId), eq(teamMember.teamId, group.teamId)))
    .where(eq(channelMember.channelId, channelId))
  const people = members.map((p) => p.id)
  const mentions = (input.mentions ?? []).filter((id) => people.includes(id))
  const seq = group.lastSeq + 1
  await tx.update(channel).set({ lastSeq: seq }).where(eq(channel.id, channelId))
  await tx.insert(message).values({ id: input.id, channelId, seq, parentId: input.parentId ?? null, authorId: input.authorId, body: input.body, sticker: input.sticker, mentions, kind: input.kind ?? (input.authorId ? 'text' : 'app'), checkinId: input.checkinId, forwarded: input.forwarded })
  tell.channels.add(channelId)

  // Whoever muted this group still sees the unread count, and nothing else.
  const listening = members.filter((m) => m.alerts !== 'none').map((m) => m.id)
  const told = new Set(input.authorId ? [input.authorId] : [])
  const text = input.body || (input.sticker ? `Sent a sticker: ${STICKERS[input.sticker]}` : input.forwarded ? `Forwarded: ${input.forwarded.body}` : 'Sent a file')
  const alertTheRest = () => {
    const rest = members.filter((m) => m.alerts === 'all' && !told.has(m.id)).map((m) => m.id)
    if (rest.length && input.kind !== 'checkin') tell.alerts.push({ userIds: rest, teamId: group.teamId, actorId: input.authorId, group: group.kind === 'dm' ? null : group.name, text, channelId, messageId: input.id })
  }
  if (!input.authorId) return alertTheRest()
  await attachFiles(tx, input.fileIds ?? [], input.authorId, { messageId: input.id })
  if (!input.scheduled) await tx.update(channelMember).set({ lastReadSeq: seq }).where(and(eq(channelMember.channelId, channelId), eq(channelMember.userId, input.authorId)))

  const notice = { teamId: group.teamId, actorId: input.authorId, channelId, messageId: input.id, text }
  const called = mentions.filter((id) => listening.includes(id))
  called.forEach((id) => told.add(id))
  await notify(tx, tell, called, { ...notice, kind: 'mention' })
  if (input.parentId) {
    const thread = await tx.selectDistinct({ id: message.authorId }).from(message).where(eq(message.parentId, input.parentId))
    const others = [parent!.authorId, ...thread.map((t) => t.id)].filter((id): id is string => !!id && listening.includes(id) && !mentions.includes(id))
    others.forEach((id) => told.add(id))
    await notify(tx, tell, others, { ...notice, kind: 'reply' })
  }
  alertTheRest()
}

/** Fills in everything a page needs to draw these messages, in a fixed number of queries. */
export async function loadMessages(db: Db, where: SQL | undefined, viewer: { userId: string; guest: boolean }, newestFirst: boolean, limit: number): Promise<Message[]> {
  const rows = await db.select({ m: message, name: user.name }).from(message).leftJoin(user, eq(user.id, message.authorId))
    .where(where).orderBy(newestFirst ? desc(message.seq) : asc(message.seq)).limit(limit)
  if (!rows.length) return []
  const ids = rows.map((r) => r.m.id)
  const mentioned = [...new Set(rows.flatMap((r) => r.m.mentions))]
  const [reactions, files, replies, tasks, names, polls, votes, events, answers, decisions, kept] = await Promise.all([
    db.select().from(reaction).where(inArray(reaction.messageId, ids)),
    db.select({ ...fileInfo, messageId: file.messageId }).from(file).where(inArray(file.messageId, ids)).orderBy(asc(file.createdAt)),
    db.select({ id: message.parentId, n: count() }).from(message).where(and(inArray(message.parentId, ids), isNull(message.deletedAt))).groupBy(message.parentId),
    db.select({ id: task.id, number: task.number, key: project.key, title: task.title, column: boardColumn.name, kind: boardColumn.kind, assignee: user.name, messageId: task.sourceMessageId })
      .from(task).innerJoin(project, eq(project.id, task.projectId)).innerJoin(boardColumn, eq(boardColumn.id, task.columnId)).leftJoin(user, eq(user.id, task.assigneeId))
      .where(and(inArray(task.sourceMessageId, ids), visibleProject(viewer.userId, viewer.guest))).orderBy(asc(task.createdAt)),
    mentioned.length ? db.select({ userId: user.id, name: user.name }).from(user).where(inArray(user.id, mentioned)) : [],
    db.select({ poll, option: pollOption }).from(poll).innerJoin(pollOption, eq(pollOption.messageId, poll.messageId)).where(inArray(poll.messageId, ids)).orderBy(asc(pollOption.position)),
    db.select({ optionId: pollVote.optionId, userId: user.id, name: user.name }).from(pollVote).innerJoin(pollOption, eq(pollOption.id, pollVote.optionId)).innerJoin(user, eq(user.id, pollVote.userId))
      .where(inArray(pollOption.messageId, ids)).orderBy(asc(user.name)),
    db.select().from(event).where(inArray(event.messageId, ids)),
    db.select({ messageId: eventAnswer.messageId, answer: eventAnswer.answer, userId: user.id, name: user.name }).from(eventAnswer).innerJoin(user, eq(user.id, eventAnswer.userId))
      .where(inArray(eventAnswer.messageId, ids)).orderBy(asc(user.name)),
    db.select({ messageId: decision.messageId, id: decision.id, text: decision.text, projectId: project.id, projectName: project.name }).from(decision).innerJoin(project, eq(project.id, decision.projectId))
      .where(and(inArray(decision.messageId, ids), visibleProject(viewer.userId, viewer.guest))),
    db.select({ messageId: saved.messageId }).from(saved).where(and(inArray(saved.messageId, ids), eq(saved.userId, viewer.userId))),
  ])
  return rows.map(({ m, name }) => {
    const emoji = new Map<string, string[]>()
    for (const r of reactions) if (r.messageId === m.id) emoji.set(r.emoji, [...(emoji.get(r.emoji) ?? []), r.userId])
    const options = polls.filter((p) => p.poll.messageId === m.id)
    const cast = votes.filter((v) => options.some((o) => o.option.id === v.optionId))
    const e = events.find((x) => x.messageId === m.id)
    const decided = decisions.find((d) => d.messageId === m.id)
    return {
      kind: m.kind, id: m.id, channelId: m.channelId, seq: m.seq, parentId: m.parentId,
      author: m.authorId && name ? { userId: m.authorId, name } : null,
      body: m.body, mentions: names.filter((n) => m.mentions.includes(n.userId)),
      createdAt: m.createdAt.toISOString(), edited: !!m.editedAt, deleted: !!m.deletedAt, pinned: m.pinned,
      replies: replies.find((r) => r.id === m.id)?.n ?? 0,
      reactions: [...emoji].map(([emoji, userIds]) => ({ emoji, userIds })),
      files: files.filter((f) => f.messageId === m.id).map(({ messageId: _, ...f }) => f),
      tasks: tasks.filter((t) => t.messageId === m.id).map((t) => ({ id: t.id, key: `${t.key}-${t.number}`, title: t.title, column: t.column, done: t.kind === 'done', assignee: t.assignee })),
      poll: options[0] ? {
        multiple: options[0].poll.multiple, closed: options[0].poll.closed, voters: new Set(cast.map((v) => v.userId)).size,
        options: options.map(({ option }) => ({ id: option.id, label: option.label, votes: cast.filter((v) => v.optionId === option.id).map(({ userId, name }) => ({ userId, name })) })),
      } : null,
      event: e ? {
        title: e.title, place: e.place, startsAt: e.startsAt.toISOString(), endsAt: e.endsAt?.toISOString() ?? null,
        answers: answers.filter((a) => a.messageId === m.id).map(({ messageId: _, ...a }) => a),
      } : null,
      decision: decided ? { id: decided.id, text: decided.text, projectId: decided.projectId, projectName: decided.projectName } : null,
      forwarded: m.forwarded, sticker: m.sticker, saved: kept.some((k) => k.messageId === m.id),
    }
  })
}

/** Someone outside the group can't tell whether the message exists. */
export async function requireMessage(db: Db, messageId: string, userId: string) {
  const [m] = await db.select().from(message).where(eq(message.id, parseId(messageId)))
  if (!m) throw new HttpError(404, "This message doesn't exist, or you can't see it.")
  return { m, ...(await requireChannel(db, m.channelId, userId)) }
}

export function chatRoutes(app: FastifyInstance, db: Database, live: Live, calls: Calls) {
  app.get<TeamParams>('/api/teams/:teamId/channels', async (req): Promise<ChannelSummary[]> => {
    const { team, role } = await requireMember(db, req.params.teamId, req.userId)
    const rows = await db
      .select({
        c: channel,
        readTo: channelMember.lastReadSeq, alerts: channelMember.alerts, starred: channelMember.starred, section: channelMember.section,
        unread: sql<number>`(select count(*)::int from ${message} where ${message.channelId} = ${channel.id} and ${message.seq} > ${channelMember.lastReadSeq} and ${message.parentId} is null and ${message.deletedAt} is null and ${message.authorId} is distinct from ${req.userId})`,
        lastAt: sql<string | null>`(select ${message.createdAt} from ${message} where ${message.channelId} = ${channel.id} and ${message.seq} = ${channel.lastSeq})`,
      })
      .from(channel)
      .leftJoin(channelMember, and(eq(channelMember.channelId, channel.id), eq(channelMember.userId, req.userId)))
      .where(and(eq(channel.teamId, team.id), role === 'guest' ? isNotNull(channelMember.userId) : sql`(${channelMember.userId} is not null or ${channel.kind} = 'public')`))
      .orderBy(desc(channel.isDefault), asc(sql`lower(${channel.name})`), asc(channel.createdAt))
    const direct = rows.filter((r) => r.c.kind === 'dm').map((r) => r.c.id)
    const people = direct.length
      ? await db.select({ channelId: channelMember.channelId, userId: user.id, name: user.name }).from(channelMember)
          .innerJoin(user, eq(user.id, channelMember.userId)).where(and(inArray(channelMember.channelId, direct), ne(user.id, req.userId))).orderBy(asc(user.name))
      : []
    return rows.map(({ c, readTo, unread, lastAt, alerts, starred, section }) => ({
      id: c.id, kind: c.kind, name: c.name, topic: c.topic, joined: readTo !== null, unread: readTo === null ? 0 : unread,
      lastAt: lastAt && new Date(lastAt).toISOString(), alerts: alerts ?? 'mentions', starred: starred ?? false, section: section ?? '', calling: readTo !== null && calls.inCall(c.id).length > 0,
      people: people.filter((p) => p.channelId === c.id).map(({ userId, name }) => ({ userId, name })),
    }))
  })

  app.post<TeamParams>('/api/teams/:teamId/channels', async (req, reply) => {
    const { team } = await requireMaker(db, req.params.teamId, req.userId)
    const input = createChannelInput.parse(req.body)
    const id = await live.save(async (tx, tell) => {
      const people = await onlyTeamMembers(tx, team.id, [...input.userIds, req.userId])
      const [created] = await tx.insert(channel)
        .values({ teamId: team.id, kind: input.private ? 'private' : 'public', name: input.name, topic: input.topic ?? '', createdBy: req.userId }).returning().catch(nameTaken)
      await addToChannel(tx, created!.id, people)
      // Private groups are only announced to the people in them.
      if (!input.private) tell.teams.add(team.id)
      tell.channels.add(created!.id)
      return created!.id
    })
    reply.code(201)
    return { id }
  })

  app.post<TeamParams>('/api/teams/:teamId/direct', async (req) => {
    const { team } = await requireMember(db, req.params.teamId, req.userId)
    const { userIds } = directInput.parse(req.body)
    if (userIds.every((id) => id === req.userId)) throw new HttpError(400, 'Pick someone other than yourself.')
    return live.save(async (tx, tell) => {
      const people = (await onlyTeamMembers(tx, team.id, [...userIds, req.userId])).sort()
      const directKey = people.join(' ')
      await tx.insert(channel).values({ teamId: team.id, kind: 'dm', name: 'Direct message', directKey, createdBy: req.userId }).onConflictDoNothing()
      const [found] = await tx.select({ id: channel.id }).from(channel).where(and(eq(channel.teamId, team.id), eq(channel.directKey, directKey)))
      await addToChannel(tx, found!.id, people)
      tell.channels.add(found!.id)
      return { id: found!.id }
    })
  })

  app.get<ChannelParams>('/api/channels/:channelId', async (req): Promise<ChannelDetail> => {
    const { channel: c, canManage } = await requireChannel(db, req.params.channelId, req.userId)
    const members = await db.select({ userId: user.id, name: user.name, lastReadSeq: channelMember.lastReadSeq, alerts: channelMember.alerts }).from(channelMember)
      .innerJoin(user, eq(user.id, channelMember.userId))
      .innerJoin(teamMember, and(eq(teamMember.userId, user.id), eq(teamMember.teamId, c.teamId)))
      .where(eq(channelMember.channelId, c.id)).orderBy(asc(sql`lower(${user.name})`))
    // Read positions are only shown in direct messages.
    return {
      id: c.id, teamId: c.teamId, kind: c.kind, name: c.name, topic: c.topic, isDefault: c.isDefault, canManage, alerts: members.find((m) => m.userId === req.userId)!.alerts, inCall: calls.inCall(c.id),
      people: members.filter((m) => m.userId !== req.userId).map(({ userId, name }): Person => ({ userId, name })),
      members: members.map((m) => ({ userId: m.userId, name: m.name, lastReadSeq: c.kind === 'dm' || m.userId === req.userId ? m.lastReadSeq : 0 })),
    }
  })

  app.patch<ChannelParams>('/api/channels/:channelId', async (req, reply) => {
    const { channel: c, canManage } = await requireChannel(db, req.params.channelId, req.userId)
    if (!canManage) throw new HttpError(403, 'Only an admin or the person who made this group can change it.')
    const input = updateChannelInput.parse(req.body)
    await live.save(async (tx, tell) => {
      await tx.update(channel).set(input).where(eq(channel.id, c.id)).catch(nameTaken)
      if (c.kind === 'public') tell.teams.add(c.teamId)
      tell.channels.add(c.id)
    })
    return reply.code(204).send()
  })

  app.delete<ChannelParams>('/api/channels/:channelId', async (req, reply) => {
    const { channel: c, canManage } = await requireChannel(db, req.params.channelId, req.userId)
    if (!canManage) throw new HttpError(403, 'Only an admin or the person who made this group can delete it.')
    if (c.isDefault) throw new HttpError(409, "The team's first group can't be deleted.")
    await live.save(async (tx, tell) => {
      const people = await tx.delete(channelMember).where(eq(channelMember.channelId, c.id)).returning({ id: channelMember.userId })
      await tx.delete(channel).where(eq(channel.id, c.id))
      people.forEach((p) => tell.people.add(p.id))
    })
    await calls.recheck()
    return reply.code(204).send()
  })

  app.post<ChannelParams>('/api/channels/:channelId/join', async (req, reply) => {
    const [c] = await db.select().from(channel).where(eq(channel.id, parseId(req.params.channelId)))
    if (!c || c.kind !== 'public') throw new HttpError(404, "This group doesn't exist, or you can't see it.")
    await requireMaker(db, c.teamId, req.userId)
    await live.save(async (tx, tell) => {
      await addToChannel(tx, c.id, [req.userId])
      tell.channels.add(c.id)
    })
    return reply.code(204).send()
  })

  app.post<ChannelParams>('/api/channels/:channelId/members', async (req, reply) => {
    const { channel: c, role } = await requireChannel(db, req.params.channelId, req.userId)
    if (c.kind === 'dm') throw new HttpError(409, 'Start a new message to include more people.')
    if (role === 'guest') throw new HttpError(403, "Guests can't add people.")
    const { userIds } = peopleInput.parse(req.body)
    await live.save(async (tx, tell) => {
      await addToChannel(tx, c.id, await onlyTeamMembers(tx, c.teamId, userIds))
      tell.channels.add(c.id)
    })
    return reply.code(204).send()
  })

  // Remove someone, or leave the group yourself.
  app.delete<{ Params: { channelId: string; userId: string } }>('/api/channels/:channelId/members/:userId', async (req, reply) => {
    const { channel: c, canManage } = await requireChannel(db, req.params.channelId, req.userId)
    const { userId } = req.params
    if (c.kind === 'dm') throw new HttpError(409, "You can't leave a direct message.")
    if (c.isDefault) throw new HttpError(409, "Everyone in the team stays in this group.")
    if (userId !== req.userId && !canManage) throw new HttpError(403, 'Only an admin or the person who made this group can remove people.')
    await live.save(async (tx, tell) => {
      await tx.delete(channelMember).where(and(eq(channelMember.channelId, c.id), eq(channelMember.userId, userId)))
      tell.channels.add(c.id)
      tell.people.add(userId)
    })
    await calls.recheck()
    return reply.code(204).send()
  })

  const PAGE = 40
  app.get<ChannelParams>('/api/channels/:channelId/messages', async (req): Promise<MessagePage> => {
    const { channel: c, role } = await requireChannel(db, req.params.channelId, req.userId)
    const { before } = z.object({ before: z.coerce.number().int().optional() }).parse(req.query)
    const found = await loadMessages(
      db, and(eq(message.channelId, c.id), isNull(message.parentId), before ? lt(message.seq, before) : undefined),
      { userId: req.userId, guest: role === 'guest' }, true, PAGE + 1)
    return { messages: found.slice(0, PAGE).reverse(), more: found.length > PAGE }
  })
  app.get<ChannelParams>('/api/channels/:channelId/pins', async (req): Promise<Message[]> => {
    const { channel: c, role } = await requireChannel(db, req.params.channelId, req.userId)
    return loadMessages(db, and(eq(message.channelId, c.id), message.pinned), { userId: req.userId, guest: role === 'guest' }, true, 50)
  })

  app.post<ChannelParams>('/api/channels/:channelId/messages', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req, reply): Promise<Message> => {
    const { channel: c, role } = await requireChannel(db, req.params.channelId, req.userId)
    const input = sendMessageInput.parse(req.body)
    await live.save((tx, tell) => postMessage(tx, tell, c.id, { ...input, authorId: req.userId }))
    const [sent] = await loadMessages(db, eq(message.id, input.id), { userId: req.userId, guest: role === 'guest' }, true, 1)
    reply.code(201)
    return sent!
  })

  app.post<ChannelParams>('/api/channels/:channelId/read', async (req, reply) => {
    const { channel: c } = await requireChannel(db, req.params.channelId, req.userId)
    const seq = Math.min(readInput.parse(req.body).seq, c.lastSeq)
    const moved = await db.update(channelMember).set({ lastReadSeq: seq })
      .where(and(eq(channelMember.channelId, c.id), eq(channelMember.userId, req.userId), lt(channelMember.lastReadSeq, seq))).returning()
    // The other person sees "Seen", and your other devices clear their count.
    if (moved.length) await live.save(async (_tx, tell) => void (c.kind === 'dm' ? tell.channels.add(c.id) : tell.notices.add(req.userId)))
    return reply.code(204).send()
  })

  app.get<MessageParams>('/api/messages/:messageId/thread', async (req): Promise<Message[]> => {
    const { m, role } = await requireMessage(db, req.params.messageId, req.userId)
    const top = m.parentId ?? m.id
    // shortcut: the first 500 replies, add paging if threads ever get longer.
    return loadMessages(db, sql`(${message.id} = ${top} or ${message.parentId} = ${top})`, { userId: req.userId, guest: role === 'guest' }, false, 500)
  })

  app.patch<MessageParams>('/api/messages/:messageId', async (req, reply) => {
    const { m } = await requireMessage(db, req.params.messageId, req.userId)
    if (m.authorId !== req.userId || m.deletedAt) throw new HttpError(403, 'You can only edit your own messages.')
    if (m.kind !== 'text' || m.sticker) throw new HttpError(409, "This can't be changed after it's posted. Delete it and post a new one.")
    const { body } = editMessageInput.parse(req.body)
    await live.save(async (tx, tell) => {
      await tx.update(message).set({ body, editedAt: new Date() }).where(eq(message.id, m.id))
      tell.channels.add(m.channelId)
    })
    return reply.code(204).send()
  })

  app.delete<MessageParams>('/api/messages/:messageId', async (req, reply) => {
    const { m, canManage } = await requireMessage(db, req.params.messageId, req.userId)
    if (m.authorId !== req.userId && !canManage) throw new HttpError(403, 'You can only delete your own messages.')
    await live.save(async (tx, tell) => {
      // The words and files really go. The row stays, so replies and numbering still make sense.
      await tx.update(message).set({ body: '', sticker: null, mentions: [], pinned: false, forwarded: null, kind: 'text', deletedAt: new Date() }).where(eq(message.id, m.id))
      await tx.delete(file).where(eq(file.messageId, m.id))
      await tx.delete(reaction).where(eq(reaction.messageId, m.id))
      for (const extra of [poll, event, saved]) await tx.delete(extra).where(eq(extra.messageId, m.id))
      // A decision has its own words, so it stays in the project without the link.
      await tx.update(decision).set({ messageId: null }).where(eq(decision.messageId, m.id))
      await tx.execute(sql`delete from notification where message_id = ${m.id}`)
      tell.channels.add(m.channelId)
    })
    return reply.code(204).send()
  })

  app.post<MessageParams>('/api/messages/:messageId/pin', async (req, reply) => {
    const { m } = await requireMessage(db, req.params.messageId, req.userId)
    const { pinned } = pinInput.parse(req.body)
    if (m.deletedAt) throw new HttpError(409, 'That message was deleted.')
    await live.save(async (tx, tell) => {
      await tx.update(message).set({ pinned }).where(eq(message.id, m.id))
      tell.channels.add(m.channelId)
    })
    return reply.code(204).send()
  })

  app.post<MessageParams>('/api/messages/:messageId/react', async (req, reply) => {
    const { m } = await requireMessage(db, req.params.messageId, req.userId)
    const row = { messageId: m.id, userId: req.userId, emoji: reactInput.parse(req.body).emoji }
    if (m.deletedAt) throw new HttpError(409, 'That message was deleted.')
    await live.save(async (tx, tell) => {
      const removed = await tx.delete(reaction).where(and(eq(reaction.messageId, row.messageId), eq(reaction.userId, row.userId), eq(reaction.emoji, row.emoji))).returning()
      if (!removed.length) await tx.insert(reaction).values(row).onConflictDoNothing()
      tell.channels.add(m.channelId)
    })
    return reply.code(204).send()
  })
}
