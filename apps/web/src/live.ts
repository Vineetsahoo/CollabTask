import { useEffect } from 'react'
import { io } from 'socket.io-client'
import { queries } from './api.ts'

/** Keeps this page in step with everyone else while you're signed in. */
export function useLive(userId: string | undefined) {
  useEffect(() => {
    if (!userId) return
    const socket = io({ transports: ['websocket'] })
    let retry: ReturnType<typeof setTimeout>
    // Anything could have changed while we were disconnected.
    socket.on('connect', () => void queries.invalidateQueries())
    socket.on('connect_error', () => {
      // Lost connections retry by themselves. A refused one needs asking again.
      if (!socket.active) retry = setTimeout(() => socket.connect(), 5000)
    })
    socket.on('teams:changed', () => void queries.invalidateQueries({ queryKey: ['teams'] }))
    socket.on('team:changed', (id: string) => {
      for (const queryKey of [['teams'], ['team', id], ['invites', id]]) void queries.invalidateQueries({ queryKey })
    })
    return () => {
      clearTimeout(retry)
      socket.close()
    }
  }, [userId])
}
