import { FESTIVE, FIELD_KINDS, PRIORITIES, LOOKS, SHAPES, TEMPLATES, type BalloonShape, type FieldKind, type ProjectField, type Column, type ColumnKind, type Look, type Priority, type ProjectDetail, type Sprint, type TaskSummary, type TeamDetail } from '@collabtask/shared'
import { CollisionPriority } from '@dnd-kit/abstract'
import { PointerActivationConstraints, PointerSensor, KeyboardSensor } from '@dnd-kit/dom'
import { move } from '@dnd-kit/helpers'
import { DragDropProvider, useDroppable } from '@dnd-kit/react'
import { useSortable } from '@dnd-kit/react/sortable'
import { useQuery } from '@tanstack/react-query'
import { BalloonArt, isFestive, LOOK_COLORS, LOOK_NAMES, SHAPE_NAMES } from '../art.tsx'
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react'
import { Fragment, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, Navigate, NavLink, useNavigate, useParams } from 'react-router'
import { toast } from 'sonner'
import { api, ApiError, burndownQuery, projectQuery, projectsQuery, queries, tasksQuery, templatesQuery } from '../api.ts'
import { Burn } from '../charts.tsx'
import { addDays, dateOf, isLate, localDay, plural } from '../format.ts'
import { fly } from '../motion.ts'
import { newTask, useTaskLink, useTeam } from '../state.ts'
import { canTake, Due, PRIORITY_NAMES, PriorityMark, TaskFacts, TaskLine } from '../task.tsx'
import { Avatar, Balloon, Button, ButtonLink, ConfirmButton, Dialog, Empty, ErrorNote, Failed, Field, INPUT, Loading, Page, TAB, Tabs, TaskTick, useAct } from '../ui.tsx'
import { Lift } from './home.tsx'
import { Month } from './calendar.tsx'
import { Decisions, Hill, Requests, Timeline } from './plan.tsx'

export function Projects() {
  const team = useTeam()
  const projects = useQuery(projectsQuery(team.id))
  const [starting, setStarting] = useState(false)
  const maker = team.role !== 'guest'
  if (projects.isPending) return <Loading />
  if (!projects.data) return <Failed error={projects.error} retry={() => void projects.refetch()} />
  return (
    <Page title="Projects" wide action={maker && <Button onClick={() => setStarting(true)}><Plus aria-hidden className="size-5" />New project</Button>}>
      {projects.data.length ? (
        <div className="sky sky-wide on-sky projects grid grid-cols-2 justify-items-center gap-x-4 gap-y-16 rounded-3xl p-5 pt-20 sm:grid-cols-3 lg:rounded-4xl xl:grid-cols-5">
          {projects.data.map((p) => <Lift key={p.id} project={p} to={`/t/${team.id}/p/${p.id}/board`} className="w-full max-w-52 self-end" />)}
        </div>
      ) : <Empty title="No projects yet"><p>{maker ? 'A project has its own board, sprints and balloon. The more of it is done, the higher it floats.' : 'Ask an admin to share one with you.'}</p>{maker && <Button onClick={() => setStarting(true)}>Start a project</Button>}</Empty>}
      {starting && <NewProject team={team} onClose={() => setStarting(false)} />}
    </Page>
  )
}

/** Shape first, then colour, shown on the sky you have now. */
function BalloonPicker({ look, shape, onChange }: { look: Look; shape: BalloonShape; onChange: (look: Look, shape: BalloonShape) => void }) {
  const own = isFestive(shape)
  const pick = 'press relative grid cursor-pointer place-items-center rounded-2xl has-checked:bg-lime-soft has-checked:ring-2 has-checked:ring-ink has-focus-visible:outline-3 has-focus-visible:outline-focus hover:bg-mist'
  const choose = (all: readonly BalloonShape[]) => all.map((s) => (
    <label key={s} title={SHAPE_NAMES[s]} className={`${pick} aspect-square p-1.5`}>
      <input type="radio" name="shape" value={s} checked={shape === s} onChange={() => onChange(look, s)} aria-label={SHAPE_NAMES[s]} className="absolute inset-0 cursor-pointer opacity-0" />
      <span className="mini mini-big"><BalloonArt look={look} shape={s} /></span>
    </label>
  ))
  return (
    <div className="space-y-4">
      <div className="sky on-sky flex justify-center rounded-3xl pt-5"><div className="lift" style={{ '--p': 0, '--b': '92px', '--s': '26px' }}><Balloon look={look} shape={shape} /></div></div>
      <fieldset><legend className="mb-1.5 font-bold">Balloon</legend><div className="grid grid-cols-6 gap-1 sm:grid-cols-8">{choose(SHAPES)}</div></fieldset>
      <fieldset><legend className="mb-1.5 font-bold">For a festival</legend><div className="grid grid-cols-6 gap-1 sm:grid-cols-8">{choose(FESTIVE)}</div></fieldset>
      {!own && (
        <fieldset><legend className="mb-1.5 font-bold">Colour</legend>
          <div className="flex flex-wrap gap-2.5">{LOOKS.map((l) => <label key={l} title={LOOK_NAMES[l]} className="press relative size-10 cursor-pointer rounded-full ring-1 ring-field ring-inset has-checked:ring-4 has-checked:ring-ink has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus" style={{ background: LOOK_COLORS[l] }}><input type="radio" name="look" value={l} checked={look === l} onChange={() => onChange(l, shape)} aria-label={LOOK_NAMES[l]} className="absolute inset-0 cursor-pointer opacity-0" /></label>)}</div>
        </fieldset>
      )}
    </div>
  )
}

