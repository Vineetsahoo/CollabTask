import { PASSWORD_MAX, PASSWORD_MIN, passwordChecks, TERMS_VERSION } from '@collabtask/shared'
import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api'
import { and, eq } from 'drizzle-orm'
import type { Database } from './db.ts'
import type { Env } from './env.ts'
import * as schema from './schema.ts'

interface Options {
  env: Env
  db: Database
  /** Closes someone's live connections, after their password changed or their account went. */
  disconnect: (userId: string) => void
  rateLimit: boolean
}
const refuse = (message: string): never => { throw new APIError('BAD_REQUEST', { message }) }

/** People who already have a shorter password can keep signing in. The rules are for new ones. */
function checkPassword(password: unknown, about: { name?: string; email?: string }) {
  if (typeof password !== 'string') return refuse('Choose a password.')
  const wrong = passwordChecks(password, about).find((c) => !c.ok)
  if (wrong) refuse(wrong.problem)
}

export function createAuth({ env, db, disconnect, rateLimit }: Options) {
  return betterAuth({
    appName: 'CollabTask',
    baseURL: env.PUBLIC_URL,
    trustedOrigins: [env.PUBLIC_URL],
    secret: env.AUTH_SECRET,
    database: drizzleAdapter(db, { provider: 'pg', schema, transaction: true }),
    emailAndPassword: { enabled: true, minPasswordLength: PASSWORD_MIN, maxPasswordLength: PASSWORD_MAX },
    // Names and everything else about a person are changed through /api/me, which checks them.
    disabledPaths: ['/update-user', '/change-email', '/request-password-reset', '/reset-password'],
    user: {
      additionalFields: {
        organization: { type: 'string', required: false, input: true },
        termsVersion: { type: 'string', required: false, input: true },
        // Listed so the library saves it. Nobody can send it in.
        termsAcceptedAt: { type: 'date', required: false, input: false },
      },
      deleteUser: {
        enabled: true,
        beforeDelete: async (user) => {
          const owned = await db.select({ name: schema.team.name }).from(schema.teamMember).innerJoin(schema.team, eq(schema.team.id, schema.teamMember.teamId))
            .where(and(eq(schema.teamMember.userId, user.id), eq(schema.teamMember.role, 'owner')))
          if (owned.length) refuse(`You own ${owned.map((t) => t.name).join(' and ')}. Delete that team first, because it can't be left without an owner.`)
        },
        afterDelete: async (user) => disconnect(user.id),
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === '/sign-up/email') {
          const { name, email, password, organization, termsVersion } = ctx.body ?? {}
          if (typeof name !== 'string' || !name.trim() || name.trim().length > 80) refuse('Use a name of 1 to 80 characters.')
          if (organization !== undefined && (typeof organization !== 'string' || organization.trim().length > 80)) refuse('Use 80 characters or fewer for the organisation.')
          checkPassword(password, { name, email: typeof email === 'string' ? email : '' })
          if (termsVersion !== TERMS_VERSION) refuse('Please read and accept the terms and the privacy policy first.')
        }
        if (ctx.path === '/change-password') {
          const session = await getSessionFromCtx(ctx)
          if (session) checkPassword(ctx.body?.newPassword, session.user)
        }
        // Without this, a fresh sign-in alone would be enough to delete everything.
        if (ctx.path === '/delete-user' && !ctx.body?.password) refuse('Enter your password to delete your account.')
      }),
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== '/change-password' || ctx.context.returned instanceof APIError) return
        const session = ctx.context.session ?? ctx.context.newSession
        if (session) disconnect(session.user.id)
      }),
    },
    databaseHooks: {
      user: {
        create: {
          before: async (data) => ({
            data: { ...data, name: data.name.trim(), organization: String(data.organization ?? '').trim() || null, termsAcceptedAt: new Date() },
          }),
        },
      },
    },
    // Counted for each internet address, and a whole class or office can share one. The library's own limit of
    // 3 in 10 seconds would turn most of them away. Signing in keeps the same speed over a minute, but allows a rush.
    rateLimit: { enabled: rateLimit, customRules: { '/sign-up/email': { window: 3600, max: 40 }, '/sign-in/email': { window: 60, max: 18 }, '/delete-user': { window: 60, max: 5 } } },
    // app.ts always sets the x-client-ip header itself, so a visitor cannot fake their address.
    advanced: {
      ipAddress: { ipAddressHeaders: ['x-client-ip'] },
      // Stated because the library silently turns these checks off when it detects a test run.
      disableOriginCheck: false,
      disableCSRFCheck: false,
    },
    telemetry: { enabled: false },
  })
}
export type Auth = ReturnType<typeof createAuth>
