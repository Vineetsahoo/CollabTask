import { z } from 'zod'

const optional = z.string().trim().transform((v) => v || undefined).optional()

const schema = z.object({
  PUBLIC_URL: z.url().transform((v) => new URL(v).origin),
  DATABASE_URL: z.string().min(1),
  AUTH_SECRET: z.string().min(32, 'must be at least 32 characters. Run `npm run setup`.'),
  GOOGLE_CLIENT_ID: optional,
  GOOGLE_CLIENT_SECRET: optional,
  SMTP_URL: optional,
  EMAIL_FROM: optional,
  TRUST_PROXY: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
})
export type Env = z.infer<typeof schema>

export function loadEnv(source: NodeJS.ProcessEnv): Env {
  const parsed = schema.safeParse(source)
  if (parsed.success) return parsed.data
  const problems = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n')
  throw new Error(`These settings need fixing in .env:\n${problems}`)
}
