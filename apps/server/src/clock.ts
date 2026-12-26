import { shiftDay } from '@collabtask/shared'
import { and, asc, eq, gt, inArray, isNull, lte, ne } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { HttpError, requireChannel } from './access.ts'
import { postMessage } from './chat.ts'
import type { Database } from './db.ts'
import { attachFiles } from './files.ts'
import { notify } from './history.ts'
import type { Live } from './live.ts'
import { boardColumn, channel, checkin, event, eventAnswer, file, later, message, notification, project, saved, task, teamMember, user } from './schema.ts'
import { askCheckin, inGroup } from './talk.ts'
import { localTime, nextOn } from './time.ts'

// Every job takes its rows with "skip locked" and finishes them in the same transaction,
// so running it twice at once, or restarting halfway, can't send anything twice.

/** Sends messages whose time has come. */
export async function sendLater(db: Database, live: Live, now = new Date()) {
  const due = await db.select({ id: later.id }).from(later).where(and(lte(later.sendAt, now), isNull(later.problem))).orderBy(asc(later.sendAt)).limit(200)
  for (const { id } of due) {
    await live.save(async (tx, tell) => {
      const [l] = await tx.select().from(later).where(and(eq(later.id, id), lte(later.sendAt, now), isNull(later.problem))).for('update', { skipLocked: true })
      if (!l) return
      // They may have left the group since they wrote it.
      const allowed = await requireChannel(tx, l.channelId, l.userId).then(() => true, (error) => { if (error instanceof HttpError) return false; throw error })
      if (!allowed) {
        await tx.update(later).set({ problem: "You aren't in this group any more." }).where(eq(later.id, l.id))
        const [c] = await tx.select().from(channel).where(eq(channel.id, l.channelId))
        const [still] = await tx.select().from(teamMember).where(and(eq(teamMember.teamId, c!.teamId), eq(teamMember.userId, l.userId)))
        if (still) await notify(tx, tell, [l.userId], { teamId: c!.teamId, kind: 'unsent', text: l.body || 'A file', onceKey: `unsent:${l.id}` })
        return
      }
      const files = (await tx.update(file).set({ laterId: null }).where(eq(file.laterId, l.id)).returning({ id: file.id })).map((f) => f.id)
      await postMessage(tx, tell, l.channelId, { id: l.id, body: l.body, authorId: l.userId, mentions: l.mentions, scheduled: true })
      await attachFiles(tx, files, l.userId, { messageId: l.id })
      await tx.delete(later).where(eq(later.id, l.id))
      tell.notices.add(l.userId)
    }).catch((error) => console.error('Could not send a scheduled message:', error.message))
  }
}

export async function remindSaved(live: Live, now = new Date()) {
  await live.save(async (tx, tell) => {
    const due = await tx.select().from(saved).where(lte(saved.remindAt, now)).limit(200).for('update', { skipLocked: true })
    for (const s of due) {
      const [m] = await tx.select({ body: message.body, channelId: message.channelId, teamId: channel.teamId, parentId: message.parentId }).from(message).innerJoin(channel, eq(channel.id, message.channelId)).where(eq(message.id, s.messageId))
      await tx.update(saved).set({ remindAt: null }).where(and(eq(saved.userId, s.userId), eq(saved.messageId, s.messageId)))
      const allowed = await requireChannel(tx, m!.channelId, s.userId).then(() => true, () => false)
      if (allowed) await notify(tx, tell, [s.userId], { teamId: m!.teamId, kind: 'reminder', text: m!.body || 'A file', channelId: m!.channelId, messageId: m!.parentId ?? s.messageId })
    }
  })
}

export async function askCheckins(live: Live, now = new Date()) {
  await live.save(async (tx, tell) => {
    const due = await tx.select().from(checkin).where(and(eq(checkin.paused, false), lte(checkin.nextAt, now))).limit(100).for('update', { skipLocked: true })
    for (const c of due) {
      // After a long stop it asks once, not once for every day that was missed.
      await tx.update(checkin).set({ nextAt: nextOn(c.days, c.time, c.timeZone, now) }).where(eq(checkin.id, c.id))
      const [group] = await tx.select({ teamId: channel.teamId }).from(channel).where(eq(channel.id, c.channelId))
      const messageId = await askCheckin(tx, tell, c)
      const people = (await inGroup(tx, c.channelId)).filter((p) => p.alerts !== 'none').map((p) => p.userId)
      await notify(tx, tell, people, { teamId: group!.teamId, kind: 'checkin', text: c.question, channelId: c.channelId, messageId })
    }
  })
}

