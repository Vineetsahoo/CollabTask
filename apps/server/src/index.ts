import { parseArgs } from 'node:util'
import { buildApp } from './app.ts'
import { openDatabase } from './db.ts'
import { createMailer } from './email.ts'
import { loadEnv } from './env.ts'

const { values } = parseArgs({ options: { port: { type: 'string' } } })
const port = Number(values.port ?? process.env.PORT ?? 3000)

const env = loadEnv(process.env)
const { db, close } = await openDatabase(env.DATABASE_URL)
const app = await buildApp({ env, db, sendEmail: createMailer(env) })
await app.listen({ port, host: '0.0.0.0' })
console.log(`CollabTask is running. Open ${env.PUBLIC_URL}`)

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await app.close()
    await close()
    process.exit(0)
  })
}
