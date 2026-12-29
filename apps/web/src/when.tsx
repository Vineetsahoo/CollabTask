import { shiftDay, weekdayIndex } from '@collabtask/shared'
import { useState } from 'react'
import { clock, dayName, localDay } from './format.ts'
import { Button, Dialog, INPUT } from './ui.tsx'

/** A day and a time here, as an exact moment. */
export const momentHere = (day: string, time: string) => new Date(`${day}T${time}`).toISOString()
export const timeHere = (at: Date | string) => { const d = new Date(at); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` }
export const dayAndTime = (iso: string) => `${dayName(localDay(new Date(iso)))}, ${clock(iso)}`

function quick() {
  const today = localDay(), now = new Date()
  const monday = shiftDay(today, (8 - weekdayIndex(today)) % 7 || 7)
  const hour = new Date(Math.ceil((now.getTime() + 3_600_000) / 300_000) * 300_000).toISOString()
  return [
    ['In an hour', hour],
    ...(now.getHours() < 16 ? [['This evening', momentHere(today, '18:00')]] : []),
    ['Tomorrow morning', momentHere(shiftDay(today, 1), '09:00')],
    ...(monday !== shiftDay(today, 1) ? [['Monday morning', momentHere(monday, '09:00')]] : []),
  ] as [string, string][]
}

/** A window for picking a moment that hasn't happened yet. */
export function PickTime({ title, action, start, onPick, onClose }: { title: string; action: string; start?: string; onPick: (iso: string) => void; onClose: () => void }) {
  const [day, setDay] = useState(start ? localDay(new Date(start)) : shiftDay(localDay(), 1))
  const [time, setTime] = useState(start ? timeHere(start) : '09:00')
  const [late, setLate] = useState(false)
  return (
    <Dialog title={title} onClose={onClose}>
      <ul className="grid gap-2 sm:grid-cols-2">
        {quick().map(([name, iso]) => <li key={name}><button type="button" onClick={() => onPick(iso)} className="press w-full rounded-2xl bg-mist px-4 py-3 text-left hover:bg-lime hover:text-deep"><strong className="block">{name}</strong><span className="text-ink-soft">{dayAndTime(iso)}</span></button></li>)}
      </ul>
      <form
        className="mt-6 flex flex-wrap items-end gap-3" onSubmit={(e) => {
          e.preventDefault()
          const iso = momentHere(day, time)
          if (Date.parse(iso) <= Date.now()) return setLate(true)
          onPick(iso)
        }}
      >
        <label className="min-w-36 flex-1 font-bold">Day<input type="date" required min={localDay()} value={day} onChange={(e) => { setDay(e.target.value); setLate(false) }} className={`${INPUT} mt-1.5 font-medium`} /></label>
        <label className="min-w-28 flex-1 font-bold">Time<input type="time" required value={time} onChange={(e) => { setTime(e.target.value); setLate(false) }} className={`${INPUT} mt-1.5 font-medium`} /></label>
        <Button type="submit">{action}</Button>
        {late && <p role="alert" className="basis-full text-brick">That time has passed. Pick a later one.</p>}
      </form>
    </Dialog>
  )
}
