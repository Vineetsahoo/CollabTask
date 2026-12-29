import { duration, type TimeEntry } from '@collabtask/shared'
import { useQuery } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { api, auth, projectsQuery, tasksQuery, timeQuery } from '../api.ts'
import { NameBars } from '../charts.tsx'
import { addDays, clock, dateOf, localDay, longDayName } from '../format.ts'
import { useTaskLink, useTeam } from '../state.ts'
import { LogTime } from '../task.tsx'
import { Avatar, Button, Dialog, Empty, Failed, INPUT, Loading, Page, useAct } from '../ui.tsx'
import { RunningTimer } from './team.tsx'

export function TimePage() {
  const team = useTeam()
  const me = auth.useSession().data?.user.id
  const link = useTaskLink()
  const act = useAct()
  const today = localDay()
  // Weeks start on Monday.
  const monday = addDays(today, -((new Date().getDay() + 6) % 7))
  const [back, setBack] = useState(0)
  const [everyone, setEveryone] = useState(false)
  const [adding, setAdding] = useState(false)
  const from = addDays(monday, back * -7), to = addDays(from, 6)
  const time = useQuery(timeQuery(team.id, { from, to, ...(!everyone && { mine: '1' }) }))
  if (time.isError && !time.data) return <Failed error={time.error} retry={() => void time.refetch()} />
  const rows = time.data ?? []
  const total = rows.reduce((n, e) => n + e.minutes, 0)
  const days = Map.groupBy(rows, (e) => localDay(new Date(e.startedAt)))
  const sum = (key: (e: TimeEntry) => string) => [...Map.groupBy(rows, key)].map(([name, all]) => ({ name, value: all.reduce((n, e) => n + e.minutes, 0) })).sort((a, b) => b.value - a.value)
  return (
    <Page title="Time" action={<Button onClick={() => setAdding(true)}>Add time</Button>}>
      <div className="mb-3 max-w-md empty:hidden"><RunningTimer /></div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="flex items-center rounded-full bg-haze p-1"><button type="button" aria-label="Week before" onClick={() => setBack(back + 1)} className="press grid size-10 place-items-center rounded-full hover:bg-panel"><ChevronLeft aria-hidden /></button><strong className="min-w-40 text-center" aria-live="polite">{back === 0 ? 'This week' : `${dateOf(from)} to ${dateOf(to)}`}</strong><button type="button" aria-label="Week after" disabled={back === 0} onClick={() => setBack(back - 1)} className="press grid size-10 place-items-center rounded-full enabled:hover:bg-panel disabled:opacity-35"><ChevronRight aria-hidden /></button></div>
        {team.role !== 'guest' && <label className="flex min-h-11 cursor-pointer items-center gap-2.5 px-2 font-semibold"><input type="checkbox" checked={everyone} onChange={(e) => setEveryone(e.target.checked)} className="size-5" />Everyone's time</label>}
      </div>
      {time.isPending ? <Loading /> : !rows.length ? <Empty art="tasks" title="No time here yet"><p>Open a task and start its timer, or add the hours afterwards.</p></Empty> : (
        <div className="grid items-start gap-3 lg:grid-cols-[1.6fr_1fr]">
          <div className="rounded-3xl bg-panel p-4 sm:p-6">
            {[...days].map(([day, all]) => (
              <section key={day} aria-label={longDayName(day)} className="not-first:mt-6">
                <h2 className="flex justify-between text-xl"><span>{longDayName(day)}</span><span>{duration(all.reduce((n, e) => n + e.minutes, 0))}</span></h2>
                <ul className="mt-1">
                  {all.map((e) => (
                    <li key={e.id} className="flex min-h-14 items-center gap-3 border-t border-line py-2">
                      {everyone && <Avatar name={e.person.name} id={e.person.userId} className="size-9 text-xs" />}
                      <Link to={link(e.taskId)} className="min-w-0 flex-1 rounded-md"><span className="block font-bold break-words">{e.taskTitle}</span><span className="text-sm text-soft">{everyone && `${e.person.name}, `}{e.projectName}, {clock(e.startedAt)} to {e.endedAt ? clock(e.endedAt) : 'now'}{e.note && `. ${e.note}`}</span></Link>
                      <strong className="whitespace-nowrap">{duration(e.minutes)}</strong>
                      {e.person.userId === me && e.endedAt && <button type="button" aria-label={`Delete ${duration(e.minutes)} on ${e.taskTitle}`} onClick={() => act.mutate(() => api('DELETE', `/time/${e.id}`))} className="press grid size-10 place-items-center rounded-full text-soft hover:bg-mist"><Trash2 aria-hidden className="size-4" /></button>}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
          <div className="grid grid-cols-1 gap-3">
            <section className="rounded-3xl bg-solid p-6 text-white"><h2 className="text-lg font-semibold">{everyone ? 'Everyone together' : 'You'}</h2><p className="mt-1 text-5xl font-extrabold tracking-tighter [font-stretch:120%]">{duration(total)}</p></section>
            <section className="rounded-3xl bg-panel p-5 sm:p-6"><h2 className="mb-4 text-2xl">By project</h2><NameBars rows={sum((e) => e.projectName)} unit={duration} /></section>
            {everyone && <section className="rounded-3xl bg-panel p-5 sm:p-6"><h2 className="mb-4 text-2xl">By person</h2><NameBars rows={sum((e) => e.person.name)} unit={duration} /></section>}
          </div>
        </div>
      )}
      {adding && <AddTime onClose={() => setAdding(false)} />}
    </Page>
  )
}

function AddTime({ onClose }: { onClose: () => void }) {
  const team = useTeam()
  const projects = useQuery(projectsQuery(team.id)).data ?? []
  const [picked, setPicked] = useState('')
  const projectId = picked || projects[0]?.id || ''
  const tasks = useQuery({ ...tasksQuery(projectId), enabled: !!projectId }).data ?? []
  const [task, setTask] = useState('')
  const taskId = tasks.some((t) => t.id === task) ? task : ''
  return (
    <Dialog title="Add time" onClose={onClose}>
      {!projects.length ? <p>Time goes on a task, and there are no projects yet.</p> : (
        <div className="space-y-4">
          <label className="block font-bold">Project<select value={projectId} onChange={(e) => setPicked(e.target.value)} className={`${INPUT} mt-1.5 font-medium`}>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          <label className="block font-bold">Task<select value={taskId} onChange={(e) => setTask(e.target.value)} className={`${INPUT} mt-1.5 font-medium`}><option value="" disabled>{tasks.length ? 'Pick a task' : 'No tasks in this project'}</option>{tasks.map((t) => <option key={t.id} value={t.id}>{t.key} {t.title}</option>)}</select></label>
          {taskId && <LogTime taskId={taskId} onDone={onClose} />}
        </div>
      )}
    </Dialog>
  )
}
