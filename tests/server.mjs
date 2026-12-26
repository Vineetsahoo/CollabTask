// Starts the real app on its own empty database. Your development data is never touched.
import pg from 'pg'

const server = process.env.TEST_DATABASE_SERVER ?? 'postgres://collabtask:collabtask@localhost:5433'
const port = process.env.TEST_PORT ?? '3100'
const database = `collabtask_browser_test_${port}`
const client = new pg.Client({ connectionString: `${server}/postgres` })
await client.connect()
await client.query(`drop database if exists ${database} with (force)`)
await client.query(`create database ${database}`)
await client.end()

Object.assign(process.env, {
  PUBLIC_URL: process.env.TEST_URL ?? `http://collabtask.test:${port}`,
  PORT: port,
  DATABASE_URL: `${server}/${database}`,
  AUTH_SECRET: 'only-for-tests-only-for-tests-only',
})
await import('../apps/server/src/index.ts')