export function NewProject({ team, onClose }: { team: TeamDetail; onClose: () => void }) {
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [key, setKey] = useState<string>()
  const [look, setLook] = useState<Look>('coral')
  const [shape, setShape] = useState<BalloonShape>('round')
  const [template, setTemplate] = useState('plain')
  const saved = useQuery(templatesQuery(team.id)).data ?? []
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  // Suggests short letters from the name: "Summer fair" becomes SF, "Website" becomes WEBS.
  const words = name.toUpperCase().normalize('NFD').replace(/[^A-Z0-9 ]/g, '').trim().split(/\s+/)
  const guess = (words.length > 1 ? words.map((w) => w[0]).join('') : words[0] ?? '').replace(/^[0-9]+/, '').slice(0, 4)
  return (
    <Dialog title="New project" onClose={onClose}>
      <form
        className="space-y-5" onSubmit={(e) => {
          e.preventDefault()
          setBusy(true)
          api<{ id: string }>('POST', `/teams/${team.id}/projects`, { name, key: key ?? guess, look, shape, template })
            .then(async ({ id }) => { await queries.invalidateQueries({ queryKey: ['projects', team.id] }); onClose(); navigate(`/t/${team.id}/p/${id}/board`) }, (problem) => { setError(problem.message); setBusy(false) })
        }}
      >
        <Field label="Project name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={60} />
        <Field label="Short letters" value={key ?? guess} onChange={(e) => setKey(e.target.value.toUpperCase())} required pattern="[A-Za-z][A-Za-z0-9]{1,5}" title="2 to 6 letters or numbers, starting with a letter" hint={`Tasks are numbered with these, like ${key || guess || 'FAIR'}-1.`} />
        <label className="block font-bold">Start from
          <select value={template} onChange={(e) => setTemplate(e.target.value)} className={`${INPUT} mt-1.5 font-medium`}>
            {TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.name}: {t.about}</option>)}
            {saved.length > 0 && <optgroup label="Saved by your team">{saved.map((t) => <option key={t.id} value={t.id}>{t.name} ({plural(t.tasks, 'task')})</option>)}</optgroup>}
          </select>
          <TemplatePeek id={template} />
        </label>
        <BalloonPicker look={look} shape={shape} onChange={(l, s) => { setLook(l); setShape(s) }} />
        <ErrorNote>{error}</ErrorNote>
        <Button type="submit" disabled={busy} className="w-full">Start project</Button>
      </form>
    </Dialog>
  )
}

function TemplatePeek({ id }: { id: string }) {
  const t = TEMPLATES.find((x) => x.id === id)
  return t && <span className="mt-1.5 block text-sm font-medium text-soft">{t.data.columns.map((c) => c.name).join(', ')}{t.data.tasks.length > 0 && `. ${plural(t.data.tasks.length, 'task')} to start with.`}</span>
}

// ---- One project ----
interface Filter { text: string; who: string; priority: string; sprint: string }
const matches = (f: Filter, active?: Sprint) => (t: TaskSummary) =>
  (!f.text || `${t.key} ${t.title} ${t.labels.join(' ')}`.toLowerCase().includes(f.text.toLowerCase())) &&
  (!f.who || (f.who === 'none' ? !t.assignee : t.assignee?.userId === f.who)) &&
  (!f.priority || t.priority === f.priority) && (f.sprint === 'all' || !active || t.sprintId === active.id)

const VIEW_NAMES: Record<string, string> = { board: 'Board', backlog: 'Backlog', list: 'List', calendar: 'Calendar', timeline: 'Timeline', hill: 'Hill', decisions: 'Decisions', requests: 'Requests', settings: 'Settings' }

