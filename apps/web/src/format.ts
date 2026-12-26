import type { ChannelSummary, TaskSummary } from '@collabtask/shared'

/** A day as YYYY-MM-DD where the reader is, which is how due dates are kept. */
export const localDay = (d: Date | number = new Date()) => {
  const at = new Date(d)
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`
}
/** A YYYY-MM-DD moved by some days. Counted in days, so clock changes can't shift it. */
export const addDays = (day: string, n: number) => {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  return localDay(new Date(y, m - 1, d + n))
}
const asDate = (day: string) => { const [y, m, d] = day.split('-').map(Number) as [number, number, number]; return new Date(y, m - 1, d) }

const time = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' })
const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'long' })
const shortDay = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' })
const longDay = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' })
export const clock = (iso: string) => time.format(new Date(iso))
export const dateOf = (day: string) => shortDay.format(asDate(day))
export const weekdayOf = (day: string) => new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(asDate(day))

/** Today, Yesterday, Tomorrow, a nearby weekday, or the date. */
export function dayName(day: string) {
  const today = localDay()
  if (day === today) return 'Today'
  if (day === addDays(today, -1)) return 'Yesterday'
  if (day === addDays(today, 1)) return 'Tomorrow'
  return day > today && day < addDays(today, 7) ? weekday.format(asDate(day)) : dateOf(day)
}
export const longDayName = (day: string) => (Math.abs(Date.parse(day) - Date.parse(localDay())) <= 86_400_000 ? dayName(day) : longDay.format(asDate(day)))
/** The time if it was today, otherwise the day. */
export const when = (iso: string) => (localDay(new Date(iso)) === localDay() ? clock(iso) : dayName(localDay(new Date(iso))))
export const isLate = (t: Pick<TaskSummary, 'dueOn' | 'kind'>) => !!t.dueOn && t.kind !== 'done' && t.dueOn < localDay()

export const list = new Intl.ListFormat('en', { type: 'conjunction' })
export const channelName = (c: Pick<ChannelSummary, 'kind' | 'name' | 'people'>) =>
  c.kind !== 'dm' ? c.name : c.people.length ? list.format(c.people.map((p) => p.name)) : 'Someone who left'
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
export const size = (bytes: number) => (bytes < 1_000_000 ? `${Math.max(1, Math.round(bytes / 1000))} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`)
