import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { user } from '../src/schema.ts'
import { startTestServer, type TestServer } from './helpers.ts'

const mail: { to: string; subject: string; text: string }[] = []
let s: TestServer
beforeAll(async () => {
  s = await startTestServer({
    sendEmail: async (m) => void mail.push(m),
    env: { GOOGLE_CLIENT_ID: 'test-id', GOOGLE_CLIENT_SECRET: 'test-secret' },
  })
})
afterAll(() => s.stop())

describe('accounts', () => {
  it('signs up, signs out and signs back in', async () => {
    const asha = await s.person('  Asha  ')
    expect((await asha.as('GET', '/api/auth/get-session')).body.user.name).toBe('Asha')
    await asha.as('POST', '/api/auth/sign-out', {})
    expect((await asha.as('GET', '/api/teams')).status).toBe(401)
    const again = await s.call('POST', '/api/auth/sign-in/email', { body: { email: asha.email, password: asha.password } })
    expect(again.status).toBe(200)
    expect(again.response.headers['set-cookie']?.toString()).toMatch(/HttpOnly.*SameSite=Lax/i)
  })

  it('stores a hash, never the password', async () => {
    const ravi = await s.person('Ravi')
    const { rows } = await s.db.execute<{ password: string }>(`select password from account where user_id = '${ravi.id}'`)
    expect(rows[0]!.password).not.toContain(ravi.password)
  })

  it('refuses short passwords, blank names and wrong passwords', async () => {
    const signUp = (body: object) => s.call('POST', '/api/auth/sign-up/email', { body: { email: 'new@example.test', name: 'New', password: 'a-long-test-password', ...body } })
    expect((await signUp({ password: 'short' })).status).toBe(400)
    expect((await signUp({ name: '   ' })).status).toBe(400)
    const mei = await s.person('Mei')
    expect((await s.call('POST', '/api/auth/sign-in/email', { body: { email: mei.email, password: 'not-the-password' } })).status).toBe(401)
  })

  it('resets a password by email and ends old sessions', async () => {
    const omar = await s.person('Omar')
    mail.length = 0
    await s.call('POST', '/api/auth/request-password-reset', { body: { email: omar.email, redirectTo: '/reset' } })
    const token = mail.find((m) => m.to === omar.email)!.text.match(/reset-password\/([^?\s]+)/)![1]
    const reset = await s.call('POST', '/api/auth/reset-password', { body: { newPassword: 'a-brand-new-password', token } })
    expect(reset.status).toBe(200)
    expect((await omar.as('GET', '/api/teams')).status).toBe(401)
  })

  it('answers a reset request the same way for an unknown email', async () => {
    const lena = await s.person('Lena')
    const ask = (email: string) => s.call('POST', '/api/auth/request-password-reset', { body: { email, redirectTo: '/reset' } })
    expect((await ask('nobody@example.test')).body).toEqual((await ask(lena.email)).body)
  })

  it('sends people to Google with our own return address', async () => {
    const { body } = await s.call('POST', '/api/auth/sign-in/social', { body: { provider: 'google', callbackURL: '/app' } })
    const url = new URL(body.url)
    expect(url.hostname).toBe('accounts.google.com')
    expect(url.searchParams.get('redirect_uri')).toBe('http://localhost:3000/api/auth/callback/google')
  })

  it('will not return people to another site after sign-in', async () => {
    const { status } = await s.call('POST', '/api/auth/sign-in/social', { body: { provider: 'google', callbackURL: 'https://evil.example' } })
    expect(status).toBe(403)
  })

  it('does not let someone mark their own email as verified', async () => {
    const zed = await s.person('Zed')
    await zed.as('POST', '/api/auth/update-user', { name: 'Zed', emailVerified: true })
    const [row] = await s.db.select().from(user).where(eq(user.id, zed.id))
    expect(row!.emailVerified).toBe(false)
  })
})

describe('requests', () => {
  it('needs a session for everything that is not public', async () => {
    expect((await s.call('GET', '/api/teams')).status).toBe(401)
    expect((await s.call('POST', '/api/teams', { body: { name: 'x', color: '#1F6F54' } })).status).toBe(401)
    expect((await s.call('GET', '/api/config')).body).toEqual({ google: true, email: true, localOnly: true })
  })

  it('refuses changes sent from another site', async () => {
    const kai = await s.person('Kai')
    const { status } = await s.call('POST', '/api/teams', { cookie: kai.cookie, body: { name: 'x', color: '#1F6F54' }, headers: { origin: 'https://evil.example' } })
    expect(status).toBe(403)
  })
})

it.each([0, 1])('limits repeated guesses, with %i proxies in front', async (hops) => {
  const limited = await startTestServer({ limits: true, env: { PROXY_HOPS: String(hops) } })
  // With a proxy, only the last address is one it added. Earlier ones come from the visitor.
  const fake = (i: number) => ({ 'x-client-ip': `10.0.0.${i}`, 'x-forwarded-for': `10.0.0.${i}, 203.0.113.7` })
  const statuses = []
  for (let i = 0; i < 22; i++) statuses.push((await limited.call('GET', '/api/invites/AAAABBBB', { headers: fake(i) })).status)
  const signIns = []
  for (let i = 0; i < 5; i++) {
    signIns.push((await limited.call('POST', '/api/auth/sign-in/email', { body: { email: 'a@example.test', password: 'wrong-password' }, headers: fake(i) })).status)
  }
  await limited.stop()
  expect(statuses[0]).toBe(404)
  expect(statuses.at(-1)).toBe(429)
  expect(signIns.at(-1)).toBe(429)
})
