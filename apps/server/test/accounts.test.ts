import { randomUUID } from 'node:crypto'
import { TERMS_VERSION } from '@collabtask/shared'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { user } from '../src/schema.ts'
import { startTestServer, type TestServer } from './helpers.ts'

let s: TestServer
beforeAll(async () => void (s = await startTestServer()))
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

  const signUp = (body: object) => s.call('POST', '/api/auth/sign-up/email', { body: { email: 'new@example.test', name: 'New', password: 'a-long-test-password', termsVersion: TERMS_VERSION, ...body } })
  it.each([
    ['too short', { password: 'only-14-chars!' }, /at least 15/],
    ['too long', { password: 'ab cd ef gh '.repeat(11) }, /128 characters or fewer/],
    ['very common', { password: 'Password-Password-123' }, /guess/],
    ['a run of digits', { password: '1234567890123456' }, /guess/],
    ['the same thing repeated', { password: 'blueblueblueblueblue' }, /repeats/],
    ['mostly their own name', { name: 'Priyanka Raghavan', password: 'priyanka raghavan 1' }, /guess/],
    ['mostly their own email', { email: 'summerfairhelper@example.test', password: 'summerfairhelper!' }, /guess/],
    ['their whole email address', { email: 'ana@example.test', name: 'Ana', password: 'ana@example.test' }, /guess/],
    ['no agreement to the terms', { termsVersion: undefined }, /terms/],
    ['agreement to old terms', { termsVersion: '2020-01-01' }, /terms/],
    ['a blank name', { name: '   ' }, /name/],
    ['a very long organisation', { organization: 'x'.repeat(81) }, /organisation/],
  ])('refuses sign-up with %s, and says why', async (_, body, why) => {
    const { status, body: answer } = await signUp(body)
    expect(status).toBe(400)
    expect(answer.message).toMatch(why)
  })
  it('takes spaces and any language in a password, and keeps the organisation and the agreement', async () => {
    const { status, body } = await signUp({ password: 'नीला आकाश बहुत सुंदर है', organization: '  Hill School  ' })
    expect(status).toBe(200)
    const [row] = await s.db.select().from(user).where(eq(user.id, body.user.id))
    expect(row).toMatchObject({ organization: 'Hill School', termsVersion: TERMS_VERSION, termsAcceptedAt: expect.any(Date) })
    expect((await s.call('POST', '/api/auth/sign-in/email', { body: { email: 'new@example.test', password: 'नीला आकाश बहुत सुंदर है' } })).status).toBe(200)
  })
  it('refuses a wrong password', async () => {
    const mei = await s.person('Mei')
    expect((await s.call('POST', '/api/auth/sign-in/email', { body: { email: mei.email, password: 'not-the-password' } })).status).toBe(401)
  })
  it('has no Google sign-in and no reset by email', async () => {
    expect((await s.call('POST', '/api/auth/sign-in/social', { body: { provider: 'google', callbackURL: '/app' } })).status).toBe(404)
    expect((await s.call('POST', '/api/auth/request-password-reset', { body: { email: 'a@example.test' } })).status).toBe(404)
  })

  it('changes a password with the same rules, and signs the other devices out', async () => {
    const omar = await s.person('Omar')
    const phone = await s.call('POST', '/api/auth/sign-in/email', { body: { email: omar.email, password: omar.password } })
    const phoneCookie = phone.response.cookies.map((c) => `${c.name}=${encodeURIComponent(c.value)}`).join('; ')
    const change = (newPassword: string, currentPassword = omar.password) => omar.as('POST', '/api/auth/change-password', { currentPassword, newPassword, revokeOtherSessions: true })
    expect((await change('short')).body.message).toMatch(/at least 15/)
    expect((await change('a brand new long one', 'wrong-password-here')).status).toBe(400)
    expect((await change('a brand new long one')).status).toBe(200)
    expect((await s.call('GET', '/api/teams', { cookie: phoneCookie })).status).toBe(401)
    expect((await s.call('POST', '/api/auth/sign-in/email', { body: { email: omar.email, password: 'a brand new long one' } })).status).toBe(200)
  })

  it('changes a name and organisation through one checked place', async () => {
    const lena = await s.person('Lena')
    expect((await lena.as('POST', '/api/auth/update-user', { name: 'Sneaky' })).status).toBe(404)
    expect((await lena.as('PATCH', '/api/me', { name: '  ' })).status).toBe(400)
    expect((await lena.as('PATCH', '/api/me', { name: ' Lena K ', organization: 'Hill School' })).status).toBe(204)
    expect((await lena.as('GET', '/api/auth/get-session')).body.user.name).toBe('Lena K')
    expect((await lena.as('GET', '/api/me')).body.organization).toBe('Hill School')
  })

  it('gives people a copy of their own data and nobody else\'s', async () => {
    const [asha, ravi] = [await s.person('Asha'), await s.person('Ravi')]
    const team = await s.makeTeam(asha)
    await s.join(team, asha, ravi)
    const [general] = (await asha.as('GET', `/api/teams/${team}/channels`)).body
    const say = (p: typeof asha, body: string) => p.as('POST', `/api/channels/${general.id}/messages`, { id: randomUUID(), body })
    await say(asha, 'Written by Asha')
    await say(ravi, 'Written by Ravi')
    const { response } = await asha.as('GET', '/api/me/data')
    expect(response.headers['content-disposition']).toContain('attachment')
    expect(response.body).toContain('Written by Asha')
    expect(response.body).toContain(asha.email)
    expect(response.body).not.toContain('Written by Ravi')
    expect(response.body).not.toMatch(/"password"/)
  })

  it('deletes an account only with the password, and not while it owns a team', async () => {
    const [asha, ravi] = [await s.person('Asha'), await s.person('Ravi')]
    const team = await s.makeTeam(asha, 'Kite Club')
    await s.join(team, asha, ravi)
    const [general] = (await asha.as('GET', `/api/teams/${team}/channels`)).body
    await ravi.as('POST', `/api/channels/${general.id}/messages`, { id: randomUUID(), body: 'I was here' })
    const leave = (p: typeof asha, password?: string) => p.as('POST', '/api/auth/delete-user', { ...(password && { password }) })
    expect((await leave(ravi)).status).toBe(400)
    expect((await leave(ravi, 'not-the-password')).status).toBe(400)
    expect((await leave(asha, asha.password)).body.message).toMatch(/Kite Club/)
    expect((await leave(ravi, ravi.password)).status).toBe(200)
    expect((await ravi.as('GET', '/api/teams')).status).toBe(401)
    const { messages } = (await asha.as('GET', `/api/channels/${general.id}/messages`)).body
    expect(messages.at(-1)).toMatchObject({ body: 'I was here', author: null, kind: 'text' })
    expect(await s.db.select().from(user).where(eq(user.id, ravi.id))).toEqual([])
  })
})

