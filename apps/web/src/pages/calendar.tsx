import { weekdayIndex, type CalendarEvent, type TaskSummary } from '@collabtask/shared'
import { PointerActivationConstraints, PointerSensor } from '@dnd-kit/dom'
import { DragDropProvider, useDraggable, useDroppable } from '@dnd-kit/react'
import { useQuery, keepPreviousData } from '@tanstack/react-query'
import { CalendarDays, ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { api, calendarQuery, projectsQuery, queries } from '../api.ts'
import { addDays, clock, isLate, localDay, longDayName, plural } from '../format.ts'
import { newTask, useTaskLink, useTeam } from '../state.ts'
import { TaskLine } from '../task.tsx'
import { MiniBalloon, Button, Failed, INPUT, Loading, Page, useAct } from '../ui.tsx'

const monthOf = (day: string) => `${day.slice(0, 7)}-01`
/** Whole weeks, Monday first, that cover a month. */
export function weeksOf(month: string) {
  const from = addDays(month, -((weekdayIndex(month) + 6) % 7))
  const days: string[] = []
  for (let d = from; d < month || d.slice(0, 7) === month.slice(0, 7) || days.length % 7; d = addDays(d, 1)) days.push(d)
  return days
}
const sensors = [PointerSensor.configure({ activationConstraints: () => [new PointerActivationConstraints.Distance({ value: 5 })] })]

function Chip({ task: t, canEdit }: { task: TaskSummary; canEdit: boolean }) {
  const { ref, isDragging } = useDraggable({ id: t.id, disabled: !canEdit })
  const link = useTaskLink()
  const navigate = useNavigate()
  const done = t.kind === 'done'
  return (
    <li ref={ref} onClick={(e) => { if (!(e.target as Element).closest('a')) navigate(link(t.id)) }} title={`${t.key}, ${t.projectName}${t.assignee ? `, ${t.assignee.name}` : ''}`} className={`rounded-lg px-2 py-1 text-sm leading-tight font-semibold select-none ${canEdit ? 'cursor-grab' : 'cursor-pointer'} ${isDragging ? 'relative z-20 rotate-2 shadow-[0_18px_36px_-14px_#06205e88]' : ''} ${done ? 'bg-lime-soft text-soft' : isLate(t) ? 'bg-coral-soft text-brick' : 'bg-haze'}`}>
      <Link to={link(t.id)} draggable={false} className={`line-clamp-2 rounded break-words ${done ? 'line-through' : ''}`}>{t.title}</Link>
    </li>
  )
}
const EventLink = ({ e, className }: { e: CalendarEvent; className: string }) => {
  const team = useTeam()
  return <Link to={`/t/${team.id}/chat/${e.channelId}?thread=${e.messageId}`} title={`${e.title}, in ${e.channelName}`} className={className}><span className="font-extrabold">{clock(e.startsAt)}</span> <span className="break-words">{e.title}</span></Link>
}

function Day({ day, month, tasks, events, canEdit, onAdd }: { day: string; month: string; tasks: TaskSummary[]; events: CalendarEvent[]; canEdit: boolean; onAdd: () => void }) {
  const { ref, isDropTarget } = useDroppable({ id: day })
  const today = day === localDay()
  return (
    <li ref={ref} aria-label={longDayName(day)} className={`group flex min-h-32 min-w-0 flex-col gap-1 rounded-2xl p-1.5 transition-colors ${isDropTarget ? 'bg-lime-soft' : today ? 'bg-panel ring-3 ring-sky ring-inset' : day.slice(0, 7) === month.slice(0, 7) ? 'bg-panel' : 'bg-panel/45'}`}>
      <div className="flex min-h-7 items-center justify-between pl-1.5"><span className={today ? 'font-extrabold' : 'font-bold text-soft'}>{Number(day.slice(8))}</span>{canEdit && <button type="button" aria-label={`New task due ${longDayName(day)}`} onClick={onAdd} className="press grid size-7 place-items-center rounded-lg opacity-0 group-hover:opacity-100 hover:bg-lime hover:text-deep focus-visible:opacity-100"><Plus aria-hidden className="size-4" /></button>}</div>
      <ul className="space-y-1">
        {events.map((e) => <li key={e.messageId}><EventLink e={e} className="block rounded-lg bg-sky px-2 py-1 text-sm leading-tight text-white" /></li>)}
        {tasks.slice(0, 5).map((t) => <Chip key={t.id} task={t} canEdit={canEdit} />)}
        {tasks.length > 5 && <li><details><summary className="rounded-lg px-2 text-sm font-bold text-soft">{tasks.length - 5} more</summary><ul className="mt-1 space-y-1">{tasks.slice(5).map((t) => <Chip key={t.id} task={t} canEdit={canEdit} />)}</ul></details></li>}
      </ul>
    </li>
  )
}

/** A month of tasks by due date. Drag one to change its day. On a phone it's a list, and the date is changed in the task. */
export function Month({ month, setMonth, tasks, events = [], canEdit, projectId, onMoved }: {
  month: string; setMonth: (month: string) => void; tasks: TaskSummary[]; events?: CalendarEvent[]; canEdit: boolean; projectId?: string
  onMoved: (id: string, dueOn: string) => void
}) {
  const act = useAct()
  const days = weeksOf(month)
  const on = (day: string) => ({ tasks: tasks.filter((t) => t.dueOn === day), events: events.filter((e) => localDay(new Date(e.startsAt)) === day) })
  const go = (n: number) => { const [y, m] = month.split('-').map(Number) as [number, number]; setMonth(localDay(new Date(y, m - 1 + n, 1))) }
  const busy = days.filter((d) => d.slice(0, 7) === month.slice(0, 7)).map((d) => ({ day: d, ...on(d) })).filter((d) => d.tasks.length || d.events.length)
  const step = 'press grid size-11 place-items-center rounded-full bg-panel hover:bg-haze'
  return (
    <section aria-label="Calendar">
      <div className="mb-3 flex items-center gap-2">
        <h2 aria-live="polite" className="mr-auto pl-1 text-2xl">{new Date(`${month}T12:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</h2>
        {month !== monthOf(localDay()) && <Button look="quiet" onClick={() => setMonth(monthOf(localDay()))}>Today</Button>}
        <button type="button" aria-label="Month before" onClick={() => go(-1)} className={step}><ChevronLeft aria-hidden /></button><button type="button" aria-label="Month after" onClick={() => go(1)} className={step}><ChevronRight aria-hidden /></button>
      </div>
      <div className="hidden sm:block">
        <div aria-hidden className="grid grid-cols-7 gap-1.5 pb-1.5 text-center font-bold text-soft">{days.slice(0, 7).map((d) => <span key={d}>{new Date(`${d}T12:00`).toLocaleDateString(undefined, { weekday: 'short' })}</span>)}</div>
        <DragDropProvider
          sensors={canEdit ? sensors : []}
          onDragEnd={({ canceled, operation }) => {
            const id = String(operation.source?.id), day = operation.target && String(operation.target.id), t = tasks.find((x) => x.id === id)
            if (canceled || !day || !t || t.dueOn === day) return
            onMoved(id, day)
            // A start after the new end makes no sense, so it moves along.
            act.mutate(() => api('PATCH', `/tasks/${id}`, { dueOn: day, ...(t.startsOn && t.startsOn > day && { startsOn: day }) }), { onError: () => void queries.invalidateQueries() })
          }}
        >
          <ol className="grid grid-cols-7 gap-1.5">{days.map((d) => <Day key={d} day={d} month={month} {...on(d)} canEdit={canEdit} onAdd={() => newTask.set({ dueOn: d, projectId })} />)}</ol>
        </DragDropProvider>
      </div>
      <div className="space-y-3 sm:hidden">
        {busy.map((d) => (
          <section key={d.day} aria-label={longDayName(d.day)} className="rounded-3xl bg-panel p-3">
            <h3 className="px-2 pb-1 text-xl font-extrabold tracking-tight">{longDayName(d.day)}</h3>
            {d.events.map((e) => <EventLink key={e.messageId} e={e} className="mb-1 block rounded-2xl bg-sky px-3.5 py-3 text-white" />)}
            <ul>{d.tasks.map((t) => <TaskLine key={t.id} task={t} where canEdit={canEdit} />)}</ul>
          </section>
        ))}
        {!busy.length && <p className="rounded-3xl bg-panel p-6 text-center text-soft">Nothing is due this month.</p>}
      </div>
    </section>
  )
}

export function TeamCalendar() {
  const team = useTeam()
  const [month, setMonth] = useState(monthOf(localDay()))
  const [projectId, setProjectId] = useState('')
  const projects = useQuery(projectsQuery(team.id)).data ?? []
  const days = weeksOf(month)
  const query = calendarQuery(team.id, days[0]!, days.at(-1)!, projectId || undefined)
  const calendar = useQuery({ ...query, placeholderData: keepPreviousData })
  const chosen = projects.find((p) => p.id === projectId)
  if (calendar.isPending) return <Loading />
  if (!calendar.data) return <Failed error={calendar.error} retry={() => void calendar.refetch()} />
  const late = calendar.data.tasks.filter(isLate).length
  return (
    <Page
      title="Calendar" wide action={
        <div className="flex flex-wrap items-center gap-2">
          {chosen ? <MiniBalloon look={chosen.look} shape={chosen.shape} /> : <CalendarDays aria-hidden className="text-soft" />}
          <select aria-label="Project" value={projectId} onChange={(e) => setProjectId(e.target.value)} className={`${INPUT} w-auto!`}><option value="">Everything</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
          {team.role !== 'guest' && <Button onClick={() => newTask.set({ projectId: projectId || undefined })}>New task</Button>}
        </div>
      }
    >
      <Month
        month={month} setMonth={setMonth} tasks={calendar.data.tasks} events={calendar.data.events} canEdit={team.role !== 'guest'} projectId={projectId || undefined}
        onMoved={(id, dueOn) => queries.setQueryData(query.queryKey, (c) => c && { ...c, tasks: c.tasks.map((t) => (t.id === id ? { ...t, dueOn } : t)) })}
      />
      {late > 0 && <p className="mt-4 px-2 text-soft">{plural(late, 'task')} here {late === 1 ? 'is' : 'are'} late.</p>}
    </Page>
  )
}