export function Project() {
  const { projectId = '', view = 'board' } = useParams()
  const team = useTeam()
  const project = useQuery(projectQuery(projectId))
  const tasks = useQuery(tasksQuery(projectId))
  const [month, setMonth] = useState(`${localDay().slice(0, 7)}-01`)
  const [filter, setFilter] = useState<Filter>({ text: '', who: '', priority: '', sprint: '' })
  const base = `/t/${team.id}/p/${projectId}`

  if (project.isPending || tasks.isPending) return <Loading />
  if (!project.data || !tasks.data) {
    const error = (project.error ?? tasks.error)!
    if (error instanceof ApiError && error.status === 404) return <div className="pt-3"><Empty title="You can't open this project"><p>It was deleted, or it isn't shared with you.</p><ButtonLink to={`/t/${team.id}/projects`}>See your projects</ButtonLink></Empty></div>
    return <Failed error={error} retry={() => { void project.refetch(); void tasks.refetch() }} />
  }
  const p = project.data
  const views = ['board', 'backlog', 'list', 'calendar', 'timeline', 'hill', 'decisions', ...(p.canEdit ? ['requests', 'settings'] : [])]
  if (!views.includes(view)) return <Navigate to={`${base}/board`} replace />
  const active = p.sprints.find((s) => s.state === 'active')
  const shown = tasks.data.filter(matches(view === 'board' ? filter : { ...filter, sprint: 'all' }, active))
  const count = tasks.data.filter((t) => t.type !== 'epic'), done = count.filter((t) => t.kind === 'done').length
  const set = (change: Partial<Filter>) => setFilter({ ...filter, ...change })
  const select = `${INPUT} min-w-0 sm:w-auto`

  return (
    <div className={view === 'board' ? 'flex flex-col lg:h-[calc(100dvh-1.5rem-var(--call,0px))]' : ''}>
      <title>{`${p.name} | CollabTask`}</title>
      <header className="sky sky-top on-sky mb-3 flex flex-wrap items-end gap-x-4 gap-y-3 rounded-3xl p-4 sm:px-6">
        <div className="w-14 shrink-0"><div className="lift" style={{ '--p': 0, '--b': '54px', '--s': '14px' }}><Balloon look={p.look} shape={p.shape} /></div></div>
        <div className="min-w-0 flex-1 basis-48"><h1 className="text-3xl break-words sm:text-4xl">{p.name}</h1><p className="mt-2 font-semibold">{count.length ? `${done} of ${count.length} done` : 'No tasks yet'}{active && `. ${active.name} ends ${dateOf(active.endsOn!)}`}</p></div>
        <ButtonLink look="glass" to={`/t/${team.id}/pages?place=${projectId}`}>Pages</ButtonLink>
        {p.canEdit && <Button look="bright" onClick={() => newTask.set({ projectId })}>New task</Button>}
      </header>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Tabs label="Project views">{views.map((v) => <NavLink key={v} to={`${base}/${v}`} className={TAB}>{VIEW_NAMES[v]}</NavLink>)}</Tabs>
        {!['hill', 'decisions', 'requests', 'settings'].includes(view) && (
          <div role="group" aria-label="Filters" className="grid basis-full grid-cols-2 gap-2 sm:flex sm:flex-1 sm:basis-0 sm:justify-end">
            <input type="search" aria-label="Find in this project" placeholder="Find a task" value={filter.text} onChange={(e) => set({ text: e.target.value })} className={`${INPUT} min-w-0 sm:max-w-44`} />
            <select aria-label="Person" value={filter.who} onChange={(e) => set({ who: e.target.value })} className={select}><option value="">Everyone</option><option value="none">No one yet</option>{canTake(team, p).map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}</select>
            <select aria-label="Priority" value={filter.priority} onChange={(e) => set({ priority: e.target.value })} className={select}><option value="">Any priority</option>{PRIORITIES.map((x) => <option key={x} value={x}>{PRIORITY_NAMES[x]}</option>)}</select>
            {view === 'board' && active && <select aria-label="Sprint" value={filter.sprint} onChange={(e) => set({ sprint: e.target.value })} className={select}><option value="">{active.name}</option><option value="all">All tasks</option></select>}
          </div>
        )}
      </div>
      {view === 'board' ? <Board p={p} tasks={shown} sprintId={filter.sprint === 'all' ? undefined : active?.id} />
        : view === 'backlog' ? <Backlog p={p} tasks={shown} /> : view === 'list' ? <List p={p} tasks={shown} team={team} />
        : view === 'calendar' ? <Month month={month} setMonth={setMonth} tasks={shown} canEdit={p.canEdit} projectId={projectId} onMoved={(id, dueOn) => queries.setQueryData<TaskSummary[]>(['tasks', projectId], (all) => all?.map((t) => (t.id === id ? { ...t, dueOn } : t)))} />
        : view === 'timeline' ? <Timeline tasks={shown} /> : view === 'hill' ? <Hill p={p} tasks={tasks.data} />
        : view === 'decisions' ? <Decisions p={p} team={team} /> : view === 'requests' ? <Requests p={p} team={team} /> : <ProjectSettings p={p} team={team} />}
    </div>
  )
}

// ---- Board ----
// A quick press opens a card and a pull moves it. On touch, hold first, so the board can still scroll.
const sensors = [
  PointerSensor.configure({
    activationConstraints: (event) => event.pointerType === 'touch'
      ? [new PointerActivationConstraints.Delay({ value: 250, tolerance: 6 })]
      : [new PointerActivationConstraints.Distance({ value: 5 })],
    preventActivation: (event) => !!(event.target as Element).closest('button, input, select'),
  }),
  KeyboardSensor.configure({ preventActivation: (event) => (event.target as Element) !== event.currentTarget }),
]
type Order = Record<string, string[]>

function Board({ p, tasks, sprintId }: { p: ProjectDetail; tasks: TaskSummary[]; sprintId?: string }) {
  const saved = useMemo<Order>(() => Object.fromEntries(p.columns.map((c) => [c.id, tasks.filter((t) => t.columnId === c.id).map((t) => t.id)])), [p.columns, tasks])
  // While a card is in your hand the board follows you, not the server.
  const [held, setHeld] = useState<Order | null>(null)
  const now = useRef<Order | null>(null)
  const hold = (order: Order | null) => { now.current = order; setHeld(order) }
  const order = held ?? saved
  const byId = new Map(tasks.map((t) => [t.id, t]))
  const act = useAct()

  // When a teammate moves a card, it travels across your board instead of jumping.
  const board = useRef<HTMLDivElement>(null)
  const seen = useRef(new Map<string, { columnId: string; at: DOMRect }>())
  const mine = useRef('')
  useLayoutEffect(() => {
    if (held) return
    const next: typeof seen.current = new Map()
    for (const el of board.current!.querySelectorAll<HTMLElement>('[data-card]')) {
      const t = byId.get(el.dataset.card!), was = seen.current.get(el.dataset.card!)
      if (!t) continue
      next.set(t.id, { columnId: t.columnId, at: el.getBoundingClientRect() })
      if (was && was.columnId !== t.columnId && t.id !== mine.current) fly(el, was.at)
    }
    mine.current = ''
    seen.current = next
  }, [tasks, held])

  const drop = (id: string) => {
    const after = now.current
    hold(null)
    if (!after) return
    const columnId = Object.keys(after).find((c) => after[c]!.includes(id))
    if (!columnId || JSON.stringify(after) === JSON.stringify(saved)) return
    const column = p.columns.find((c) => c.id === columnId)!
    const beforeId = after[columnId]![after[columnId]!.indexOf(id) + 1] ?? null
    mine.current = id
    // Show it where it was dropped straight away.
    void queries.cancelQueries({ queryKey: ['tasks', p.id] })
    queries.setQueryData<TaskSummary[]>(['tasks', p.id], (all) => {
      if (!all) return all
      const moved = { ...all.find((t) => t.id === id)!, columnId, column: column.name, kind: column.kind }
      const rest = all.filter((t) => t.id !== id)
      const at = beforeId ? rest.findIndex((t) => t.id === beforeId) : rest.findLastIndex((t) => t.columnId === columnId) + 1
      return [...rest.slice(0, at), moved, ...rest.slice(at)]
    })
    act.mutate(() => api('POST', `/tasks/${id}/move`, { columnId, beforeId }), { onError: () => void queries.invalidateQueries({ queryKey: ['tasks', p.id] }) })
  }

  return (
    <DragDropProvider
      sensors={p.canEdit ? sensors : []}
      onDragStart={() => hold(saved)}
      onDragOver={(event) => hold(move(now.current ?? saved, event))}
      onDragEnd={(event) => (event.canceled ? hold(null) : drop(String(event.operation.source?.id)))}
    >
      <div ref={board} className="scroll-thin flex min-h-0 flex-1 snap-x gap-3 overflow-x-auto pb-2 max-lg:-mx-3 max-lg:px-3">
        {p.columns.map((c) => <Lane key={c.id} column={c} p={p} sprintId={sprintId} tasks={(order[c.id] ?? []).flatMap((id) => byId.get(id) ?? [])} />)}
      </div>
    </DragDropProvider>
  )
}

