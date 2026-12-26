import { randomUUID } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { TERMS_VERSION } from '@collabtask/shared'
import pg from 'pg'
import type { SendPush } from '../src/alerts.ts'
import { buildApp } from '../src/app.ts'
import { openDatabase } from '../src/db.ts'
import { loadEnv } from '../src/env.ts'

const SERVER = process.env.TEST_DATABASE_SERVER ?? 'postgres://collabtask:collabtask@localhost:5433'
export const PUBLIC_URL = 'http://localhost:3000'

async function admin(sql: string) {
  const client = new pg.Client({ connectionString: `${SERVER}/postgres` })
  await client.connect()
  await client.query(sql).finally(() => client.end())
}

/** A complete server with its own empty database, so test files can run side by side. */
export async function startTestServer({ sendPush, limits = false, env = {} }: { sendPush?: SendPush; limits?: boolean; env?: Record<string, string> } = {}) {
  const name = `collabtask_test_${randomUUID().replaceAll('-', '')}`
  await admin(`create database ${name}`)
  const { db, close } = await openDatabase(`${SERVER}/${name}`)
  const app = await buildApp({
    env: loadEnv({ PUBLIC_URL, DATABASE_URL: 'unused', AUTH_SECRET: 'only-for-tests-only-for-tests-only', ...env }),
    db,
    sendPush,
    limits,
  })
  await app.listen({ port: 0, host: '127.0.0.1' })

  async function call(method: string, url: string, { body, cookie, headers = {} }: { body?: unknown; cookie?: string; headers?: Record<string, string> } = {}) {
    const response = await app.inject({
      method: method as 'GET',
      url,
      headers: { origin: PUBLIC_URL, ...(cookie && { cookie }), ...headers },
      ...(body !== undefined && { payload: body as object }),
    })
    const json = response.headers['content-type']?.toString().includes('json') ? response.json() : undefined
    return { status: response.statusCode, body: json, response }
  }

  let count = 0
  async function person(name: string) {
    const email = `person${++count}@example.test`
    const password = 'a-long-test-password'
    const { response, body } = await call('POST', '/api/auth/sign-up/email', { body: { name, email, password, termsVersion: TERMS_VERSION } })
    if (response.statusCode !== 200) throw new Error(`Sign-up failed: ${response.body}`)
    const cookie = response.cookies.map((c) => `${c.name}=${encodeURIComponent(c.value)}`).join('; ')
    const as = (method: string, url: string, data?: unknown) => call(method, url, { cookie, body: data })
    return { id: body.user.id as string, name, email, password, cookie, as }
  }
  type Person = Awaited<ReturnType<typeof person>>

  async function makeTeam(owner: Person, name = 'Night Owls') {
    const { body } = await owner.as('POST', '/api/teams', { name, color: '#c5f82a' })
    return body.id as string
  }
  async function makeInvite(by: Person, teamId: string, options = {}) {
    const { status, body } = await by.as('POST', `/api/teams/${teamId}/invites`, options)
    if (status !== 201) throw new Error(`Invite failed: ${JSON.stringify(body)}`)
    return { ...body, key: body.url.split('/').at(-1) } as { id: string; url: string; code: string; key: string }
  }
  async function join(teamId: string, by: Person, who: Person, role?: string) {
    const { key } = await makeInvite(by, teamId)
    await who.as('POST', `/api/invites/${key}/accept`)
    if (role) await by.as('PATCH', `/api/teams/${teamId}/members/${who.id}`, { role })
  }

  return {
    app, db, call, person, makeTeam, makeInvite, join,
    address: `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`,
    async stop() {
      await app.close()
      await close()
      await admin(`drop database ${name} with (force)`)
    },
  }
}
export type TestServer = Awaited<ReturnType<typeof startTestServer>>
