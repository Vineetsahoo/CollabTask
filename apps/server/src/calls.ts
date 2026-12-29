import { randomUUID } from 'node:crypto'
import { CALL_LOOKS, CALL_MAX, callAction, type CallAnswer, type CallLook, type Seat } from '@collabtask/shared'
import { and, eq } from 'drizzle-orm'
import type { Socket } from 'socket.io'
import { HttpError, requireChannel } from './access.ts'
import { postMessage } from './chat.ts'
import type { Database } from './db.ts'
import type { Env } from './env.ts'
import type { Live } from './live.ts'
import { act, allowance, newRoom, roomNow, type Room } from './room.ts'
import { channelMember, user } from './schema.ts'

/**
 * Who is in which call. Sound and pictures go straight between browsers and never pass through here:
 * this only introduces them to each other, and only while they may be in the group. What they share in
 * the call, such as notes and the whiteboard, is kept here in memory until the last person leaves.
 */
export function createCalls(db: Database, live: Live, env: Env) {
  // shortcut: calls live in this one process, use a shared store before running several.
  const rooms = new Map<string, Room>()
  const posting = new Set<Promise<unknown>>()
  const announced = new Map<string, number>()
  const roomOf = (socketId: string) => [...rooms].find(([, room]) => room.seats.has(socketId))
  const others = (seats: Map<string, Seat>, except: string) => [...seats.keys()].filter((id) => id !== except)
  const changed = (channelId: string) => void live.save(async (_tx, tell) => void tell.channels.add(channelId)).catch((error) => console.error('Could not announce a call:', error.message))
  const servers: CallAnswer['servers'] = [
    { urls: 'stun:stun.cloudflare.com:3478' },
    ...(env.TURN_URL ? [{ urls: env.TURN_URL.split(',').map((u) => u.trim()), username: env.TURN_USERNAME ?? '', credential: env.TURN_PASSWORD ?? '' }] : []),
  ]

  /** What was written down in the call stays, as a message in the group. */
  async function sendNotes(channelId: string, room: Room) {
    const { notes, startedAt } = room.shared
    if (!notes.length) return
    room.shared.notes = []
    const minutes = Math.max(1, Math.round((Date.now() - startedAt) / 60_000))
    const body = [`**Notes from the call** (${minutes === 1 ? '1 minute' : `${minutes} minutes`})`, ...notes.map((n) => `- ${n.text.replace(/\s+/g, ' ')} (${n.name})`)].join('\n')
    const work = live.save((tx, tell) => postMessage(tx, tell, channelId, { id: randomUUID(), body: body.slice(0, 8000), authorId: null }))
    posting.add(work)
    try { await work } catch (error) { room.shared.notes = [...notes, ...room.shared.notes]; throw error } finally { posting.delete(work) }
  }
  function finish(channelId: string, room: Room) {
    if (room.seats.size || rooms.get(channelId) !== room) return
    rooms.delete(channelId)
    sendNotes(channelId, room).catch((error) => console.error('Could not save the notes of a call:', error.message))
  }

  function leave(socketId: string, dropped = false) {
    const [channelId, room] = roomOf(socketId) ?? []
    if (!channelId || !room) return
    const { seats } = room
    seats.delete(socketId)
    // A lost connection often comes back, and then the whiteboard and notes should still be there.
    if (!seats.size) {
      if (dropped) setTimeout(() => finish(channelId, room), 30_000).unref()
      else finish(channelId, room)
    }
    const rest = [...seats.keys()]
    if (rest.length) live.io.to(rest).emit('call:left', socketId)
    changed(channelId)
  }
  const hangUp = (socketId: string, why: string) => {
    live.io.to(socketId).emit('call:over', why)
    // They may be about to sit down again from another tab, so what they shared waits for them.
    leave(socketId, true)
  }

  async function join(socket: Socket, channelId: string): Promise<CallAnswer> {
    const userId: string = socket.data.userId
    const { channel } = await requireChannel(db, channelId, userId)
    const [me] = await db.select({ name: user.name }).from(user).where(eq(user.id, userId))
    // Nothing waits from here on, so two people joining at once can't both take the last seat.
    if (!socket.connected || !me) throw new HttpError(409, 'Your connection dropped. Try again.')
    leave(socket.id)
    for (const { seats } of rooms.values()) for (const seat of [...seats.values()]) if (seat.userId === userId) hangUp(seat.id, 'You joined a call somewhere else.')
    const room = rooms.get(channelId) ?? newRoom(), { seats } = room
    if (seats.size >= CALL_MAX) throw new HttpError(409, `This call is full. It holds ${CALL_MAX} people.`)
    const first = !seats.size
    const here = [...seats.values()]
    const seat: Seat = { id: socket.id, userId, name: me.name, muted: false, showing: null, hand: null, look: 'none', saver: false }
    seats.set(socket.id, seat)
    rooms.set(channelId, room)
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
    return { you: socket.id, seats: here, servers, room: roomNow(room), board: room.board }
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
      const seats = roomOf(socket.id)?.[1].seats
      if (typeof to === 'string' && to !== socket.id && seats?.has(to)) live.io.to(to).emit('call:signal', socket.id, data)
    })
    socket.on('call:state', (state: { muted?: unknown; showing?: unknown; look?: unknown; saver?: unknown } | undefined) => {
      const seats = roomOf(socket.id)?.[1].seats, seat = seats?.get(socket.id)
      if (!seat || !seats) return
      seat.muted = state?.muted === true
      seat.showing = state?.showing === 'camera' || state?.showing === 'screen' ? state.showing : null
      seat.look = CALL_LOOKS.includes(state?.look as CallLook) ? (state!.look as CallLook) : 'none'
      seat.saver = state?.saver === true
      const rest = others(seats, socket.id)
      if (rest.length) live.io.to(rest).emit('call:state', seat)
    })
    const quick = allowance(20, 60), rare = allowance(1, 8)
    socket.on('call:do', (input: unknown, reply: unknown) => {
      const answer = (error?: string) => { if (typeof reply === 'function') reply(error ? { error } : {}) }
      const [channelId, room] = roomOf(socket.id) ?? [], seat = room?.seats.get(socket.id)
      if (!channelId || !room || !seat) return answer("You're not in this call any more.")
      const { data: action, error } = callAction.safeParse(input)
      if (error) return answer(error.issues[0]?.message ?? 'That did not work.')
      if (!(action.do === 'draw' ? quick : rare)()) return answer('That was a lot at once. Wait a moment.')
      const all = [...room.seats.keys()], failed = (e: unknown) => {
        if (!(e instanceof HttpError)) console.error('Something in a call failed:', e)
        answer(e instanceof HttpError ? e.message : 'That did not work. Try again.')
      }
      if (action.do === 'send-notes') {
        return void sendNotes(channelId, room).then(() => { live.io.to([...room.seats.keys()]).emit('call:room', roomNow(room)); answer() }, failed)
      }
      try {
        const { moment, seat: changedSeat, shared, drawn, board } = act(room, seat, action)
        if (moment) live.io.to(all).emit('call:moment', moment)
        if (changedSeat) live.io.to(all).emit('call:state', changedSeat)
        if (shared) live.io.to(all).emit('call:room', roomNow(room))
        if (board) live.io.to(all).emit('call:board', room.board)
        // Whoever drew it has it on their screen already.
        const rest = others(room.seats, socket.id)
        if (drawn && rest.length) live.io.to(rest).emit('call:draw', drawn)
        answer()
      } catch (e) { failed(e) }
    })
    socket.on('disconnect', () => leave(socket.id, true))
  })

  return {
    /** Closing down: the notes of calls that were cut off are written before the database goes. */
    async close() {
      for (const [channelId, room] of [...rooms]) { room.seats.clear(); finish(channelId, room) }
      await Promise.allSettled(posting)
    },
    inCall: (channelId: string) => [...(rooms.get(channelId)?.seats.values() ?? [])].map(({ userId, name }) => ({ userId, name })),
    /** Someone may have lost access, so ask again for everybody who is in a call. */
    async recheck() {
      for (const [channelId, { seats }] of [...rooms]) for (const seat of [...seats.values()]) {
        await requireChannel(db, channelId, seat.userId).catch((error) => {
          if (error instanceof HttpError) hangUp(seat.id, "You're not in that group any more.")
          else console.error('Could not check a call:', error.message)
        })
      }
    },
  }
}
export type Calls = ReturnType<typeof createCalls>
