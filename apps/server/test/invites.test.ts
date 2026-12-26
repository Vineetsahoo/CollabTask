import jsQRModule from 'jsqr'
import { eq } from 'drizzle-orm'
import { PNG } from 'pngjs'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { invite } from '../src/schema.ts'
import { startTestServer, type TestServer } from './helpers.ts'

// jsqr is an older package, so its function may arrive one level down.
const jsQR = ((jsQRModule as { default?: unknown }).default ?? jsQRModule) as typeof import('jsqr').default

let s: TestServer
beforeAll(async () => void (s = await startTestServer()))
afterAll(() => s.stop())

async function setup() {
  const owner = await s.person('Asha')
  const friend = await s.person('Ravi')
  const team = await s.makeTeam(owner)
  return { owner, friend, team, url: `/api/teams/${team}` }
}
const accept = (who: Awaited<ReturnType<TestServer['person']>>, key: string) => who.as('POST', `/api/invites/${key}/accept`)

it('makes a QR code that scans to the invite link', async () => {
  const { owner, team, url } = await setup()
  const made = await s.makeInvite(owner, team)
  const { response } = await owner.as('GET', `${url}/invites/${made.id}/qr.png`)
  const { data, width, height } = PNG.sync.read(response.rawPayload)
  expect(jsQR(new Uint8ClampedArray(data), width, height)?.data).toBe(made.url)
})

it('shows who invited you before you sign in, and nothing private', async () => {
  const { owner, team } = await setup()
  const { key } = await s.makeInvite(owner, team)
  expect((await s.call('GET', `/api/invites/${key}`)).body).toEqual({
    channelName: null,
    teamName: 'Night Owls', teamColor: '#c5f82a', inviterName: 'Asha', needsApproval: false, status: 'active',
  })
  expect((await s.call('POST', `/api/invites/${key}/accept`)).status).toBe(401)
})

it('joins by link or by code, typed any way', async () => {
  const { owner, friend, team } = await setup()
  const { code } = await s.makeInvite(owner, team)
  expect(code).toMatch(/^[A-HJKMNP-Z2-9]{8}$/)
  const typed = `${code.slice(0, 4).toLowerCase()}-${code.slice(4)}`
  expect((await accept(friend, typed)).body).toEqual({ result: 'joined', teamId: team, channelId: null })
  expect((await accept(friend, code)).body.result).toBe('already-member')
  expect((await owner.as('GET', `/api/teams/${team}/invites`)).body[0].uses).toBe(1)
})

it('refuses cancelled, expired and unknown invites', async () => {
  const { owner, friend, team, url } = await setup()
  const cancelled = await s.makeInvite(owner, team)
  await owner.as('DELETE', `${url}/invites/${cancelled.id}`)
  const refused = await accept(friend, cancelled.key)
  expect(refused.status).toBe(410)
  expect(refused.body.message).toBe('This invite was cancelled. Ask Asha for a new one.')

  const expired = await s.makeInvite(owner, team)
  await s.db.update(invite).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(invite.id, expired.id))
  expect((await accept(friend, expired.key)).status).toBe(410)
  expect((await s.call('GET', `/api/invites/${expired.key}`)).body.status).toBe('expired')
  expect((await accept(friend, 'nothing-here')).status).toBe(404)
  expect((await friend.as('GET', '/api/teams')).body).toEqual([])
})

it('gives the last place to only one of several people joining at once', async () => {
  const { owner, team } = await setup()
  const { key } = await s.makeInvite(owner, team, { maxUses: 1 })
  const people = await Promise.all(['A', 'B', 'C', 'D', 'E'].map((n) => s.person(n)))
  const results = await Promise.all(people.map((p) => accept(p, key)))
  expect(results.map((r) => r.status).sort()).toEqual([200, 410, 410, 410, 410])
})

it('counts one person once, even if they tap twice', async () => {
  const { owner, friend, team, url } = await setup()
  const { key } = await s.makeInvite(owner, team)
  const results = await Promise.all([accept(friend, key), accept(friend, key), accept(friend, key)])
  expect(results.map((r) => r.body.result).sort()).toEqual(['already-member', 'already-member', 'joined'])
  expect((await owner.as('GET', `${url}/invites`)).body[0].uses).toBe(1)
})

it('holds people for approval when asked to', async () => {
  const { owner, friend, team, url } = await setup()
  const { key } = await s.makeInvite(owner, team, { needsApproval: true, role: 'guest' })
  expect((await accept(friend, key)).body.result).toBe('waiting')
  expect((await friend.as('GET', url)).status).toBe(404)
  expect((await friend.as('POST', `${url}/requests/${friend.id}/approve`)).status).toBe(404)
  expect((await owner.as('GET', url)).body.requests).toMatchObject([{ userId: friend.id, name: 'Ravi', role: 'guest' }])
  expect((await owner.as('POST', `${url}/requests/${friend.id}/approve`)).status).toBe(204)
  expect((await friend.as('GET', url)).body).toMatchObject({ role: 'guest', requests: [] })

  const other = await s.person('Mei')
  await accept(other, key)
  await owner.as('DELETE', `${url}/requests/${other.id}`)
  expect((await other.as('GET', url)).status).toBe(404)
})

it('never grants more than Member', async () => {
  const { owner, url } = await setup()
  for (const role of ['admin', 'owner']) expect((await owner.as('POST', `${url}/invites`, { role })).status).toBe(400)
})

it('lets members invite only when allowed, and only see their own invites', async () => {
  const { owner, friend, team, url } = await setup()
  await s.join(team, owner, friend)
  expect((await friend.as('POST', `${url}/invites`, {})).status).toBe(403)
  await owner.as('PATCH', url, { membersCanInvite: true })
  const mine = await s.makeInvite(friend, team)
  const owners = await s.makeInvite(owner, team)
  expect((await friend.as('GET', `${url}/invites`)).body.map((i: { id: string }) => i.id)).toEqual([mine.id])
  expect((await friend.as('DELETE', `${url}/invites/${owners.id}`)).status).toBe(404)
  expect((await friend.as('GET', `${url}/invites/${owners.id}/qr.png`)).status).toBe(404)
})

it('stops an invite working when its maker leaves or loses permission', async () => {
  const { owner, friend, team, url } = await setup()
  await s.join(team, owner, friend, 'admin')
  const { key } = await s.makeInvite(friend, team)
  const late = await s.person('Late')
  await owner.as('PATCH', `${url}/members/${friend.id}`, { role: 'member' })
  expect((await accept(late, key)).status).toBe(410)
  await owner.as('DELETE', `${url}/members/${friend.id}`)
  // The removed person can't use their own invite to get back in.
  expect((await accept(friend, key)).status).toBe(410)
})

it("cannot manage another team's invites through your own team", async () => {
  const a = await setup()
  const b = await setup()
  const theirs = await s.makeInvite(b.owner, b.team)
  expect((await a.owner.as('DELETE', `${a.url}/invites/${theirs.id}`)).status).toBe(404)
  expect((await a.owner.as('GET', `${a.url}/invites/${theirs.id}/qr.png`)).status).toBe(404)
})