/** Half an hour before it starts, for people who said yes or maybe. */
export async function remindEvents(live: Live, now = new Date()) {
  await live.save(async (tx, tell) => {
    const soon = await tx.select({ e: event, userId: eventAnswer.userId, channelId: channel.id, teamId: channel.teamId }).from(event)
      .innerJoin(eventAnswer, and(eq(eventAnswer.messageId, event.messageId), ne(eventAnswer.answer, 'no')))
      .innerJoin(message, eq(message.id, event.messageId)).innerJoin(channel, eq(channel.id, message.channelId))
      .where(and(gt(event.startsAt, now), lte(event.startsAt, new Date(now.getTime() + 30 * 60_000)))).limit(1000)
    for (const { e, userId, channelId, teamId } of soon) {
      const allowed = await requireChannel(tx, channelId, userId).then(() => true, () => false)
      if (allowed) await notify(tx, tell, [userId], { teamId, kind: 'event', text: [e.title, e.place].filter(Boolean).join(', '), channelId, messageId: e.messageId, onceKey: `event:${e.messageId}:${e.startsAt.getTime()}:${userId}` })
    }
  })
}

/** Reminds people once about each open task that is due tomorrow, today or already late, and once more when a promise slips. */
export async function remindAboutDueTasks(live: Live, now = new Date()) {
  await live.save(async (tx, tell) => {
    const due = await tx
      .select({ id: task.id, title: task.title, dueOn: task.dueOn, promised: task.promised, userId: user.id, timeZone: user.timeZone, teamId: project.teamId })
      .from(task)
      .innerJoin(project, eq(project.id, task.projectId))
      .innerJoin(teamMember, and(eq(teamMember.teamId, project.teamId), eq(teamMember.userId, task.assigneeId)))
      .innerJoin(user, eq(user.id, task.assigneeId))
      .innerJoin(boardColumn, eq(boardColumn.id, task.columnId))
      // It can already be the day after tomorrow somewhere. The exact day is checked below, where the person is.
      .where(and(ne(boardColumn.kind, 'done'), lte(task.dueOn, shiftDay(now.toISOString().slice(0, 10), 2))))
    const wanted = due.flatMap((t) => {
      const today = localTime(t.timeZone, now).day
      const slipped = t.promised && t.dueOn! < today
      if (!slipped && t.dueOn! > shiftDay(today, 1)) return []
      return [{ ...t, kind: slipped ? 'slipped' as const : 'due' as const, onceKey: `${slipped ? 'slipped' : 'due'}:${t.id}:${t.dueOn}:${t.userId}` }]
    })
    if (!wanted.length) return
    const told = new Set((await tx.select({ key: notification.onceKey }).from(notification).where(inArray(notification.onceKey, wanted.map((w) => w.onceKey)))).map((n) => n.key))
    for (const t of wanted) if (!told.has(t.onceKey)) await notify(tx, tell, [t.userId], { teamId: t.teamId, kind: t.kind, text: t.title, taskId: t.id, onceKey: t.onceKey })
  })
}

export function clockRoutine(app: FastifyInstance, db: Database, live: Live) {
  const run = (name: string, job: () => Promise<unknown>) => job().catch((error) => console.error(`Could not ${name}:`, error.message))
  let busy = false
  const often = async () => {
    if (busy) return
    busy = true
    await run('send scheduled messages', () => sendLater(db, live))
    await run('send reminders', () => remindSaved(live))
    await run('ask check-ins', () => askCheckins(live))
    await run('remind about events', () => remindEvents(live))
    busy = false
  }
  const sometimes = async () => {
    await run('remind about tasks', () => remindAboutDueTasks(live))
    // Kept fresh while someone is here, so a restart doesn't look like they were gone all day.
    const here = live.onlineNow()
    if (here.length) await run('note who is here', () => db.update(user).set({ lastSeenAt: new Date() }).where(inArray(user.id, here)))
  }
  const timers = [setInterval(often, 15_000), setInterval(sometimes, 15 * 60_000)]
  app.addHook('onReady', async () => { void often(); void sometimes() })
  app.addHook('preClose', async () => timers.forEach(clearInterval))
}