describe('requests', () => {
  it('needs a session for everything that is not public', async () => {
    expect((await s.call('GET', '/api/teams')).status).toBe(401)
    expect((await s.call('POST', '/api/teams', { body: { name: 'x', color: '#c5f82a' } })).status).toBe(401)
    expect((await s.call('GET', '/api/config')).body).toEqual({ termsVersion: TERMS_VERSION, localOnly: true, liveUrl: null, operator: null, contact: null, pushKey: expect.any(String) })
  })

  it('refuses changes sent from another site', async () => {
    const kai = await s.person('Kai')
    const { status } = await s.call('POST', '/api/teams', { cookie: kai.cookie, body: { name: 'x', color: '#c5f82a' }, headers: { origin: 'https://evil.example' } })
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
  for (let i = 0; i < 20; i++) {
    signIns.push((await limited.call('POST', '/api/auth/sign-in/email', { body: { email: 'a@example.test', password: 'wrong-password' }, headers: fake(i) })).status)
  }
  await limited.stop()
  expect(statuses[0]).toBe(404)
  expect(statuses.at(-1)).toBe(429)
  expect(signIns.at(-1)).toBe(429)
})

describe('getting back in without a password', () => {
  const NEW = 'a completely new password'
  const recover = (body: object) => s.call('POST', '/api/recover', { body })
  it('works once with the saved code, and signs every device out', async () => {
    const ana = await s.person('Ana')
    expect((await ana.as('GET', '/api/me')).body.recoveryMadeAt).toBeNull()
    expect((await ana.as('POST', '/api/me/recovery', { password: 'not-the-password' })).status).toBe(403)
    const old = (await ana.as('POST', '/api/me/recovery', { password: ana.password })).body.code
    const { code } = (await ana.as('POST', '/api/me/recovery', { password: ana.password })).body
    expect(code).toMatch(/^([2-9A-Z]{5}-){4}[2-9A-Z]{5}$/)
    expect((await ana.as('GET', '/api/me')).body.recoveryMadeAt).toEqual(expect.any(String))
    const { rows } = await s.db.execute<{ hash: string }>(`select hash from recovery where user_id = '${ana.id}'`)
    expect(rows[0]!.hash).not.toContain(code)

    expect((await recover({ email: ana.email, code: old, password: NEW })).status).toBe(400)
    expect((await recover({ email: ana.email, code, password: 'short' })).body.message).toMatch(/at least 15/)
    // Typed back from paper: small letters, and spaces for the dashes.
    expect((await recover({ email: ana.email.toUpperCase(), code: code.toLowerCase().replaceAll('-', ' '), password: NEW })).status).toBe(204)
    expect((await ana.as('GET', '/api/teams')).status).toBe(401)
    expect((await s.call('POST', '/api/auth/sign-in/email', { body: { email: ana.email, password: NEW } })).status).toBe(200)
    expect((await s.call('POST', '/api/auth/sign-in/email', { body: { email: ana.email, password: ana.password } })).status).toBe(401)
    expect((await recover({ email: ana.email, code, password: NEW })).status).toBe(400)
  })
  it('never says whether an email has an account', async () => {
    const ben = await s.person('Ben')
    const { code } = (await ben.as('POST', '/api/me/recovery', { password: ben.password })).body
    const answers = [await recover({ email: ben.email, code: 'AAAAA-AAAAA', password: NEW }), await recover({ email: 'nobody@example.test', code, password: NEW })]
    expect(answers[0]!.status).toBe(400)
    expect(answers[1]!.body).toEqual(answers[0]!.body)
  })
})

it('behind another site, only takes requests that came through it', async () => {
  const PROXY_SECRET = 'only-for-tests-only-for-tests-only'
  const front = await startTestServer({ env: { PROXY_SECRET, LIVE_URL: 'https://live.example.test' } })
  try {
    expect((await front.call('GET', '/api/config')).status).toBe(403)
    expect((await front.call('GET', '/api/config', { headers: { 'x-proxy-secret': 'wrong' } })).status).toBe(403)
    expect((await front.call('GET', '/api/config', { headers: { 'x-proxy-secret': PROXY_SECRET } })).body.liveUrl).toBe('https://live.example.test')
    expect((await front.call('GET', '/api/health')).status).toBe(200)
  } finally { await front.stop() }
})

it.each([[true, 200], [false, 429]])('counts tries per visitor behind Vercel, and ignores that header anywhere else (%s)', async (behind, last) => {
  const PROXY_SECRET = 'only-for-tests-only-for-tests-only'
  const s2 = await startTestServer({ limits: true, env: behind ? { PROXY_SECRET } : {} })
  try {
    let status = 0
    for (let i = 1; i <= 41; i++) {
      const headers = { 'x-proxy-secret': PROXY_SECRET, 'x-vercel-forwarded-for': `10.0.0.${i}` }
      status = (await s2.call('POST', '/api/auth/sign-up/email', { headers, body: { name: 'Vee', email: `v${i}@example.test`, password: 'a-long-test-password', termsVersion: TERMS_VERSION } })).status
    }
    expect(status).toBe(last)
  } finally { await s2.stop() }
})
