import { meInput, type Me } from '@collabtask/shared'
import { asc, eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { statusOf } from './alerts.ts'
import type { Database } from './db.ts'
import { fileInfo } from './files.ts'
import type { Live } from './live.ts'
import { channel, comment, decision, eventAnswer, file, message, photo, pollOption, pollVote, project, recovery, saved, task, team, teamMember, timeEntry, user } from './schema.ts'

export function meRoutes(app: FastifyInstance, db: Database, live: Live) {
  app.get('/api/me', async (req): Promise<Me> => {
    const [[u], [code]] = await Promise.all([db.select().from(user).where(eq(user.id, req.userId)), db.select({ madeAt: recovery.createdAt }).from(recovery).where(eq(recovery.userId, req.userId))])
    return { recoveryMadeAt: code?.madeAt.toISOString() ?? null, organization: u!.organization ?? '', status: statusOf(u!), quietFrom: u!.quietFrom, quietTo: u!.quietTo, timeZone: u!.timeZone, avatar: u!.avatar, banner: u!.banner, jobTitle: u!.jobTitle, about: u!.about }
  })
  app.patch('/api/me', async (req, reply) => {
    const { statusUntil, organization, ...rest } = meInput.parse(req.body)
    await live.save(async (tx, tell) => {
      await tx.update(user).set({
        ...rest,
        ...(organization !== undefined && { organization: organization || null }),
        ...(statusUntil !== undefined && { statusUntil: statusUntil && new Date(statusUntil) }),
      }).where(eq(user.id, req.userId))
      // Another picture was chosen, so the photo isn't kept.
      if (rest.avatar !== undefined) await tx.delete(photo).where(eq(photo.userId, req.userId))
      const teams = await tx.select({ id: teamMember.teamId }).from(teamMember).where(eq(teamMember.userId, req.userId))
      // The time zone is sent on every visit and nobody else sees it.
      if (Object.keys(req.body as object).some((k) => k !== 'timeZone')) teams.forEach((t) => tell.teams.add(t.id))
    })
    return reply.code(204).send()
  })

  /** Everything this person put in, in a form they can keep or take elsewhere. */
  app.get('/api/me/data', { config: { rateLimit: { max: 5, timeWindow: '10 minutes' } } }, async (req, reply) => {
    const me = req.userId
    const [[profile], teams, messages, comments, tasks, time, files, savedMessages, votes, answers, decisions, [own]] = await Promise.all([
      db.select({
        name: user.name, email: user.email, organization: user.organization, joined: user.createdAt, lastSeen: user.lastSeenAt, timeZone: user.timeZone, status: user.statusText, picture: user.avatar, banner: user.banner, jobTitle: user.jobTitle, about: user.about,
        quietFrom: user.quietFrom, quietTo: user.quietTo, acceptedTerms: user.termsVersion, acceptedTermsAt: user.termsAcceptedAt,
      }).from(user).where(eq(user.id, me)),
      db.select({ team: team.name, role: teamMember.role, joined: teamMember.joinedAt }).from(teamMember).innerJoin(team, eq(team.id, teamMember.teamId)).where(eq(teamMember.userId, me)),
      db.select({ group: channel.name, text: message.body, sticker: message.sticker, sent: message.createdAt, edited: message.editedAt }).from(message).innerJoin(channel, eq(channel.id, message.channelId)).where(eq(message.authorId, me)).orderBy(asc(message.createdAt)),
      db.select({ task: task.title, text: comment.body, written: comment.createdAt }).from(comment).innerJoin(task, eq(task.id, comment.taskId)).where(eq(comment.authorId, me)).orderBy(asc(comment.createdAt)),
      db.select({ project: project.name, title: task.title, description: task.description, made: task.createdAt, due: task.dueOn, finished: task.completedAt }).from(task).innerJoin(project, eq(project.id, task.projectId)).where(eq(task.reporterId, me)).orderBy(asc(task.createdAt)),
      db.select({ task: task.title, started: timeEntry.startedAt, ended: timeEntry.endedAt, note: timeEntry.note }).from(timeEntry).innerJoin(task, eq(task.id, timeEntry.taskId)).where(eq(timeEntry.userId, me)).orderBy(asc(timeEntry.startedAt)),
      db.select({ ...fileInfo, uploaded: file.createdAt }).from(file).where(eq(file.uploadedBy, me)),
      db.select({ messageId: saved.messageId, savedAt: saved.createdAt, remindAt: saved.remindAt }).from(saved).where(eq(saved.userId, me)),
      db.select({ answer: pollOption.label }).from(pollVote).innerJoin(pollOption, eq(pollOption.id, pollVote.optionId)).where(eq(pollVote.userId, me)),
      db.select({ eventId: eventAnswer.messageId, answer: eventAnswer.answer }).from(eventAnswer).where(eq(eventAnswer.userId, me)),
      db.select({ text: decision.text, at: decision.createdAt }).from(decision).where(eq(decision.decidedBy, me)),
      db.select({ data: photo.data }).from(photo).where(eq(photo.userId, me)),
    ])
    return reply
      .header('content-disposition', 'attachment; filename="my-collabtask-data.json"')
      .header('cache-control', 'no-store')
      .type('application/json')
      .send(JSON.stringify({ made: new Date(), profile: { ...profile, photo: own && `data:image/jpeg;base64,${own.data.toString('base64')}` }, teams, messages, comments, tasksYouMade: tasks, time, files, savedMessages, pollVotes: votes, eventAnswers: answers, decisions }, null, 2))
  })
}
