import type { Burndown } from '@collabtask/shared'
import { useState, type ReactNode } from 'react'
import { dateOf } from './format.ts'

/** The box around a chart: its name, what the colours mean, and the same numbers as a table. */
export function Figure({ title, legend, table, children }: { title: string; legend?: [string, string][]; table: { head: string[]; rows: (string | number)[][] }; children: ReactNode }) {
  return (
    <figure>
      <figcaption className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <h2 className="text-2xl">{title}</h2>
        {legend && <ul className="flex flex-wrap gap-4 text-sm font-semibold">{legend.map(([name, color]) => <li key={name} className="flex items-center gap-2"><span aria-hidden className="size-3 rounded-[3px]" style={{ background: color }} />{name}</li>)}</ul>}
      </figcaption>
      <div className="mt-4">{children}</div>
      <details className="mt-3"><summary className="w-fit rounded-lg py-1 text-sm font-bold text-soft">Show the numbers</summary>
        <div className="scroll-thin mt-2 max-h-72 overflow-auto"><table className="w-full text-left text-sm tabular-nums"><thead><tr>{table.head.map((h) => <th key={h} className="py-1.5 pr-4">{h}</th>)}</tr></thead><tbody>{table.rows.map((r, i) => <tr key={i} className="border-t border-line">{r.map((c, j) => <td key={j} className="py-1.5 pr-4">{c}</td>)}</tr>)}</tbody></table></div>
      </details>
    </figure>
  )
}

/** Round numbers for the side of a chart. */
const steps = (max: number) => {
  const size = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].find((s) => max / s <= 4) ?? Math.ceil(max / 4)
  return Array.from({ length: Math.max(1, Math.ceil(max / size)) + 1 }, (_, i) => i * size)
}
const Tip = ({ at, children }: { at: number; children: ReactNode }) => (
  <div className="pointer-events-none absolute -top-2 z-10 rounded-xl bg-solid px-3 py-2 text-sm whitespace-nowrap text-white" style={{ left: `${at}%`, transform: `translateX(-${at}%)` }}>{children}</div>
)

/** Upright bars side by side for each day. */
export function DayBars({ days, series, unit = String }: { days: string[]; series: { name: string; color: string; values: number[] }[]; unit?: (n: number) => string }) {
  const [over, setOver] = useState<number>()
  const marks = steps(Math.max(1, ...series.flatMap((s) => s.values))), top = marks.at(-1)!
  const every = Math.ceil(days.length / 7)
  return (
    <div className="relative pl-9">
      <div className="relative h-52">
        {marks.map((m) => <div key={m} aria-hidden className="absolute inset-x-0 border-t border-line/70" style={{ bottom: `${(m / top) * 100}%` }}><span className="absolute right-full -translate-y-1/2 pr-2 text-xs text-soft tabular-nums">{m}</span></div>)}
        <div className="absolute inset-0 flex" onPointerLeave={() => setOver(undefined)}>
          {days.map((d, i) => (
            <div key={d} onPointerEnter={() => setOver(i)} className={`flex min-w-0 flex-1 items-end justify-center gap-0.5 rounded-t-lg px-px ${over === i ? 'bg-mist' : ''}`}>
              {series.map((s) => <span key={s.name} className="w-full max-w-4 rounded-t-[4px]" style={{ height: `${(s.values[i]! / top) * 100}%`, background: s.color }} />)}
            </div>
          ))}
        </div>
        {over !== undefined && <Tip at={((over + 0.5) / days.length) * 100}><strong>{dateOf(days[over]!)}</strong>{series.map((s) => <span key={s.name} className="block">{s.name}: {unit(s.values[over]!)}</span>)}</Tip>}
      </div>
      <div aria-hidden className="mt-1.5 flex text-xs text-soft">{days.map((d, i) => <span key={d} className="min-w-0 flex-1 text-center whitespace-nowrap">{i % every === 0 && <span className="relative left-1/2 inline-block -translate-x-1/2">{dateOf(d)}</span>}</span>)}</div>
    </div>
  )
}

/** Sideways bars, one for each name, with the number at the end. */
export const NameBars = ({ rows, unit = String }: { rows: { name: string; value: number }[]; unit?: (n: number) => string }) => {
  const top = Math.max(1, ...rows.map((r) => r.value))
  return (
    <ul className="space-y-3">
      {rows.map((r, i) => <li key={i}><span className="flex justify-between gap-3 text-[0.95rem]"><span className="min-w-0 truncate font-semibold">{r.name}</span><span className="tabular-nums">{unit(r.value)}</span></span><span aria-hidden className="mt-1 block h-2.5 rounded-[4px] bg-mist"><span className="block h-full rounded-r-[4px] bg-sky" style={{ width: `${(r.value / top) * 100}%` }} /></span></li>)}
    </ul>
  )
}

/** How much of a sprint is left, day by day, next to a steady pace. */
export function Burn({ data }: { data: Burndown }) {
  const [over, setOver] = useState<number>()
  const { days, total } = data
  // Each point is the end of that day. The start of the sprint is one step before the first.
  const x = (i: number) => ((i + 1) / days.length) * 100, y = (n: number) => 100 - (n / Math.max(1, total)) * 100
  const known = days.filter((d) => d.left !== null)
  const line = (points: number[]) => `M0 ${y(total)} ${points.map((n, i) => `L${x(i)} ${y(n)}`).join(' ')}`
  return (
    <div className="my-4 rounded-3xl bg-mist p-4 sm:p-5">
      <Figure title="Work left" legend={[['Tasks left', '#1557ee'], ['Steady pace', '#8493bb']]} table={{ head: ['Day', 'Tasks left', 'Steady pace'], rows: days.map((d) => [dateOf(d.day), d.left ?? '', Math.round(d.ideal * 10) / 10]) }}>
        <div className="relative pl-7">
          <span aria-hidden className="absolute top-0 left-0 -translate-y-1/2 text-xs text-soft">{total}</span><span aria-hidden className="absolute bottom-6 left-0 translate-y-1/2 text-xs text-soft">0</span>
          <div className="relative h-40 border-y border-line" onPointerLeave={() => setOver(undefined)} onPointerMove={(e) => { const box = e.currentTarget.getBoundingClientRect(); setOver(Math.min(days.length - 1, Math.max(0, Math.ceil(((e.clientX - box.left) / box.width) * days.length) - 1))) }}>
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden className="absolute inset-0 size-full overflow-visible" fill="none" strokeWidth="2">
              <path d={line(days.map((d) => d.ideal))} stroke="#8493bb" strokeDasharray="5 5" vectorEffect="non-scaling-stroke" />
              <path d={line(known.map((d) => d.left!))} stroke="#1557ee" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
            </svg>
            {known.length > 0 && <span aria-hidden className="absolute size-3 -translate-1/2 rounded-full bg-sky ring-2 ring-mist" style={{ left: `${x(known.length - 1)}%`, top: `${y(known.at(-1)!.left!)}%` }} />}
            {over !== undefined && <><span aria-hidden className="absolute inset-y-0 w-px bg-soft" style={{ left: `${x(over)}%` }} /><Tip at={x(over)}><strong>{dateOf(days[over]!.day)}</strong><span className="block">{days[over]!.left === null ? 'Not there yet' : `${days[over]!.left} left`}</span></Tip></>}
          </div>
          <div aria-hidden className="mt-1.5 flex justify-between text-xs text-soft"><span>{dateOf(days[0]!.day)}</span><span>{dateOf(days.at(-1)!.day)}</span></div>
        </div>
      </Figure>
    </div>
  )
}