function Lane({ column: c, p, tasks, sprintId }: { column: Column; p: ProjectDetail; tasks: TaskSummary[]; sprintId?: string }) {
  const { ref, isDropTarget } = useDroppable({ id: c.id, type: 'column', accept: 'item', collisionPriority: CollisionPriority.Low })
  const act = useAct()
  const over = c.wipLimit !== null && tasks.length > c.wipLimit
  return (
    <section ref={ref} aria-label={`${c.name}, ${plural(tasks.length, 'task')}`} className={`flex w-[min(19rem,84vw)] shrink-0 snap-center flex-col rounded-3xl transition-colors lg:max-h-full lg:w-auto lg:min-w-64 lg:flex-1 ${isDropTarget ? 'bg-lime-soft' : 'bg-haze'}`}>
      <h2 className="flex items-center justify-between gap-2 px-4 pt-3.5 pb-2 text-lg"><span className="min-w-0 break-words">{c.name}</span><span title={c.wipLimit ? `Try to keep this to ${c.wipLimit}` : undefined} className={`text-base font-bold whitespace-nowrap ${over ? 'rounded-full bg-coral text-deep px-2.5' : 'text-soft'}`}>{tasks.length}{c.wipLimit !== null && `/${c.wipLimit}`}{over && <span className="sr-only"> (over the limit)</span>}</span></h2>
      <ul className="scroll-thin min-h-16 flex-1 space-y-2 overflow-y-auto px-2 pb-2">{tasks.map((t, i) => <Card key={t.id} task={t} lane={c.id} index={i} canEdit={p.canEdit} />)}</ul>
      {p.canEdit && (
        <form className="p-2 pt-0" onSubmit={(e) => { e.preventDefault(); const form = e.currentTarget; const title = String(new FormData(form).get('title')); act.mutate(() => api('POST', `/projects/${p.id}/tasks`, { title, columnId: c.id, sprintId: sprintId ?? null }), { onSuccess: () => form.reset() }) }}>
          <input name="title" required maxLength={200} aria-label={`Add a task to ${c.name}`} placeholder="Add a task" className="min-h-11 w-full rounded-2xl bg-transparent px-3 placeholder:text-soft hover:bg-panel focus:bg-panel" />
        </form>
      )}
    </section>
  )
}

function Card({ task: t, lane, index, canEdit }: { task: TaskSummary; lane: string; index: number; canEdit: boolean }) {
  const { ref, isDragging } = useSortable({ id: t.id, index, group: lane, type: 'item', accept: 'item', disabled: !canEdit })
  const link = useTaskLink()
  const navigate = useNavigate()
  return (
    // The link inside is what keyboards and screen readers use. The card itself is for the mouse and for dragging.
    <li ref={ref} data-card={t.id} onClick={(e) => { if (!(e.target as Element).closest('a, button')) navigate(link(t.id)) }} className={`rounded-2xl bg-panel p-3.5 ${canEdit ? 'cursor-grab touch-manipulation select-none active:cursor-grabbing' : 'cursor-pointer'} ${isDragging ? 'relative z-10 rotate-2 shadow-[0_24px_50px_-18px_#06205e88]' : 'shadow-[0_1px_0_#c3d2ec]'}`}>
      <div className="flex items-start gap-3">
        <TaskTick task={{ ...t, done: t.kind === 'done' }} disabled={!canEdit} />
        <Link to={link(t.id)} draggable={false} className={`min-w-0 flex-1 rounded-md leading-snug font-bold break-words ${t.kind === 'done' ? 'text-soft line-through' : ''}`}>{t.title}</Link>
        {t.assignee && <span title={t.assignee.name}><Avatar name={t.assignee.name} id={t.assignee.userId} className="size-7 text-[0.7rem]" /><span className="sr-only">{t.assignee.name}</span></span>}
      </div>
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2"><TaskFacts task={t} />{t.kind !== 'done' && <Due task={t} />}</div>
    </li>
  )
}

