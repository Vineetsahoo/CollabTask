import { randomBytes } from 'node:crypto'
import type { Server as HttpServer } from 'node:http'
import { fromNodeHeaders } from 'better-auth/node'
import { and, eq, inArray, isNotNull, lt, ne, or, sql } from 'drizzle-orm'
import { Server } from 'socket.io'
import { requireChannel } from './access.ts'
import type { Alert } from './alerts.ts'
import type { Auth } from './auth.ts'
import type { Database } from './db.ts'
import { channel, channelMember, project, projectGuest, teamMember, user } from './schema.ts'

const teamRoom = (id: string) => `team:${id}`
const userRoom = (id: string) => `user:${id}`

/** Collects who needs to hear about a change while it is being saved. */
export class Tell {
  teams = new Set<string>()
  channels = new Set<string>()
  projects = new Set<string>()
  notices = new Set<string>()
  /** Someone's own access changed, so their page should ask for everything again. */
  people = new Set<string>()
  /** Sent to phones and computers that allow it, after everything is saved. */
  alerts: Alert[] = []
  /** Something was saved that has to happen at this time. */
  due: Date[] = []
}
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]

/**
 * Tells open pages that something changed. Events carry no content: the page asks the normal,
 * permission-checked API again, so a live event can never leak what someone may not see.
 */
