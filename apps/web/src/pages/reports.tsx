import { duration } from '@collabtask/shared'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { projectsQuery, reportQuery } from '../api.ts'
import { DayBars, Figure, NameBars } from '../charts.tsx'
import { addDays, dateOf, localDay } from '../format.ts'
import { useTeam } from '../state.ts'
import { PRIORITY_NAMES } from '../task.tsx'
import { Empty, Failed, INPUT, Loading, Page } from '../ui.tsx'

const DONE = '#1557ee', ADDED = '#ff5a36'

export function Reports() {
  const team = useTeam()
  const projects = useQuery(projectsQuery(team.id)).data ?? []
  const [span, setSpan] = useState(14)
  const [projectId, setProjectId] = useState('')
  const today = localDay()
  const report = useQuery({ ...reportQuery(team.id, { from: addDays(today, 1 - span), to: today, ...(projectId && { projectId }) }), placeholderData: keepPreviousData })
  if (report.isPending) return <Loading />
  if (!report.data) return <Failed error={report.error!} retry={() => void report.refetch()} />
  const r = report.data
  // Over a long range, single days are too thin to read, so add them up by week.
  const size = span > 31 ? 7 : 1
  const bars = Array.from({ length: Math.ceil(r.days.length / size) }, (_, i) => r.days.slice(i * size, (i + 1) * size))
  const add = (key: 'completed' | 'created' | 'minutes') => bars.map((b) => b.reduce((n, d) => n + d[key], 0))
  const starts = bars.map((b) => b[0]!.day), per = size === 7 ? 'week' : 'day'
  const hours = add('minutes')
  const box = 'min-w-0 rounded-3xl bg-panel p-5 sm:p-6'
  const facts: [string, string | number][] = [['Finished', r.completed], ['Added', r.created], ['Still open', r.open], ['Late', r.overdue], ['Time spent', duration(r.minutes)]]
  return (
    <Page title="Reports" action={(
      <div className="flex flex-wrap gap-2">
        <select aria-label="Project" value={projectId} onChange={(e) => setProjectId(e.target.value)} className={`${INPUT} w-auto!`}><option value="">All projects</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <select aria-label="Time range" value={span} onChange={(e) => setSpan(Number(e.target.value))} className={`${INPUT} w-auto!`}><option value={7}>Last 7 days</option><option value={14}>Last 14 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option></select>
      </div>
    )}>
      {!r.open && !r.created && !r.completed && !r.minutes ? <Empty title="Nothing to report yet"><p>Finish a few tasks and the numbers fill in by themselves.</p></Empty> : (
        <div className={`grid gap-3 transition-opacity lg:grid-cols-2 ${report.isPlaceholderData ? 'opacity-60' : ''}`}>
          <dl className="sky sky-top grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-5 rounded-3xl p-5 sm:p-7 lg:col-span-2">{facts.map(([name, n]) => <div key={name} className="flex flex-col-reverse"><dt className="font-semibold">{name}</dt><dd className="text-4xl font-extrabold tracking-tighter [font-stretch:115%] sm:text-5xl">{n}</dd></div>)}</dl>
          <div className={`${box} lg:col-span-2`}>
            <Figure title={`Finished and added each ${per}`} legend={[['Finished', DONE], ['Added', ADDED]]} table={{ head: [per === 'day' ? 'Day' : 'Week from', 'Finished', 'Added'], rows: starts.map((d, i) => [dateOf(d), add('completed')[i]!, add('created')[i]!]) }}>
              <DayBars days={starts} series={[{ name: 'Finished', color: DONE, values: add('completed') }, { name: 'Added', color: ADDED, values: add('created') }]} />
            </Figure>
          </div>
          <div className={box}>
            <Figure title={`Hours each ${per}`} table={{ head: [per === 'day' ? 'Day' : 'Week from', 'Time'], rows: starts.map((d, i) => [dateOf(d), duration(hours[i]!)]) }}>
              <DayBars days={starts} series={[{ name: 'Hours', color: DONE, values: hours.map((m) => m / 60) }]} unit={(h) => duration(h * 60)} />
            </Figure>
          </div>
          <div className={box}>
            <Figure title="Projects" table={{ head: ['Project', 'Finished', 'Open', 'Time'], rows: r.projects.map((p) => [p.name, p.completed, p.open, duration(p.minutes)]) }}>
              <p className="-mt-2 mb-4 text-soft">Tasks finished in this time</p><NameBars rows={r.projects.map((p) => ({ name: p.name, value: p.completed }))} />
            </Figure>
          </div>
          <div className={box}>
            <Figure title="People" table={{ head: ['Person', 'Finished', 'Time'], rows: r.people.map((p) => [p.name, p.completed, duration(p.minutes)]) }}>
              <p className="-mt-2 mb-4 text-soft">Time spent</p>{r.people.length ? <NameBars rows={r.people.map((p) => ({ name: p.name, value: p.minutes }))} unit={duration} /> : <p className="text-soft">No one has finished a task or added time yet.</p>}
            </Figure>
          </div>
          <div className={box}>
            <Figure title="Open work by priority" table={{ head: ['Priority', 'Open'], rows: r.priorities.toReversed().map((p) => [PRIORITY_NAMES[p.priority], p.open]) }}><NameBars rows={r.priorities.toReversed().map((p) => ({ name: PRIORITY_NAMES[p.priority], value: p.open }))} /></Figure>
          </div>
        </div>
      )}
    </Page>
  )
}