// ---- Backlog and sprints ----
function Backlog({ p, tasks }: { p: ProjectDetail; tasks: TaskSummary[] }) {
  const act = useAct()
  const open = p.sprints.filter((s) => s.state !== 'done').sort((a, b) => Number(b.state === 'active') - Number(a.state === 'active'))
  const past = p.sprints.filter((s) => s.state === 'done').toReversed()
  const loose = tasks.filter((t) => !t.sprintId && t.kind !== 'done')
  const rows = (list: TaskSummary[]) => (
    <ul>
      {list.map((t) => (
        <TaskLine key={t.id} task={t} canEdit={p.canEdit}>
          {p.canEdit && <select aria-label={`Sprint for ${t.title}`} value={t.sprintId ?? ''} onChange={(e) => { const sprintId = e.target.value || null; act.mutate(() => api('PATCH', `/tasks/${t.id}`, { sprintId })) }} className="min-h-10 max-w-32 rounded-xl bg-mist px-2 text-sm font-semibold"><option value="">Backlog</option>{open.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}
        </TaskLine>
      ))}
    </ul>
  )
  return (
    <div className="grid grid-cols-1 gap-3">
      {open.map((s) => { const mine = tasks.filter((t) => t.sprintId === s.id); return <SprintBox key={s.id} s={s} p={p} tasks={mine} next={open.filter((x) => x.state === 'planned')}>{rows(mine)}</SprintBox> })}
      <section aria-labelledby="backlog" className="rounded-3xl bg-panel p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 px-2"><h2 id="backlog" className="text-2xl">Backlog <span className="font-semibold text-soft">{loose.length}</span></h2>
          {p.canEdit && <Button look="quiet" disabled={act.isPending} onClick={() => act.mutate(() => api('POST', `/projects/${p.id}/sprints`, { name: `Sprint ${p.sprints.length + 1}` }))}>Plan a sprint</Button>}
        </div>
        {loose.length ? rows(loose) : <p className="px-2 pt-2 text-soft">Every open task is in a sprint. New ones land here.</p>}
      </section>
      {past.length > 0 && (
        <section aria-labelledby="past" className="rounded-3xl bg-panel p-4 sm:p-5">
          <h2 id="past" className="px-2 text-2xl">Finished sprints</h2>
          {past.map((s) => <details key={s.id} className="group border-line px-2 not-last:border-b"><summary className="flex min-h-14 items-center gap-3 font-bold">{s.name}<span className="font-medium text-soft">{s.startsOn && s.endsOn && `${dateOf(s.startsOn)} to ${dateOf(s.endsOn)}`}</span></summary><SprintChart id={s.id} />{rows(tasks.filter((t) => t.sprintId === s.id))}</details>)}
        </section>
      )}
    </div>
  )
}
function SprintChart({ id }: { id: string }) {
  const chart = useQuery(burndownQuery(id))
  return chart.data ? <Burn data={chart.data} /> : chart.isError ? <ErrorNote>{chart.error.message}</ErrorNote> : <Loading />
}

function SprintBox({ s, p, tasks, next, children }: { s: Sprint; p: ProjectDetail; tasks: TaskSummary[]; next: Sprint[]; children: React.ReactNode }) {
  const [open, setOpen] = useState<'start' | 'finish' | 'edit' | null>(null)
  const act = useAct()
  const done = tasks.filter((t) => t.kind === 'done').length, points = tasks.reduce((n, t) => n + (t.estimate ?? 0), 0)
  const active = s.state === 'active'
  const close = { onSuccess: () => setOpen(null) }
  return (
    <section aria-label={s.name} className={`settle rounded-3xl bg-panel p-4 sm:p-5 ${active ? 'ring-3 ring-lime' : ''}`}>
      <div className="flex flex-wrap items-start justify-between gap-3 px-2">
        <div><h2 className="text-2xl">{s.name}</h2><p className="mt-1 text-soft">{active ? `${dateOf(s.startsOn!)} to ${dateOf(s.endsOn!)}${s.endsOn! < localDay() ? ', past its end date' : ''}. ` : ''}{done} of {tasks.length} done{points > 0 && `, ${points} points`}</p>{s.goal && <p className="mt-1 font-semibold">{s.goal}</p>}</div>
        {p.canEdit && <div className="flex flex-wrap gap-2"><Button look="bare" onClick={() => setOpen('edit')}>Edit</Button>{active ? <Button onClick={() => setOpen('finish')}>Finish sprint</Button> : <Button look="bright" disabled={!tasks.length} onClick={() => setOpen('start')}>Start sprint</Button>}</div>}
      </div>
      {active && <SprintChart id={s.id} />}
      {tasks.length ? children : <p className="px-2 pt-2 text-soft">Empty so far. Use the menu next to a task below to move it here.</p>}
      {open === 'start' && (
        <Dialog title={`Start ${s.name}`} onClose={() => setOpen(null)}>
          <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); const dates = Object.fromEntries(new FormData(e.currentTarget)); act.mutate(() => api('POST', `/sprints/${s.id}/start`, dates), close) }}>
            <p>{plural(tasks.length, 'task')} to finish. The board will show just these.</p>
            <div className="grid grid-cols-2 gap-4"><Field label="Starts" type="date" name="startsOn" required defaultValue={localDay()} /><Field label="Ends" type="date" name="endsOn" required defaultValue={addDays(localDay(), 13)} /></div>
            <Button type="submit" look="bright" disabled={act.isPending} className="w-full">Start sprint</Button>
          </form>
        </Dialog>
      )}
      {open === 'finish' && (
        <Dialog title={`Finish ${s.name}`} onClose={() => setOpen(null)}>
          <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); const moveTo = new FormData(e.currentTarget).get('moveTo') || null; act.mutate(() => api('POST', `/sprints/${s.id}/complete`, { moveTo }), close) }}>
            <p className="text-lg"><strong>{done} of {tasks.length} done.</strong></p>
            {done < tasks.length && <label className="block font-bold">Move the {plural(tasks.length - done, 'unfinished task')} to<select name="moveTo" className={`${INPUT} mt-1.5 font-medium`}><option value="">The backlog</option>{next.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>}
            <Button type="submit" disabled={act.isPending} className="w-full">Finish sprint</Button>
          </form>
        </Dialog>
      )}
      {open === 'edit' && (
        <Dialog title={`Edit ${s.name}`} onClose={() => setOpen(null)}>
          <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); const data = new FormData(e.currentTarget); act.mutate(() => api('PATCH', `/sprints/${s.id}`, { name: data.get('name'), goal: data.get('goal'), ...(active && { endsOn: data.get('endsOn') }) }), close) }}>
            <Field label="Name" name="name" required maxLength={60} defaultValue={s.name} />
            <Field label="Goal (optional)" name="goal" maxLength={300} defaultValue={s.goal} />
            {active && <Field label="Ends" type="date" name="endsOn" required min={s.startsOn!} defaultValue={s.endsOn!} />}
            <div className="flex flex-wrap justify-between gap-2">{!active && <Button look="bare" className="text-brick" onClick={() => act.mutate(() => api('DELETE', `/sprints/${s.id}`), close)}>Delete sprint</Button>}<Button type="submit" disabled={act.isPending} className="ml-auto">Save changes</Button></div>
          </form>
        </Dialog>
      )}
    </section>
  )
}

