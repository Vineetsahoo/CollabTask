import { useSyncExternalStore } from 'react'

// The free server sleeps when nobody has been here for a while, and takes about half a minute to wake.
// Until then, whatever stands in front of it answers "bad gateway".
const ASLEEP = [502, 503, 504], LONGEST = 90_000

let going: Promise<boolean> | undefined
const watching = new Set<() => void>()
const tell = () => watching.forEach((f) => f())
export const useWaking = () => useSyncExternalStore((f) => { watching.add(f); return () => watching.delete(f) }, () => !!going)

/** Waits until the server answers. Everyone who asks shares one wait. */
function awake() {
  if (going) return going
  going = (async () => {
    const start = Date.now()
    while (Date.now() - start < LONGEST) {
      if (await fetch('/api/health', { cache: 'no-store', signal: AbortSignal.timeout(20_000) }).then((r) => r.ok, () => false)) return true
      await new Promise((next) => setTimeout(next, 1500))
    }
    return false
  })().finally(() => { going = undefined; tell() })
  tell()
  return going
}

/**
 * Like fetch, but a sleeping server is woken first. Reading, and signing in or up, then happens by itself.
 * Other changes are left for the person to repeat, because one that did get through must not happen twice.
 */
export async function reach(url: string | URL | Request, init?: RequestInit): Promise<Response> {
  const response = await fetch(url, init)
  if (!ASLEEP.includes(response.status) || !(await awake())) return response
  const where = String(url instanceof Request ? url.url : url), method = init?.method ?? (url instanceof Request ? url.method : 'GET')
  return method.toUpperCase() === 'GET' || /\/api\/auth\/sign-(in|up|out)/.test(where) ? fetch(url, init) : response
}
export const wasAsleep = (status: number) => ASLEEP.includes(status)
export const ASLEEP_TEXT = "CollabTask was asleep, so that didn't go through. Try again now."