export function createLive(httpServer: HttpServer, publicUrl: string, db: Database, deliver?: (alerts: Alert[]) => Promise<void>) {
  const io = new Server(httpServer, {
    serveClient: false,
    maxHttpBufferSize: 100_000,
    // Browsers let any site open a WebSocket with your cookies, so check who is asking.
    allowRequest: (req, done) => done(null, req.headers.origin === undefined || req.headers.origin === publicUrl),
  })
  // shortcut: online status lives in this one process, use a shared store before running several.
  const online = new Map<string, number>()
  const tickets = new Map<string, { userId: string; until: number }>()
  /** Set by the clock once it runs. */
  let wake: (at: Date) => void = () => {}
  const toPeople = (userIds: string[]) => io.to(userIds.map(userRoom))

  const channelPeople = async (id: string) =>
    (await db
      .select({ id: channelMember.userId })
      .from(channelMember)
      .innerJoin(channel, eq(channel.id, channelMember.channelId))
      .innerJoin(teamMember, and(eq(teamMember.teamId, channel.teamId), eq(teamMember.userId, channelMember.userId)))
      .where(eq(channelMember.channelId, id))).map((p) => p.id)

  async function announce(tell: Tell) {
    for (const id of tell.teams) io.to(teamRoom(id)).emit('team:changed', id)
    if (tell.people.size) toPeople([...tell.people]).emit('you:changed')
    if (tell.notices.size) toPeople([...tell.notices]).emit('notices:changed')
    for (const id of tell.channels) {
      const people = await channelPeople(id)
      if (people.length) toPeople(people).emit('channel:changed', id)
    }
    if (tell.projects.size) {
      const seen = await db
        .select({ projectId: project.id, userId: teamMember.userId })
        .from(project)
        .innerJoin(teamMember, eq(teamMember.teamId, project.teamId))
        .leftJoin(projectGuest, and(eq(projectGuest.projectId, project.id), eq(projectGuest.userId, teamMember.userId)))
        .where(and(inArray(project.id, [...tell.projects]), or(ne(teamMember.role, 'guest'), isNotNull(projectGuest.userId))))
      for (const id of tell.projects) {
        const people = seen.filter((s) => s.projectId === id).map((s) => s.userId)
        if (people.length) toPeople(people).emit('project:changed', id)
      }
    }
  }

  async function presence(userId: string) {
    const teams = await db.select({ id: teamMember.teamId }).from(teamMember).where(eq(teamMember.userId, userId))
    for (const t of teams) io.to(teamRoom(t.id)).emit('presence', t.id)
  }

  /** Four hours without the app open counts as away, and is worth a summary on return. */
  const cameBack = (userId: string) => db.update(user).set({ awayFrom: sql`${user.lastSeenAt}`, lastSeenAt: new Date() })
    .where(and(eq(user.id, userId), lt(user.lastSeenAt, new Date(Date.now() - 4 * 3_600_000))))

  /** Works once, and only for a few seconds. */
  const redeem = (ticket: unknown) => {
    const found = tickets.get(String(ticket))
    tickets.delete(String(ticket))
    return found && found.until > Date.now() ? found.userId : undefined
  }

  return {
    io,
    ticket(userId: string) {
      for (const [key, t] of tickets) if (t.until < Date.now()) tickets.delete(key)
      const ticket = randomBytes(32).toString('base64url')
      tickets.set(ticket, { userId, until: Date.now() + 30_000 })
      return ticket
    },
    isOnline: (userId: string) => online.has(userId),
    onlineNow: () => [...online.keys()],
    onDue: (listener: (at: Date) => void) => { wake = listener },

    /** Saves first, then announces. If saving fails, nobody is told anything. */
    async save<T>(change: (tx: Tx, tell: Tell) => Promise<T>): Promise<T> {
      const tell = new Tell()
      const result = await db.transaction((tx) => change(tx, tell))
      // A task may now be due. Looked at once, a little later, so a burst of changes costs one look.
      if (tell.projects.size) tell.due.push(new Date(Date.now() + 15 * 60_000))
      tell.due.forEach((at) => wake(at))
      // The change is already safe, so a failed announcement must not look like a failed save.
      await announce(tell).catch((error) => console.error('Could not announce a change:', error))
      // Not waited for: a slow alert service must not slow down sending a message.
      if (tell.alerts.length) void deliver?.(tell.alerts).catch((error) => console.error('Could not send alerts:', error.message))
      return result
    },

    start(auth: Auth) {
      io.use(async (socket, next) => {
        try {
          const { ticket } = socket.handshake.auth
          const userId = ticket ? redeem(ticket) : (await auth.api.getSession({ headers: fromNodeHeaders(socket.request.headers) }))?.user.id
          if (!userId) return next(new Error('Please sign in.'))
          socket.data.userId = userId
          await socket.join(userRoom(userId))
          const teams = await db.select({ id: teamMember.teamId }).from(teamMember).where(eq(teamMember.userId, userId))
          await socket.join(teams.map((t) => teamRoom(t.id)))
          next()
        } catch (error) {
          console.error('Live connection failed:', error)
          next(new Error('Could not connect.'))
        }
      })
      io.on('connection', (socket) => {
        const me: string = socket.data.userId
        const quietly = (work: Promise<unknown>) => void work.catch((error) => console.error('Live update failed:', error.message))
        online.set(me, (online.get(me) ?? 0) + 1)
        if (online.get(me) === 1) quietly(cameBack(me).then(() => presence(me)))

        let lastTyped = 0
        socket.on('typing', (channelId: unknown) => {
          if (typeof channelId !== 'string' || Date.now() - lastTyped < 1000) return
          lastTyped = Date.now()
          // Refused silently: it is only a hint, and the sender learns nothing.
          requireChannel(db, channelId, me)
            .then(() => channelPeople(channelId))
            .then((people) => {
              const others = people.filter((p) => p !== me)
              if (others.length) toPeople(others).emit('typing', { channelId, userId: me })
            })
            .catch(() => {})
        })
        socket.on('disconnect', () => {
          const left = (online.get(me) ?? 1) - 1
          if (left > 0) return void online.set(me, left)
          online.delete(me)
          quietly(db.update(user).set({ lastSeenAt: new Date() }).where(eq(user.id, me)).then(() => presence(me)))
        })
      })
    },
    teamChanged: (teamId: string) => void io.to(teamRoom(teamId)).emit('team:changed', teamId),
    joined(teamId: string, userId: string) {
      io.in(userRoom(userId)).socketsJoin(teamRoom(teamId))
      io.to(userRoom(userId)).emit('you:changed')
      this.teamChanged(teamId)
    },
    left(teamId: string, userId: string) {
      io.in(userRoom(userId)).socketsLeave(teamRoom(teamId))
      io.to(userRoom(userId)).emit('you:changed')
      this.teamChanged(teamId)
    },
    teamDeleted(teamId: string) {
      io.to(teamRoom(teamId)).emit('you:changed')
      io.in(teamRoom(teamId)).socketsLeave(teamRoom(teamId))
    },
    disconnectUser: (userId: string) => void io.in(userRoom(userId)).disconnectSockets(true),
  }
}
export type Live = ReturnType<typeof createLive>
