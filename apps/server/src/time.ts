import { shiftDay, weekdayIndex } from '@collabtask/shared'

/** What the calendar and the clock on the wall say there. */
export function localTime(timeZone: string, at = new Date()) {
  const [day, time] = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'short' }).format(at).split(' ') as [string, string]
  return { day, time }
}
/** The moment when it is this day and time there. Checked twice, for days when the clocks change. */
export function momentOf(day: string, time: string, timeZone: string) {
  const wall = Date.parse(`${day}T${time}Z`)
  let at = wall
  for (let i = 0; i < 2; i++) {
    const there = localTime(timeZone, new Date(at))
    at += wall - Date.parse(`${there.day}T${there.time}Z`)
  }
  return new Date(at)
}
/** The next time one of these weekdays comes round, strictly after `after`. */
export function nextOn(days: number[], time: string, timeZone: string, after = new Date()) {
  const { day } = localTime(timeZone, after)
  for (let i = 0; i <= 7; i++) {
    const on = shiftDay(day, i)
    const at = momentOf(on, time, timeZone)
    if (days.includes(weekdayIndex(on)) && at > after) return at
  }
  throw new Error('A check-in needs at least one day.')
}
