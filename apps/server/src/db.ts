import { fileURLToPath } from 'node:url'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import * as schema from './schema.ts'

export async function openDatabase(url: string) {
  const pool = new pg.Pool({ connectionString: url })
  // Without this, a dropped idle connection would stop the whole server.
  pool.on('error', (error) => console.error('Database connection lost:', error.message))
  const db = drizzle(pool, { schema })
  await migrate(db, { migrationsFolder: fileURLToPath(new URL('../migrations', import.meta.url)) })
  return { db, close: () => pool.end() }
}
export type Database = Awaited<ReturnType<typeof openDatabase>>['db']
