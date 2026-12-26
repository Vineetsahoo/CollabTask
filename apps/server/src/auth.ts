import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { APIError } from 'better-auth/api'
import type { Database } from './db.ts'
import type { SendEmail } from './email.ts'
import type { Env } from './env.ts'
import * as schema from './schema.ts'

interface Options {
  env: Env
  db: Database
  sendEmail: SendEmail | undefined
  onPasswordReset: (userId: string) => void
  rateLimit: boolean
}

function cleanName(name: string) {
  const clean = name.trim()
  if (!clean || clean.length > 80) throw new APIError('BAD_REQUEST', { message: 'Use a name of 1 to 80 characters.' })
  return clean
}

export function createAuth({ env, db, sendEmail, onPasswordReset, rateLimit }: Options) {
  const google = env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
    ? { google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET } }
    : {}
  // Not awaited: waiting would reveal, by how long it takes, whether an account exists.
  const send = (mail: Parameters<SendEmail>[0]) => {
    sendEmail?.(mail).catch((error: Error) => console.error('Could not send an email:', error.message))
  }

  return betterAuth({
    appName: 'CollabTask',
    baseURL: env.PUBLIC_URL,
    trustedOrigins: [env.PUBLIC_URL],
    secret: env.AUTH_SECRET,
    database: drizzleAdapter(db, { provider: 'pg', schema, transaction: true }),
    // Google joins an existing account only when that account's email is verified. This is the
    // library default. Do not add Google to `trustedProviders`: it would weaken the check.
    socialProviders: google,
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 10,
      revokeSessionsOnPasswordReset: true,
      onPasswordReset: async ({ user }) => onPasswordReset(user.id),
      sendResetPassword: sendEmail && (async ({ user, url }) =>
        send({
          to: user.email,
          subject: 'Reset your CollabTask password',
          text: `Choose a new password here:\n\n${url}\n\nIf you didn't ask for this, you can ignore this email.`,
        })),
    },
    emailVerification: sendEmail && {
      sendOnSignUp: true,
      sendVerificationEmail: async ({ user, url }) =>
        send({ to: user.email, subject: 'Confirm your email for CollabTask', text: `Confirm this is your email:\n\n${url}` }),
    },
    databaseHooks: {
      user: {
        create: { before: async (data) => ({ data: { ...data, name: cleanName(data.name) } }) },
        update: { before: async (data) => ({ data: data.name === undefined ? data : { ...data, name: cleanName(data.name) } }) },
      },
    },
    rateLimit: { enabled: rateLimit },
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