// ---- List ----
const RANK: Record<Priority, number> = { urgent: 0, high: 1, medium: 2, low: 3 }
const SORTS = {
  Task: (a: TaskSummary, b: TaskSummary) => a.title.localeCompare(b.title),
  Column: () => 0,
  Who: (a: TaskSummary, b: TaskSummary) => (a.assignee?.name ?? '\uffff').localeCompare(b.assignee?.name ?? '\uffff'),
  Priority: (a: TaskSummary, b: TaskSummary) => RANK[a.priority] - RANK[b.priority],
  Due: (a: TaskSummary, b: TaskSummary) => (a.dueOn ?? '9').localeCompare(b.dueOn ?? '9'),
}
type SortKey = keyof typeof SORTS

function List({ p, tasks, team }: { p: ProjectDetail; tasks: TaskSummary[]; team: TeamDetail }) {
  const link = useTaskLink()
  const act = useAct()
  const [sort, setSort] = useState<{ by: SortKey; down: boolean }>({ by: 'Column', down: false })
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const rows = tasks.toSorted(SORTS[sort.by])
  if (sort.down) rows.reverse()
  const chosen = rows.filter((t) => picked.has(t.id)).map((t) => t.id)
  const bulk = (body: object, done: string) => act.mutate(() => api('POST', `/projects/${p.id}/tasks/bulk`, { ids: chosen, ...body }), { onSuccess: () => { toast(`${plural(chosen.length, 'task')} ${done}.`); setPicked(new Set()) } })
  if (!tasks.length) return <Empty art="search" title="No tasks here"><p>Nothing matches, or nothing has been added yet.</p></Empty>
  const menu = (label: string, options: [string, string][], change: (value: string) => object) => (
    <select aria-label={label} value="" onChange={(e) => bulk({ changes: change(e.target.value) }, 'changed')} className="min-h-10 max-w-36 rounded-full bg-panel px-3 font-bold text-ink"><option value="" disabled>{label}</option>{options.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select>
  )
  return (
    <>
      {chosen.length > 0 && (
        <div role="group" aria-label="Change the picked tasks" className="settle sticky top-16 z-10 mb-3 flex flex-wrap items-center gap-2 rounded-3xl bg-solid p-2.5 pl-5 text-white lg:top-3">
          <strong className="mr-auto">{chosen.length} picked</strong>
          {menu('Move to', p.columns.map((c) => [c.id, c.name]), (columnId) => ({ columnId }))}
          {menu('Give to', [['none', 'No one'], ...canTake(team, p).map((m): [string, string] => [m.userId, m.name])], (v) => ({ assigneeId: v === 'none' ? null : v }))}
          {menu('Priority', PRIORITIES.map((x) => [x, PRIORITY_NAMES[x]]), (priority) => ({ priority }))}
          {menu('Sprint', [['none', 'Backlog'], ...p.sprints.filter((s) => s.state !== 'done').map((s): [string, string] => [s.id, s.name])], (v) => ({ sprintId: v === 'none' ? null : v }))}
          <ConfirmButton look="glass" aria-label="Delete picked tasks" title={`Delete ${plural(chosen.length, 'task')}?`} detail="Their comments, files and time go too. It can't be undone." action="Delete" onConfirm={() => bulk({ remove: true }, 'deleted')}><Trash2 aria-hidden className="size-5" /></ConfirmButton>
        </div>
      )}
      <div className="scroll-thin overflow-x-auto rounded-3xl bg-panel p-2 sm:p-3">
        <table className="w-full min-w-[44rem] text-left">
          <thead><tr>
            {p.canEdit && <th className="w-12 pl-3"><input type="checkbox" aria-label="Pick all tasks" checked={chosen.length === rows.length} ref={(el) => { if (el) el.indeterminate = chosen.length > 0 && chosen.length < rows.length }} onChange={(e) => setPicked(new Set(e.target.checked ? rows.slice(0, 100).map((t) => t.id) : []))} className="size-5 align-middle" /></th>}
            {(Object.keys(SORTS) as SortKey[]).map((k) => (
              <Fragment key={k}><th aria-sort={sort.by === k ? (sort.down ? 'descending' : 'ascending') : undefined}><button type="button" onClick={() => setSort({ by: k, down: sort.by === k && !sort.down })} className="flex min-h-11 items-center gap-1 rounded-xl px-3 font-bold text-soft hover:text-ink">{k}{sort.by === k && (sort.down ? <ArrowDown aria-hidden className="size-4" /> : <ArrowUp aria-hidden className="size-4" />)}</button></th>
                {k === 'Task' && p.fields.map((f) => <th key={f.id} className="px-3 font-bold whitespace-nowrap text-soft">{f.name}</th>)}</Fragment>
            ))}
          </tr></thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.id} className="border-t border-line hover:bg-mist">
                {p.canEdit && <td className="pl-3"><input type="checkbox" aria-label={`Pick ${t.title}`} checked={picked.has(t.id)} onChange={() => setPicked((s) => { const n = new Set(s); if (!n.delete(t.id)) n.add(t.id); return n })} className="size-5 align-middle" /></td>}
                <td className="px-3 py-2.5"><Link to={link(t.id)} className="block rounded-md"><span className={`block font-bold break-words ${t.kind === 'done' ? 'text-soft line-through' : ''}`}>{t.title}</span><span className="text-sm text-soft">{t.key}{t.blocked && ', blocked'}{t.labels.length > 0 && `, ${t.labels.join(', ')}`}</span></Link></td>
                {p.fields.map((f) => <td key={f.id} className="max-w-48 px-3 break-words">{fieldText(f, t)}</td>)}
                <td className="px-3 whitespace-nowrap">{t.column}</td>
                <td className="px-3">{t.assignee ? <span className="flex items-center gap-2 whitespace-nowrap"><Avatar name={t.assignee.name} id={t.assignee.userId} className="size-7 text-[0.7rem]" />{t.assignee.name}</span> : <span className="text-soft">No one yet</span>}</td>
                <td className="px-3 whitespace-nowrap"><PriorityMark priority={t.priority} named /></td>
                <td className="px-3">{t.dueOn && (isLate(t) || t.kind !== 'done' ? <Due task={t} /> : <span className="text-sm text-soft">{dateOf(t.dueOn)}</span>)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}

const fieldText = (f: ProjectField, t: TaskSummary) => { const v = t.fields[f.id]; return v === undefined ? null : f.kind === 'date' ? dateOf(String(v)) : f.kind === 'number' ? Number(v).toLocaleString() : v }

// ---- Settings ----
const FIELD_NAMES: Record<FieldKind, string> = { text: 'Text', number: 'Number', date: 'Date', choice: 'A choice' }

function OwnFields({ p }: { p: ProjectDetail }) {
  const act = useAct()
  const [kind, setKind] = useState<FieldKind>('text')
  return (
    <section aria-labelledby="fields" className="rounded-3xl bg-panel p-5 sm:p-6">
      <h2 id="fields" className="text-2xl">Your own fields</h2><p className="mt-1 text-soft">Something every task here should have, such as a cost, a contact or a size.</p>
      <ul className="mt-3">{p.fields.map((f) => <li key={f.id} className="settle flex min-h-12 items-center gap-3"><strong className="min-w-0 break-words">{f.name}</strong><span className="min-w-0 flex-1 break-words text-soft">{FIELD_NAMES[f.kind]}{f.options.length > 0 && `: ${f.options.join(', ')}`}</span><ConfirmButton look="bare" className="px-3" aria-label={`Remove ${f.name}`} title={`Remove ${f.name}?`} detail="What was filled in for it goes too, on every task here." action="Remove" onConfirm={() => act.mutate(() => api('DELETE', `/projects/${p.id}/fields/${f.id}`))}><Trash2 aria-hidden className="size-5" /></ConfirmButton></li>)}</ul>
      <form className="mt-3 flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); const form = e.currentTarget, data = new FormData(form); act.mutate(() => api('POST', `/projects/${p.id}/fields`, { name: data.get('name'), kind, options: String(data.get('options') ?? '').split(',').map((o) => o.trim()).filter(Boolean) }), { onSuccess: () => form.reset() }) }}>
        <input name="name" required maxLength={40} aria-label="New field name" placeholder="New field" className={`${INPUT} min-w-0 flex-1 basis-40`} />
        <select aria-label="Kind of field" value={kind} onChange={(e) => setKind(e.target.value as FieldKind)} className={`${INPUT} w-auto!`}>{FIELD_KINDS.map((k) => <option key={k} value={k}>{FIELD_NAMES[k]}</option>)}</select>
        {kind === 'choice' && <input name="options" required aria-label="Choices, separated by commas" placeholder="Small, Medium, Large" className={`${INPUT} order-last basis-full`} />}
        <Button type="submit" look="quiet" disabled={act.isPending}>Add field</Button>
      </form>
    </section>
  )
}

function SaveTemplate({ p }: { p: ProjectDetail }) {
  const act = useAct()
  const saved = useQuery(templatesQuery(p.teamId)).data ?? []
  return (
    <section aria-labelledby="template" className="rounded-3xl bg-panel p-5 sm:p-6">
      <h2 id="template" className="text-2xl">Use this again</h2><p className="mt-1 text-soft">Saves the columns, fields and tasks as a template for your team. People, dates, comments and files are left out.</p>
      <form className="mt-4 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); const form = e.currentTarget, name = new FormData(form).get('name'); act.mutate(() => api('POST', `/projects/${p.id}/template`, { name }), { onSuccess: () => { form.reset(); toast('Saved. Pick it when you start a project.') } }) }}><input name="name" required maxLength={60} aria-label="Template name" placeholder="Template name" defaultValue={p.name} className={`${INPUT} min-w-0 flex-1 basis-48`} /><Button type="submit" look="quiet" disabled={act.isPending}>Save as template</Button></form>
      {saved.length > 0 && <ul aria-label="Saved templates" className="mt-3">{saved.map((t) => <li key={t.id} className="settle flex min-h-12 items-center gap-3"><strong className="min-w-0 break-words">{t.name}</strong><span className="min-w-0 flex-1 text-soft">{plural(t.tasks, 'task')}{t.by && `, saved by ${t.by}`}</span><ConfirmButton look="bare" className="px-3" aria-label={`Delete the template ${t.name}`} title={`Delete ${t.name}?`} detail="Projects already made from it stay as they are." action="Delete" onConfirm={() => act.mutate(() => api('DELETE', `/templates/${t.id}`))}><Trash2 aria-hidden className="size-5" /></ConfirmButton></li>)}</ul>}
    </section>
  )
}

const KIND_NAMES: Record<ColumnKind, string> = { todo: 'Not started', doing: 'In progress', done: 'Finished' }

function ProjectSettings({ p, team }: { p: ProjectDetail; team: TeamDetail }) {
  const act = useAct()
  const navigate = useNavigate()
  const [look, setLook] = useState(p.look), [shape, setShape] = useState(p.shape)
  const guests = team.members.filter((m) => m.role === 'guest')
  const saveColumn = (c: Column, change: Partial<Column>) => act.mutate(() => api('PATCH', `/columns/${c.id}`, { name: c.name, kind: c.kind, wipLimit: c.wipLimit, ...change }))
  const shift = (i: number, by: number) => {
    const ids = p.columns.map((c) => c.id)
    ;[ids[i], ids[i + by]] = [ids[i + by]!, ids[i]!]
    act.mutate(() => api('POST', `/projects/${p.id}/columns/order`, { ids }))
  }
  const box = 'rounded-3xl bg-panel p-5 sm:p-6'
  return (
    <div className="grid max-w-3xl gap-3">
      {p.canManage && (
        <form className={`${box} space-y-5`} onSubmit={(e) => { e.preventDefault(); const name = new FormData(e.currentTarget).get('name'); act.mutate(() => api('PATCH', `/projects/${p.id}`, { name, look, shape }).then(() => void toast('Saved.'))) }}>
          <Field label="Project name" name="name" defaultValue={p.name} required maxLength={60} />
          <BalloonPicker look={look} shape={shape} onChange={(l, s) => { setLook(l); setShape(s) }} />
          <Button type="submit" disabled={act.isPending}>Save changes</Button>
        </form>
      )}
      <section aria-labelledby="columns" className={box}>
        <h2 id="columns" className="text-2xl">Columns</h2>
        <p className="mt-1 text-soft">A limit is a reminder not to take on too much. It turns coral when you go over it.</p>
        <ul className="mt-4 space-y-4 sm:space-y-2">
          {p.columns.map((c, i) => (
            <li key={c.id} className="settle flex flex-wrap items-center gap-2">
              <input key={c.name} aria-label={`Name of column ${i + 1}`} defaultValue={c.name} maxLength={40} onBlur={(e) => { const name = e.target.value.trim(); if (name && name !== c.name) saveColumn(c, { name }); else e.target.value = c.name }} className={`${INPUT} min-w-0 flex-1 basis-40`} />
              <select aria-label={`Meaning of ${c.name}`} value={c.kind} onChange={(e) => saveColumn(c, { kind: e.target.value as ColumnKind })} className={`${INPUT} w-auto!`}>{Object.entries(KIND_NAMES).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>
              <input key={c.wipLimit} type="number" min={1} max={999} aria-label={`Limit for ${c.name}`} placeholder="No limit" defaultValue={c.wipLimit ?? ''} onBlur={(e) => { const wipLimit = e.target.value ? Number(e.target.value) : null; if (e.target.validity.valid && wipLimit !== c.wipLimit) saveColumn(c, { wipLimit }) }} className={`${INPUT} w-28!`} />
              <span className="flex"><Button look="bare" className="px-3" aria-label={`Move ${c.name} left`} disabled={i === 0 || act.isPending} onClick={() => shift(i, -1)}><ArrowUp aria-hidden className="size-5" /></Button><Button look="bare" className="px-3" aria-label={`Move ${c.name} right`} disabled={i === p.columns.length - 1 || act.isPending} onClick={() => shift(i, 1)}><ArrowDown aria-hidden className="size-5" /></Button><Button look="bare" className="px-3" aria-label={`Delete ${c.name}`} disabled={act.isPending} onClick={() => act.mutate(() => api('DELETE', `/columns/${c.id}`))}><Trash2 aria-hidden className="size-5" /></Button></span>
            </li>
          ))}
        </ul>
        <form className="mt-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); const form = e.currentTarget; const name = new FormData(form).get('name'); act.mutate(() => api('POST', `/projects/${p.id}/columns`, { name, kind: 'doing' }), { onSuccess: () => form.reset() }) }}><input name="name" required maxLength={40} aria-label="New column name" placeholder="New column" className={INPUT} /><Button type="submit" look="quiet">Add column</Button></form>
      </section>
      <OwnFields p={p} />
      <SaveTemplate p={p} />
      {p.canManage && guests.length > 0 && (
        <section aria-labelledby="guests" className={box}>
          <h2 id="guests" className="text-2xl">Guests in this project</h2><p className="mt-1 text-soft">Guests see only the projects you add them to. They can comment, but not change tasks.</p>
          <ul className="mt-3">{guests.map((g) => <li key={g.userId}><label className="flex min-h-12 cursor-pointer items-center gap-3 font-semibold"><input type="checkbox" className="size-5" checked={p.guestIds.includes(g.userId)} disabled={act.isPending} onChange={(e) => { const added = e.target.checked; act.mutate(() => api('PUT', `/projects/${p.id}/guests/${g.userId}`, { added })) }} /><Avatar name={g.name} id={g.userId} />{g.name}</label></li>)}</ul>
        </section>
      )}
      {p.canManage && <section aria-label="Delete project" className={box}><ConfirmButton look="danger" title={`Delete ${p.name}?`} detail="Every task, comment, file and hour in it goes, for everyone. It can't be undone." action="Delete project" onConfirm={() => act.mutate(() => api('DELETE', `/projects/${p.id}`), { onSuccess: () => { navigate(`/t/${team.id}/projects`); void queries.invalidateQueries({ queryKey: ['projects'] }) } })}>Delete project</ConfirmButton></section>}
    </div>
  )
}
