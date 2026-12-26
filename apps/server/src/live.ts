import type { Server as HttpServer } from 'node:http'
import { fromNodeHeaders } from 'better-auth/node'
import { eq } from 'drizzle-orm'
import { Server } from 'socket.io'
import type { Auth } from './auth.ts'
import type { Database } from './db.ts'
import { teamMember } from './schema.ts'

const teamRoom = (id: string) => `team:${id}`
const userRoom = (id: string) => `user:${id}`

/**
 * Tells open pages that something changed. Events carry no data: the page asks the normal,
 * permission-checked API again, so a live event can never leak what someone may not see.
 */
export function createLive(httpServer: HttpServer, publicUrl: string) {
  const io = new Server(httpServer, {
    serveClient: false,
    maxHttpBufferSize: 100_000,
    // Browsers let any site open a WebSocket with your cookies, so check who is asking.
    allowRequest: (req, done) => done(null, req.headers.origin === undefined || req.headers.origin === publicUrl),
  })

  return {
    io,
    start(auth: Auth, db: Database) {
      io.use(async (socket, next) => {
        try {
          const session = await auth.api.getSession({ headers: fromNodeHeaders(socket.request.headers) })
          if (!session) return next(new Error('Please sign in.'))
          socket.data.userId = session.user.id
          await socket.join(userRoom(session.user.id))
          const teams = await db.select({ id: teamMember.teamId }).from(teamMember).where(eq(teamMember.userId, session.user.id))
          await socket.join(teams.map((t) => teamRoom(t.id)))
          next()
        } catch (error) {
          console.error('Live connection failed:', error)
          next(new Error('Could not connect.'))
        }
      })
    },
    teamChanged: (teamId: string) => void io.to(teamRoom(teamId)).emit('team:changed', teamId),
    joined(teamId: string, userId: string) {
      io.in(userRoom(userId)).socketsJoin(teamRoom(teamId))
      io.to(userRoom(userId)).emit('teams:changed')
      this.teamChanged(teamId)
    },
    left(teamId: string, userId: string) {
      io.in(userRoom(userId)).socketsLeave(teamRoom(teamId))
      io.to(userRoom(userId)).emit('teams:changed')
      this.teamChanged(teamId)
    },
    teamDeleted(teamId: string) {
      io.to(teamRoom(teamId)).emit('teams:changed')
      io.in(teamRoom(teamId)).socketsLeave(teamRoom(teamId))
    },
    disconnectUser: (userId: string) => void io.in(userRoom(userId)).disconnectSockets(true),
  }
}
export type Live = ReturnType<typeof createLive>
