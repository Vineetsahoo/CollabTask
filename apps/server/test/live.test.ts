import { io, type Socket } from 'socket.io-client'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { PUBLIC_URL, startTestServer, type TestServer } from './helpers.ts'

let s: TestServer
const open: Socket[] = []
beforeAll(async () => void (s = await startTestServer()))
afterEach(() => open.splice(0).forEach((socket) => socket.close()))
afterAll(() => s.stop())

function connect(cookie: string, origin = PUBLIC_URL) {
  const socket = io(s.address, { transports: ['websocket'], reconnection: false, forceNew: true, extraHeaders: { cookie, origin } })
  open.push(socket)
  return new Promise<Socket>((resolve, reject) => {
    socket.on('connect', () => resolve(socket))
    socket.on('connect_error', reject)
  })
}
const next = (socket: Socket, event: string) => new Promise((resolve) => socket.once(event, resolve))
const settle = () => new Promise((resolve) => setTimeout(resolve, 200))

it('tells the team the moment someone joins, and nobody else', async () => {
  const [owner, friend, stranger] = [await s.person('Asha'), await s.person('Ravi'), await s.person('Stranger')]
  const team = await s.makeTeam(owner)
  const { key } = await s.makeInvite(owner, team)
  const [ownerSocket, friendSocket, strangerSocket] = await Promise.all([owner, friend, stranger].map((p) => connect(p.cookie)))
  const overheard: unknown[] = []
  strangerSocket!.onAny((event) => overheard.push(event))

  const told = Promise.all([next(ownerSocket!, 'team:changed'), next(friendSocket!, 'teams:changed')])
  await friend.as('POST', `/api/invites/${key}/accept`)
  expect((await told)[0]).toBe(team)
  await settle()
  expect(overheard).toEqual([])
})

it('stops sending a team to someone who was removed', async () => {
  const [owner, friend] = [await s.person('Asha'), await s.person('Ravi')]
  const team = await s.makeTeam(owner)
  await s.join(team, owner, friend)
  const socket = await connect(friend.cookie)
  const removed = next(socket, 'teams:changed')
  await owner.as('DELETE', `/api/teams/${team}/members/${friend.id}`)
  await removed
  await settle()
  const heard: unknown[] = []
  socket.onAny((event) => heard.push(event))
  await owner.as('PATCH', `/api/teams/${team}`, { name: 'After Ravi' })
  await settle()
  expect(heard).toEqual([])
})

it('refuses connections without a session or from another site', async () => {
  const owner = await s.person('Asha')
  await expect(connect('')).rejects.toThrow()
  await expect(connect(owner.cookie, 'https://evil.example')).rejects.toThrow()
})
