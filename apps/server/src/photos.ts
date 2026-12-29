import { MAX_PHOTO, PHOTO_SIDE } from '@collabtask/shared'
import { eq, sql } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { HttpError, parseId } from './access.ts'
import type { Database } from './db.ts'
import type { Live } from './live.ts'
import { photo, teamMember, user } from './schema.ts'

/** The size of a JPEG, read from the file itself, or null when it isn't one. A tiny file can claim to be enormous. */
export function jpegSize(b: Buffer) {
  if (b.length < 4 || b.readUInt16BE(0) !== 0xffd8) return null
  for (let at = 2; at + 9 <= b.length;) {
    if (b[at] !== 0xff) return null
    const mark = b[at + 1]!
    if (mark === 0xff) { at++; continue }
    if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) return { width: b.readUInt16BE(at + 7), height: b.readUInt16BE(at + 5) }
    if (mark === 0xda || mark === 0xd9) return null
    at += 2 + b.readUInt16BE(at + 2)
  }
  return null
}

export function photoRoutes(app: FastifyInstance, db: Database, live: Live) {
  /** The page crops, shrinks and re-saves the picture first, which also removes where and when it was taken. */
  app.put('/api/me/photo', { bodyLimit: MAX_PHOTO, config: { rateLimit: { max: 20, timeWindow: '1 hour' } } }, async (req, reply) => {
    const size = Buffer.isBuffer(req.body) ? jpegSize(req.body) : null
    if (!size?.width || !size.height || size.width > PHOTO_SIDE || size.height > PHOTO_SIDE) throw new HttpError(400, "That picture can't be used. Try another one.")
    const data = req.body as Buffer
    const avatar = await live.save(async (tx, tell) => {
      // A new address each time, so nobody keeps seeing the old picture.
      const [row] = await tx.insert(photo).values({ userId: req.userId, data })
        .onConflictDoUpdate({ target: photo.userId, set: { id: sql`gen_random_uuid()`, data, createdAt: new Date() } }).returning({ id: photo.id })
      const avatar = `photo:${row!.id}` as const
      await tx.update(user).set({ avatar }).where(eq(user.id, req.userId))
      const teams = await tx.select({ id: teamMember.teamId }).from(teamMember).where(eq(teamMember.userId, req.userId))
      teams.forEach((t) => tell.teams.add(t.id))
      return avatar
    })
    return reply.send({ avatar })
  })

  app.get<{ Params: { photoId: string } }>('/api/photos/:photoId', async (req, reply) => {
    // Only for yourself and people who share a team with you.
    const [row] = await db.select({ data: photo.data }).from(photo).where(sql`${photo.id} = ${parseId(req.params.photoId)} and (${photo.userId} = ${req.userId} or exists (
      select 1 from ${teamMember} mine join ${teamMember} theirs on theirs.team_id = mine.team_id where mine.user_id = ${req.userId} and theirs.user_id = ${photo.userId}))`)
    if (!row) throw new HttpError(404, "This picture doesn't exist, or you can't see it.")
    return reply.type('image/jpeg').header('content-security-policy', "default-src 'none'; sandbox").header('cache-control', 'private, max-age=31536000, immutable').send(row.data)
  })
}
