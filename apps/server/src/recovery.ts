import { createHash, randomInt, timingSafeEqual } from 'node:crypto'
import { passwordChecks, recoverInput, recoveryInput } from '@collabtask/shared'
import { hashPassword, verifyPassword } from 'better-auth/crypto'
import { and, eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { HttpError } from './access.ts'
import type { Database } from './db.ts'
import type { Live } from './live.ts'
import { account, recovery, session, user } from './schema.ts'

// No 0, 1, I, L, O or U: they are easy to mix up on paper.
const LETTERS = '23456789ABCDEFGHJKMNPQRSTVWXYZ'
const makeCode = () => Array.from({ length: 5 }, () => Array.from({ length: 5 }, () => LETTERS[randomInt(LETTERS.length)]).join('')).join('-')
// A fast hash is enough here: the code is random and far too long to guess, unlike a password.
const hashOf = (code: string) => createHash('sha256').update(code.toUpperCase().replace(/[^A-Z0-9]/g, '')).digest()
const signIn = (userId: string) => and(eq(account.userId, userId), eq(account.providerId, 'credential'))

export function recoveryRoutes(app: FastifyInstance, db: Database, live: Live) {
  const few = { rateLimit: { max: 5, timeWindow: '10 minutes' } }

  /** Makes a new code, and forgets the old one. It is shown once and only its hash is kept. */
  app.post('/api/me/recovery', { config: few }, async (req, reply) => {
    const { password } = recoveryInput.parse(req.body)
    const [own] = await db.select({ hash: account.password }).from(account).where(signIn(req.userId))
    // Otherwise an unlocked computer would be enough to take the account over.
    if (!own?.hash || !(await verifyPassword({ hash: own.hash, password }))) throw new HttpError(403, "That isn't your password.")
    const code = makeCode()
    const row = { hash: hashOf(code).toString('hex'), createdAt: new Date() }
    await db.insert(recovery).values({ userId: req.userId, ...row }).onConflictDoUpdate({ target: recovery.userId, set: row })
    return reply.header('cache-control', 'no-store').send({ code })
  })

  app.post('/api/recover', { config: { public: true, ...few } }, async (req, reply) => {
    const { email, code, password } = recoverInput.parse(req.body)
    // The same answer for an unknown email, so this can't be used to find out who has an account.
    const no = () => new HttpError(400, "That email and recovery code don't match. Check both, and try again.")
    const [found] = await db.select({ id: user.id, name: user.name, email: user.email, hash: recovery.hash }).from(user).innerJoin(recovery, eq(recovery.userId, user.id)).where(eq(user.email, email.toLowerCase()))
    if (!found || !timingSafeEqual(Buffer.from(found.hash, 'hex'), hashOf(code))) throw no()
    const wrong = passwordChecks(password, found).find((c) => !c.ok)
    if (wrong) throw new HttpError(400, wrong.problem)
    const hash = await hashPassword(password)
    await db.transaction(async (tx) => {
      // Deleted first and by its hash, so the same code can't be used twice at once.
      const used = await tx.delete(recovery).where(and(eq(recovery.userId, found.id), eq(recovery.hash, found.hash))).returning()
      if (!used.length) throw no()
      await tx.update(account).set({ password: hash }).where(signIn(found.id))
      await tx.delete(session).where(eq(session.userId, found.id))
    })
    live.disconnectUser(found.id)
    return reply.code(204).send()
  })
}
