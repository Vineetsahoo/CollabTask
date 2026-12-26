import { randomUUID } from 'node:crypto'
import { CALL_MAX, type CallAnswer, type Seat } from '@collabtask/shared'
import { and, eq } from 'drizzle-orm'
import type { Socket } from 'socket.io'
import { HttpError, requireChannel } from './access.ts'
import { postMessage } from './chat.ts'
import type { Database } from './db.ts'
import type { Env } from './env.ts'
import type { Live } from './live.ts'
import { channelMember, user } from './schema.ts'

/**
 * Who is in which call. Sound and pictures go straight between browsers and never pass through here:
 * this only introduces them to each other, and only while they may be in the group.
 */
export function createCalls(db: Database, live: Live, env: Env) {
  // shortcut: calls live in this one process, use a shared store before running several.
  const rooms = new Map<string, Map<string, Seat>>()
  const announced = new Map<string, number>()
  const roomOf = (socketId: string) => [...rooms].find(([, seats]) => seats.has(socketId))
  const others = (seats: Map<string, Seat>, except: string) => [...seats.keys()].filter((id) => id !== except)
  const changed = (channelId: string) => void live.save(async (_tx, tell) => void tell.channels.add(channelId)).catch((error) => console.error('Could not announce a call:', error.message))
  const servers: CallAnswer['servers'] = [
    { urls: 'stun:stun.cloudflare.com:3478' },
    ...(env.TURN_URL ? [{ urls: env.TURN_URL.split(',').map((u) => u.trim()), username: env.TURN_USERNAME ?? '', credential: env.TURN_PASSWORD ?? '' }] : []),
  ]

  function leave(socketId: string) {
    const [channelId, seats] = roomOf(socketId) ?? []
    if (!channelId || !seats) return
    seats.delete(socketId)
    if (!seats.size) rooms.delete(channelId)
    const rest = [...seats.keys()]
    if (rest.length) live.io.to(rest).emit('call:left', socketId)
    changed(channelId)
  }
  const hangUp = (socketId: string, why: string) => {
    live.io.to(socketId).emit('call:over', why)
    leave(socketId)
  }

  async function join(socket: Socket, channelId: string): Promise<CallAnswer> {
    const userId: string = socket.data.userId
    const { channel } = await requireChannel(db, channelId, userId)
    const [me] = await db.select({ name: user.name }).from(user).where(eq(user.id, userId))
    // Nothing waits from here on, so two people joining at once can't both take the last seat.
    if (!socket.connected || !me) throw new HttpError(409, 'Your connection dropped. Try again.')
    leave(socket.id)
    for (const seats of rooms.values()) for (const seat of [...seats.values()]) if (seat.userId === userId) hangUp(seat.id, 'You joined a call somewhere else.')
    const seats = rooms.get(channelId) ?? new Map<string, Seat>()
    if (seats.size >= CALL_MAX) throw new HttpError(409, `This call is full. It holds ${CALL_MAX} people.`)
    const first = !seats.size
    const here = [...seats.values()]
    const seat: Seat = { id: socket.id, userId, name: me.name, muted: false, showing: null }
    seats.set(socket.id, seat)
    rooms.set(channelId, seats)
    if (here.length) live.io.to(here.map((s) => s.id)).emit('call:joined', seat)
    changed(channelId)
    // Said once, so hanging up and calling back doesn't fill the conversation.
    if (first && Date.now() - (announced.get(channelId) ?? 0) > 60_000) {
      announced.set(channelId, Date.now())
      await live.save((tx, tell) => postMessage(tx, tell, channelId, { id: randomUUID(), body: 'Started a call.', authorId: userId }))
      if (channel.kind === 'dm') {
        const people = await db.select({ id: channelMember.userId }).from(channelMember).where(and(eq(channelMember.channelId, channelId)))
        const ring = people.filter((p) => p.id !== userId).map((p) => `user:${p.id}`)
        live.io.to(ring).emit('call:ringing', { channelId, teamId: channel.teamId, name: me.name })
      }
    }
    return { you: socket.id, seats: here, servers }
  }

  live.io.on('connection', (socket) => {
    socket.on('call:join', (channelId: unknown, reply: unknown) => {
      if (typeof channelId !== 'string' || typeof reply !== 'function') return
      join(socket, channelId).then((answer) => reply(answer), (error) => {
        if (!(error instanceof HttpError)) console.error('Could not join a call:', error)
        reply({ error: error instanceof HttpError ? error.message : 'The call could not start. Try again.' })
      })
    })
    socket.on('call:leave', () => leave(socket.id))
    socket.on('call:signal', (to: unknown, data: unknown) => {
      const seats = roomOf(socket.id)?.[1]
      if (typeof to === 'string' && to !== socket.id && seats?.has(to)) live.io.to(to).emit('call:signal', socket.id, data)
    })
    socket.on('call:state', (state: { muted?: unknown; showing?: unknown } | undefined) => {
      const seats = roomOf(socket.id)?.[1], seat = seats?.get(socket.id)
      if (!seat || !seats) return
      seat.muted = state?.muted === true
      seat.showing = state?.showing === 'camera' || state?.showing === 'screen' ? state.showing : null
      const rest = others(seats, socket.id)
      if (rest.length) live.io.to(rest).emit('call:state', seat)
    })
    socket.on('disconnect', () => leave(socket.id))
  })

  return {
    inCall: (channelId: string) => [...(rooms.get(channelId)?.values() ?? [])].map(({ userId, name }) => ({ userId, name })),
    /** Someone may have lost access, so ask again for everybody who is in a call. */
    async recheck() {
      for (const [channelId, seats] of [...rooms]) for (const seat of [...seats.values()]) {
        await requireChannel(db, channelId, seat.userId).catch((error) => {
          if (error instanceof HttpError) hangUp(seat.id, "You're not in that group any more.")
          else console.error('Could not check a call:', error.message)
        })
      }
    },
  }
}
export type Calls = ReturnType<typeof createCalls>
