// Starts the real app on its own empty database. Your development data is never touched.
import pg from 'pg'

const server = process.env.TEST_DATABASE_SERVER ?? 'postgres://collabtask:collabtask@localhost:5433'
const client = new pg.Client({ connectionString: `${server}/postgres` })
await client.connect()
await client.query('drop database if exists collabtask_browser_test with (force)')
await client.query('create database collabtask_browser_test')
await client.end()

Object.assign(process.env, {
  PUBLIC_URL: 'http://localhost:3100',
  PORT: '3100',
  DATABASE_URL: `${server}/collabtask_browser_test`,
  AUTH_SECRET: 'only-for-tests-only-for-tests-only',
})
await import('../apps/server/src/index.ts')
