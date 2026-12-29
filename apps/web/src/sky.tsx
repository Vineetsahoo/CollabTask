import { useEffect, type MouseEvent } from 'react'
import { store } from './live.ts'

declare global { interface Window { collabSky: { chosen(): string; apply(): string; save(choice: string): void } } }

export const SKIES = [
  ['device', 'Match my device', 'Night when your device is dark'],
  ['sun', 'Follow the sun', 'Day, golden hour and night by your clock'],
  ['day', 'Day', 'Bright blue'],
  ['golden', 'Golden hour', 'Warm evening light'],
  ['monsoon', 'Monsoon', 'Soft and grey, easy on the eyes'],
  ['night', 'Night', 'Dark screens, glowing balloons'],
  ['clear', 'Clear', 'No pictures behind words, strongest contrast'],
] as const

const sky = store(window.collabSky.apply()), choice = store(window.collabSky.chosen())
export const useSky = () => sky.use()
const refresh = () => { choice.set(window.collabSky.chosen()); sky.set(window.collabSky.apply()) }

/** Keeps up with the device, the clock and your other tabs. */
export function useSkyKeeper() {
  useEffect(() => {
    const media = ['(prefers-color-scheme: dark)', '(prefers-contrast: more)'].map((q) => matchMedia(q))
    const other = (e: StorageEvent) => { if (e.key === 'collabtask:sky') refresh() }
    const back = () => { if (document.visibilityState === 'visible') refresh() }
    media.forEach((m) => m.addEventListener('change', refresh))
    addEventListener('storage', other)
    document.addEventListener('visibilitychange', back)
    const clock = setInterval(() => { if (choice.get() === 'sun' && document.visibilityState === 'visible') refresh() }, 5 * 60_000)
    return () => { media.forEach((m) => m.removeEventListener('change', refresh)); removeEventListener('storage', other); document.removeEventListener('visibilitychange', back); clearInterval(clock) }
  }, [])
}

/** The new sky spreads in a circle from where you pressed. From the keyboard it just changes. */
function change(to: string, x: number, y: number) {
  window.collabSky.save(to)
  if (!document.startViewTransition || !(x || y) || matchMedia('(prefers-reduced-motion: reduce)').matches) return refresh()
  const reach = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))
  document.startViewTransition(refresh).ready.then(() => document.documentElement.animate(
    { clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${reach}px at ${x}px ${y}px)`] },
    { duration: 700, easing: 'cubic-bezier(.2,.9,.2,1)', pseudoElement: '::view-transition-new(root)' },
  ), () => {})
}

export function SkyPicker() {
  const now = choice.use()
  // Where the press was. A label passes its click on without a place.
  let at = { x: 0, y: 0 }
  const note = (e: MouseEvent) => { if (e.detail) at = { x: e.clientX, y: e.clientY } }
  return (
    <fieldset>
      <legend className="sr-only">Sky</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {SKIES.map(([id, name, about]) => (
          <label key={id} onClickCapture={note} className="press relative flex min-h-16 cursor-pointer items-center gap-3.5 rounded-2xl p-2 pr-3 ring-1 ring-line ring-inset hover:bg-mist has-checked:bg-lime-soft has-checked:ring-2 has-checked:ring-ink has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus">
            <input type="radio" name="sky" value={id} checked={now === id} onChange={() => change(id, at.x, at.y)} className="absolute inset-0 cursor-pointer opacity-0" />
            <span aria-hidden className={`sky-chip sky-chip-${id} size-12 shrink-0 rounded-xl`} />
            <span className="min-w-0 leading-tight"><strong className="block">{name}</strong><span className="text-sm text-soft">{about}</span></span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}
