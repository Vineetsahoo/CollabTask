import { z } from 'zod'

const optional = z.string().trim().transform((v) => v || undefined).optional()

const schema = z.object({
  PUBLIC_URL: z.url().transform((v) => new URL(v).origin),
  DATABASE_URL: z.string().min(1),
  AUTH_SECRET: z.string().min(32, 'must be at least 32 characters. Run `npm run setup`.'),
  OPERATOR_NAME: optional,
  CONTACT_EMAIL: optional.pipe(z.email('must be an email address.').optional()),
  /** Where browsers open the live connection, when it is not the address of the site itself. */
  LIVE_URL: optional.pipe(z.url().optional()),
  /** Sent by the site in front. When set, nothing else may use the API. */
  PROXY_SECRET: optional.pipe(z.string().min(32, 'must be at least 32 characters.').optional()),
  /** A relay for calls between networks that block direct connections. Several addresses can be split by commas. */
  TURN_URL: optional,
  TURN_USERNAME: optional,
  TURN_PASSWORD: optional,
  /** Where faults are reported. The address is not a secret, but it lets anyone send reports, so it stays here. */
  SENTRY_DSN: optional.pipe(z.url().optional()),
  /** Filled in by Render: which version is running. */
  RENDER_GIT_COMMIT: optional,
  PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
})
export type Env = z.infer<typeof schema>

export function loadEnv(source: NodeJS.ProcessEnv): Env {
  const parsed = schema.safeParse(source)
  if (parsed.success) return parsed.data
  const problems = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n')
  throw new Error(`These settings need fixing in .env:\n${problems}`)
}
