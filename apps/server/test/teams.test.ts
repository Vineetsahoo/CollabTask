import { afterAll, beforeAll, expect, it } from 'vitest'
import { startTestServer, type TestServer } from './helpers.ts'

let s: TestServer
beforeAll(async () => void (s = await startTestServer()))
afterAll(() => s.stop())

async function fullTeam() {
  const [owner, admin, member, guest, outsider] = [await s.person('Owner'), await s.person('Admin'), await s.person('Member'), await s.person('Guest'), await s.person('Outsider')]
  const team = await s.makeTeam(owner)
  await s.join(team, owner, admin, 'admin')
  await s.join(team, owner, member)
  await s.join(team, owner, guest, 'guest')
  return { team, owner, admin, member, guest, outsider, url: `/api/teams/${team}` }
}

it('makes the creator the owner', async () => {
  const owner = await s.person('Asha')
  const team = await s.makeTeam(owner, '  Night Owls ')
  expect((await owner.as('GET', '/api/teams')).body).toEqual([{ id: team, name: 'Night Owls', color: '#1F6F54', role: 'owner' }])
})

it('hides a team completely from people outside it', async () => {
  const { url, outsider, member } = await fullTeam()
  const attempts: [string, string, object?][] = [
    ['GET', url], ['PATCH', url, { name: 'Mine now' }], ['DELETE', url],
    ['GET', `${url}/invites`], ['POST', `${url}/invites`, {}],
    ['PATCH', `${url}/members/${member.id}`, { role: 'admin' }], ['DELETE', `${url}/members/${member.id}`],
    ['POST', `${url}/requests/${outsider.id}/approve`, {}],
  ]
  for (const [method, path, body] of attempts) expect((await outsider.as(method, path, body)).status, `${method} ${path}`).toBe(404)
  expect((await outsider.as('GET', '/api/teams/not-an-id')).status).toBe(404)
})

it('keeps admin actions away from members and guests', async () => {
  const { url, member, guest, admin } = await fullTeam()
  for (const person of [member, guest]) {
    expect((await person.as('PATCH', url, { name: 'x' })).status).toBe(403)
    expect((await person.as('PATCH', `${url}/members/${person.id}`, { role: 'admin' })).status).toBe(403)
    expect((await person.as('DELETE', `${url}/members/${admin.id}`)).status).toBe(403)
    expect((await person.as('DELETE', url)).status).toBe(403)
    expect((await person.as('POST', `${url}/invites`, {})).status).toBe(403)
  }
})

it('shows emails to admins only', async () => {
  const { url, member, admin } = await fullTeam()
  expect((await admin.as('GET', url)).body.members[0].email).toContain('@')
  const seen = (await member.as('GET', url)).body
  expect(JSON.stringify(seen)).not.toContain('@')
  expect(seen.members).toHaveLength(4)
})

it('protects the owner, and nobody can be made an owner', async () => {
  const { url, owner, admin } = await fullTeam()
  expect((await admin.as('PATCH', `${url}/members/${owner.id}`, { role: 'guest' })).status).toBe(404)
  expect((await admin.as('DELETE', `${url}/members/${owner.id}`)).status).toBe(404)
  expect((await admin.as('PATCH', `${url}/members/${admin.id}`, { role: 'owner' })).status).toBe(400)
  expect((await admin.as('DELETE', url)).status).toBe(403)
  expect((await owner.as('DELETE', `${url}/members/${owner.id}`)).status).toBe(409)
})

it('lets people leave, and removes access at once', async () => {
  const { url, member, guest, admin } = await fullTeam()
  expect((await member.as('DELETE', `${url}/members/${member.id}`)).status).toBe(204)
  expect((await member.as('GET', url)).status).toBe(404)
  expect((await admin.as('DELETE', `${url}/members/${guest.id}`)).status).toBe(204)
  expect((await guest.as('GET', url)).status).toBe(404)
})

it('ignores fields people may not set', async () => {
  const { url, owner, team } = await fullTeam()
  await owner.as('PATCH', url, { name: 'Renamed', id: '00000000-0000-4000-8000-000000000000' })
  const { body } = await owner.as('GET', url)
  expect(body).toMatchObject({ id: team, name: 'Renamed' })
  expect((await owner.as('PATCH', url, { color: 'url(evil)' })).status).toBe(400)
})

it('deletes the team and everything in it', async () => {
  const { url, owner, admin } = await fullTeam()
  expect((await owner.as('DELETE', url)).status).toBe(204)
  expect((await admin.as('GET', '/api/teams')).body).toEqual([])
})
