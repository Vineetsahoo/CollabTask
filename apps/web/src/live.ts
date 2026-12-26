import { useEffect, useSyncExternalStore } from 'react'
import { io, type Socket } from 'socket.io-client'
import { api, configQuery, queries } from './api.ts'

let socket: Socket | undefined
const refresh = (...keys: unknown[][]) => keys.forEach((queryKey) => void queries.invalidateQueries({ queryKey }))

/** A tiny shared value that any part of the page can watch. */
export function store<T>(value: T) {
  const watching = new Set<() => void>()
  const get = () => value
  const subscribe = (tell: () => void) => { watching.add(tell); return () => void watching.delete(tell) }
  return {
    get,
    set: (next: T) => { value = next; watching.forEach((tell) => tell()) },
    use: () => useSyncExternalStore(subscribe, get),
  }
}

export const connected = store(true)
const typing = store<{ channelId: string; userId: string; until: number }[]>([])
export const useTyping = (channelId: string) => typing.use().filter((t) => t.channelId === channelId).map((t) => t.userId)

let lastTyped = 0
export function sayTyping(channelId: string) {
  if (Date.now() - lastTyped < 2000) return
  lastTyped = Date.now()
  socket?.volatile.emit('typing', channelId)
}

/** Keeps this page in step with everyone else while you're signed in. */
export function useLive(userId: string | undefined, onSocket: (s: Socket) => () => void) {
  useEffect(() => {
    if (!userId) return
    let stop = () => {}, closed = false
    // The live connection can be at another address, where the sign-in cookie isn't sent. A ticket works for both.
    const open = () => void queries.ensureQueryData(configQuery).then(({ liveUrl }) => { if (!closed) stop = connect(liveUrl, onSocket) }, () => setTimeout(() => { if (!closed) open() }, 5000))
    open()
    return () => { closed = true; stop() }
  }, [userId])
}
function connect(liveUrl: string | null, onSocket: (s: Socket) => () => void) {
  const s = (socket = io(liveUrl ?? '/', {
    transports: ['websocket'],
    auth: (send) => void api<{ ticket: string }>('POST', '/live-ticket').then(send, () => send({ ticket: 'none' })),
  }))
  const done = onSocket(s)
  let retry: ReturnType<typeof setTimeout>, slow: ReturnType<typeof setTimeout>
  // Anything could have changed while we were disconnected.
  s.on('connect', () => { clearTimeout(slow); connected.set(true); refresh([]) })
  s.on('disconnect', (why) => {
    slow = setTimeout(() => connected.set(false), 2000)
    // The server hangs up when your password changes. This page is still signed in, so it comes back.
    if (why === 'io server disconnect') retry = setTimeout(() => s.connect(), 1000)
  })
  s.on('connect_error', () => {
    connected.set(false)
    // Lost connections retry by themselves. A refused one needs asking again.
    if (!s.active) retry = setTimeout(() => s.connect(), 5000)
  })
  s.on('you:changed', () => refresh([]))
  s.on('presence', (team: string) => refresh(['team', team]))
  s.on('notices:changed', () => refresh(...['notices', 'channels', 'later', 'saved', 'away', 'messages', 'thread'].map((key) => [key])))
  s.on('team:changed', (team: string) => refresh(['teams'], ...['team', 'invites', 'channels', 'projects', 'activity', 'notices', 'goals', 'templates', 'workload', 'pages', 'checkins'].map((key) => [key, team]), ['me']))
  s.on('channel:changed', (id: string) => {
    refresh(['channels'], ['channel', id], ['messages', id], ['pins', id], ...['thread', 'checkins', 'rounds', 'calendar', 'pages', 'page', 'versions', 'away', 'saved', 'decisions'].map((key) => [key]))
  })
  s.on('project:changed', (id: string) => {
    refresh(['project', id], ['tasks', id], ...['projects', 'task', 'my-tasks', 'activity', 'burndown', 'time', 'timer', 'report', 'rules', 'messages', 'thread', 'decisions', 'calendar', 'workload', 'goals', 'pages', 'page', 'versions', 'away', 'form'].map((key) => [key]))
  })
  s.on('typing', ({ channelId, userId }: { channelId: string; userId: string }) => {
    const now = Date.now()
    typing.set([...typing.get().filter((t) => t.until > now && !(t.channelId === channelId && t.userId === userId)), { channelId, userId, until: now + 4000 }])
    setTimeout(() => typing.set(typing.get().filter((t) => t.until > Date.now())), 4100)
  })
  return () => {
    clearTimeout(retry)
    clearTimeout(slow)
    done()
    s.close()
  }
}
/** Their message arrived, so they have stopped typing. */
export const stoppedTyping = (channelId: string, userId: string) => {
  if (typing.get().some((t) => t.channelId === channelId && t.userId === userId)) typing.set(typing.get().filter((t) => !(t.channelId === channelId && t.userId === userId)))
}
