import {
  duration, PRIORITIES, REPEATS, TASK_TYPES, type ProjectField, type Repeat, type Activity, type CreateTaskInput, type Priority, type ProjectDetail, type ProjectSummary, type TaskDetail, type TaskSummary, type TaskType, type TeamDetail, type UpdateTaskInput,
} from '@collabtask/shared'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { Ban, Bookmark, HandHelping, Repeat2, Bug, ChevronsUp, ChevronUp, Equal, ChevronDown, Layers, MessageCircle, Paperclip, Play, SquareCheckBig, Trash2, X, type LucideIcon } from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { activityQuery, api, auth, channelsQuery, projectQuery, taskQuery, tasksQuery, timerQuery, upload } from './api.ts'
import { Composer, Files, Words } from './compose.tsx'
import { dateOf, dayName, isLate, localDay, when } from './format.ts'
import { madeTask, newTask, useTaskLink } from './state.ts'
import { Avatar, Button, ConfirmButton, Dialog, ErrorNote, Field, INPUT, Loading, TaskTick, useAct } from './ui.tsx'

export const TYPE_NAMES: Record<TaskType, string> = { task: 'Task', bug: 'Bug', story: 'Story', epic: 'Epic' }
export const PRIORITY_NAMES: Record<Priority, string> = { low: 'Low', medium: 'Medium', high: 'High', urgent: 'Urgent' }
const TYPE_ICONS: Record<TaskType, LucideIcon> = { task: SquareCheckBig, bug: Bug, story: Bookmark, epic: Layers }
const PRIORITY_ICONS: Record<Priority, LucideIcon> = { low: ChevronDown, medium: Equal, high: ChevronUp, urgent: ChevronsUp }
export const REPEAT_NAMES: Record<Repeat, string> = { daily: 'Every day', weekdays: 'Every weekday', weekly: 'Every week', monthly: 'Every month' }
export const TypeIcon = ({ type }: { type: TaskType }) => { const Icon = TYPE_ICONS[type]; return <Icon aria-label={TYPE_NAMES[type]} className="size-4 shrink-0" /> }
export const PriorityMark = ({ priority, named }: { priority: Priority; named?: boolean }) => {
  const Icon = PRIORITY_ICONS[priority]
  return <span title={`${PRIORITY_NAMES[priority]} priority`} className={`inline-flex items-center gap-1 ${priority === 'urgent' ? 'font-bold text-brick' : priority === 'high' ? 'font-bold' : 'text-soft'}`}><Icon aria-hidden className="size-4" strokeWidth={2.6} />{named ? PRIORITY_NAMES[priority] : <span className="sr-only">{PRIORITY_NAMES[priority]} priority</span>}</span>
}
export const Due = ({ task }: { task: Pick<TaskSummary, 'dueOn' | 'kind'> }) => {
  if (!task.dueOn) return null
  const now = task.kind !== 'done' && task.dueOn <= localDay()
  return <time dateTime={task.dueOn} className={`inline-flex items-center gap-1 text-sm font-semibold whitespace-nowrap ${now ? 'rounded-full bg-coral px-2.5 py-0.5 text-deep' : 'text-soft'}`}>{isLate(task) ? `Late, ${dateOf(task.dueOn)}` : dayName(task.dueOn)}</time>
}

/** The small facts about a task, on a card or in a row. */
export const TaskFacts = ({ task: t }: { task: TaskSummary }) => (
  <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-soft">
    <span className="flex items-center gap-1.5 font-semibold"><TypeIcon type={t.type} />{t.key}</span>
    <PriorityMark priority={t.priority} />
    {t.promised && t.kind !== 'done' && <span className="flex items-center gap-1 font-semibold text-ink"><HandHelping aria-hidden className="size-4" />Promised</span>}
    {t.repeat && <span title={REPEAT_NAMES[t.repeat]} className="flex items-center"><Repeat2 aria-hidden className="size-4" /><span className="sr-only">Repeats: {REPEAT_NAMES[t.repeat]}</span></span>}
    {t.blocked && <span className="flex items-center gap-1 font-bold text-brick"><Ban aria-hidden className="size-4" />Blocked</span>}
    {t.subtasks > 0 && <span title="Subtasks done">{t.subtasksDone}/{t.subtasks}<span className="sr-only"> subtasks done</span></span>}
    {t.comments > 0 && <span className="flex items-center gap-1"><MessageCircle aria-hidden className="size-4" />{t.comments}<span className="sr-only"> comments</span></span>}
    {t.estimate !== null && <span title="Estimate">{t.estimate} pts</span>}
    {t.labels.map((l) => <span key={l} className="rounded-full bg-haze px-2 font-semibold text-ink-soft">{l}</span>)}
  </span>
)

/** People who can see a project, so they can be given its tasks. */
export const canTake = (team: TeamDetail, project?: Pick<ProjectDetail, 'guestIds'>) => team.members.filter((m) => m.role !== 'guest' || project?.guestIds.includes(m.userId))

// ---- A new task ----
export function NewTaskWindow({ team, projects }: { team: TeamDetail; projects: ProjectSummary[] }) {
  const start = newTask.use()
  if (!start) return null
  return (
    <Dialog title={start.parentId ? 'New subtask' : 'New task'} onClose={() => newTask.set(null)}>
      {projects.length ? <NewTaskForm team={team} projects={projects} start={start} /> : <p>Tasks live in a project. Start one first, then come back to this.</p>}
    </Dialog>
  )
}
export const LAST_PROJECT = 'collabtask:last-project'
function NewTaskForm({ team, projects, start }: { team: TeamDetail; projects: ProjectSummary[]; start: Partial<CreateTaskInput> & { projectId?: string } }) {
  const { projectId: startProject, ...fixed } = start
  const last = localStorage.getItem(LAST_PROJECT)
  const [projectId, setProjectId] = useState(startProject ?? projects.find((p) => p.id === last)?.id ?? projects[0]!.id)
  const project = useQuery(projectQuery(projectId)).data
  const form = useRef<HTMLFormElement>(null)
  const act = useAct<{ id: string; key: string }>()
  return (
    <form
      ref={form} className="space-y-5" onSubmit={(e) => {
        e.preventDefault()
        const data = new FormData(e.currentTarget)
        const input: CreateTaskInput = {
          ...fixed, title: String(data.get('title')), description: String(data.get('description')), priority: data.get('priority') as Priority, type: data.get('type') as TaskType,
          assigneeId: String(data.get('assignee')) || null, dueOn: String(data.get('due')) || null, repeat: (String(data.get('repeat')) || null) as Repeat | null,
        }
        act.mutate(() => api('POST', `/projects/${projectId}/tasks`, input), {
          onSuccess: ({ id, key }) => {
            localStorage.setItem(LAST_PROJECT, projectId)
            Object.assign(madeTask, { id, from: form.current?.getBoundingClientRect() })
            newTask.set(null)
            toast(`${key} is on the board.`)
          },
        })
      }}
    >
      <Field label="What needs doing?" name="title" defaultValue={start.title} required maxLength={200} />
      <div className="grid gap-4 sm:grid-cols-2">
        {!startProject && <label className="font-bold">Project<select value={projectId} onChange={(e) => setProjectId(e.target.value)} className={`${INPUT} mt-1.5 font-medium`}>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
        <label className="font-bold">Who<select name="assignee" key={project?.id} defaultValue={start.assigneeId ?? ''} className={`${INPUT} mt-1.5 font-medium`}><option value="">No one yet</option>{canTake(team, project).map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}</select></label>
        <label className="font-bold">Due<input type="date" name="due" defaultValue={start.dueOn ?? ''} className={`${INPUT} mt-1.5 font-medium`} /></label>
        <label className="font-bold">Priority<select name="priority" defaultValue="medium" className={`${INPUT} mt-1.5 font-medium`}>{PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_NAMES[p]}</option>)}</select></label>
        <label className="font-bold">Type<select name="type" defaultValue="task" className={`${INPUT} mt-1.5 font-medium`}>{TASK_TYPES.map((t) => <option key={t} value={t}>{TYPE_NAMES[t]}</option>)}</select></label>
        <label className="font-bold">Repeats<select name="repeat" defaultValue="" className={`${INPUT} mt-1.5 font-medium`}><option value="">Never</option>{REPEATS.map((x) => <option key={x} value={x}>{REPEAT_NAMES[x]}</option>)}</select></label>
      </div>
      <label className="block font-bold">Details (optional)<textarea name="description" maxLength={20000} className={`${INPUT} mt-1.5 field-sizing-content max-h-60 min-h-24 py-2.5 font-medium`} /></label>
      <Button type="submit" look="bright" disabled={act.isPending} className="w-full">Create task</Button>
    </form>
  )
}

// ---- One task, with everything about it ----
export function TaskWindow({ id, team, onClose }: { id: string; team: TeamDetail; onClose: () => void }) {
  const task = useQuery(taskQuery(id))
  return (
    <Dialog title={task.data?.key ?? 'Task'} onClose={onClose} side>
      {task.isPending ? <Loading /> : task.data ? <TaskBody t={task.data} team={team} onClose={onClose} /> : <ErrorNote>{task.error?.message}</ErrorNote>}
    </Dialog>
  )
}

const Row = ({ label, children }: { label: string; children: ReactNode }) => <label className="font-bold">{label}<span className="mt-1.5 block font-medium">{children}</span></label>
const Head = ({ children, action }: { children: ReactNode; action?: ReactNode }) => <div className="mb-2 flex items-center justify-between gap-3"><h3 className="text-xl font-extrabold tracking-tight">{children}</h3>{action}</div>

/** One of the project's own fields. Saves when you leave it. */
function FieldInput({ field: f, value, className, onSave }: { field: ProjectField; value?: string | number; className: string; onSave: (value: string | number | null) => void }) {
  if (f.kind === 'choice') return <select value={value ?? ''} onChange={(e) => onSave(e.target.value || null)} className={className}><option value="">Not set</option>{f.options.map((o) => <option key={o}>{o}</option>)}</select>
  return (
    <input
      key={value} type={f.kind === 'text' ? 'text' : f.kind} step="any" maxLength={500} defaultValue={value ?? ''} className={className}
      onBlur={(e) => { const next = e.target.value.trim() === '' ? null : f.kind === 'number' ? Number(e.target.value) : e.target.value.trim(); if (e.target.validity.valid && next !== (value ?? null)) onSave(next) }}
    />
  )
}

function TaskBody({ t, team, onClose }: { t: TaskDetail; team: TeamDetail; onClose: () => void }) {
  const me = auth.useSession().data?.user.id
  const link = useTaskLink()
  const project = useQuery(projectQuery(t.projectId)).data
  const siblings = useQuery(tasksQuery(t.projectId)).data ?? []
  const channels = useQuery(channelsQuery(team.id)).data
  const act = useAct()
  const [describing, setDescribing] = useState(false)
  const [tab, setTab] = useState<'comments' | 'history'>('comments')
  const [linking, setLinking] = useState('blocks')
  const edit = t.canEdit
  const save = (change: UpdateTaskInput) => act.mutate(() => api('PATCH', `/tasks/${t.id}`, change))
  const others = siblings.filter((s) => s.id !== t.id)
  const select = `${INPUT} disabled:bg-mist disabled:text-ink`
  const attach = async (files: Iterable<File>) => {
    for (const file of files) await upload(`/tasks/${t.id}/files`, file).catch((error) => void toast(error.message))
  }

  return (
    <div className="space-y-8">
      <div>
        <div className="flex items-start gap-3.5">
          <span className="pt-2.5"><TaskTick task={{ ...t, done: t.kind === 'done' }} disabled={!edit} /></span>
          <textarea
            key={t.title} aria-label="Title" defaultValue={t.title} readOnly={!edit} rows={1} maxLength={200}
            onBlur={(e) => { const title = e.target.value.replace(/\s+/g, ' ').trim(); if (title && title !== t.title) save({ title }); else e.target.value = t.title }}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur() } }}
            className={`field-sizing-content -mx-2 w-full resize-none rounded-xl px-2 py-1 text-3xl leading-tight font-extrabold tracking-tight ${edit ? 'hover:bg-mist focus:bg-mist' : ''} ${t.kind === 'done' ? 'text-soft' : ''}`}
          />
        </div>
        <p className="mt-2 pl-9.5 text-soft">
          <Link to={`/t/${team.id}/p/${t.projectId}/board`} onClick={onClose} className="font-bold text-ink underline underline-offset-4">{t.projectName}</Link>
          {t.reporter && `, added by ${t.reporter.name} ${when(t.createdAt)}`}
          {t.source && <>, from <Link to={`/t/${team.id}/chat/${t.source.channelId}?thread=${t.source.messageId}`} className="font-bold text-ink underline underline-offset-4">{channels?.find((c) => c.id === t.source!.channelId)?.name ?? t.source.channelName}</Link></>}
        </p>
        {t.promised && t.kind !== 'done' && <p className="mt-3 flex items-center gap-2 rounded-2xl bg-lime-soft px-4 py-2.5 font-semibold"><HandHelping aria-hidden className="size-5 shrink-0" />{t.assignee?.userId === me ? 'You promised' : `${t.assignee?.name ?? 'Someone'} promised`} this in chat{t.dueOn ? ` by ${dateOf(t.dueOn)}` : ''}.</p>}
        {t.blocked && <p className="mt-3 flex items-center gap-2 rounded-2xl bg-coral-soft px-4 py-2.5 font-semibold text-brick"><Ban aria-hidden className="size-5 shrink-0" />Waiting on another task. See “Linked tasks” below.</p>}
      </div>

      <fieldset disabled={!edit} className="grid gap-4 sm:grid-cols-2">
        <Row label="Column"><select value={t.columnId} onChange={(e) => save({ columnId: e.target.value })} className={select}>{project?.columns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Row>
        <Row label="Who">
          <select value={t.assignee?.userId ?? ''} onChange={(e) => save({ assigneeId: e.target.value || null })} className={select}><option value="">No one yet</option>{canTake(team, project).map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}</select>
        </Row>
        <Row label="Starts"><input type="date" key={t.startsOn} defaultValue={t.startsOn ?? ''} max={t.dueOn ?? undefined} onBlur={(e) => { const startsOn = e.target.value || null; if (e.target.validity.valid && startsOn !== t.startsOn) save({ startsOn }) }} className={select} /></Row>
        <Row label="Due"><input type="date" key={t.dueOn} defaultValue={t.dueOn ?? ''} onBlur={(e) => { const dueOn = e.target.value || null; if (e.target.validity.valid && dueOn !== t.dueOn) save({ dueOn }) }} className={select} /></Row>
        <Row label="Priority"><select value={t.priority} onChange={(e) => save({ priority: e.target.value as Priority })} className={select}>{PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_NAMES[p]}</option>)}</select></Row>
        <Row label="Repeats"><select value={t.repeat ?? ''} onChange={(e) => save({ repeat: (e.target.value || null) as Repeat | null })} className={select}><option value="">Never</option>{REPEATS.map((x) => <option key={x} value={x}>{REPEAT_NAMES[x]}</option>)}</select></Row>
        <Row label="Type"><select value={t.type} onChange={(e) => save({ type: e.target.value as TaskType })} className={select}>{TASK_TYPES.map((x) => <option key={x} value={x}>{TYPE_NAMES[x]}</option>)}</select></Row>
        <Row label="Sprint"><select value={t.sprintId ?? ''} onChange={(e) => save({ sprintId: e.target.value || null })} className={select}><option value="">None (backlog)</option>{project?.sprints.filter((s) => s.state !== 'done' || s.id === t.sprintId).map((s) => <option key={s.id} value={s.id} disabled={s.state === 'done'}>{s.name}</option>)}</select></Row>
        <Row label="Points"><input type="number" min={0} max={999} key={t.estimate} defaultValue={t.estimate ?? ''} placeholder="How big is it?" onBlur={(e) => { const estimate = e.target.value === '' ? null : Number(e.target.value); if (e.target.validity.valid && estimate !== t.estimate) save({ estimate }) }} className={select} /></Row>
        <Row label="Part of"><select value={t.parent?.id ?? ''} onChange={(e) => save({ parentId: e.target.value || null })} className={select}><option value="">Nothing bigger</option>{others.filter((s) => s.parentId !== t.id).map((s) => <option key={s.id} value={s.id}>{s.key} {s.title}</option>)}</select></Row>
        {project?.fields.map((f) => <Row key={f.id} label={f.name}><FieldInput field={f} value={t.fields[f.id]} className={select} onSave={(value) => save({ fields: { [f.id]: value } })} /></Row>)}
        <div className="sm:col-span-2">
          <Row label="Labels"><input key={t.labels.join()} defaultValue={t.labels.join(', ')} placeholder="Separate with commas" onBlur={(e) => { const labels = e.target.value.split(',').map((l) => l.trim()).filter(Boolean); if (labels.join() !== t.labels.join()) save({ labels }) }} className={select} /></Row>
        </div>
      </fieldset>

      <section aria-label="Details">
        <Head action={edit && !describing && t.description && <Button look="quiet" onClick={() => setDescribing(true)}>Edit</Button>}>Details</Head>
        {describing ? (
          <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); const description = String(new FormData(e.currentTarget).get('description')); act.mutate(() => api('PATCH', `/tasks/${t.id}`, { description }), { onSuccess: () => setDescribing(false) }) }}>
            <textarea name="description" aria-label="Details" autoFocus defaultValue={t.description} maxLength={20000} className={`${INPUT} field-sizing-content min-h-32 py-3 leading-relaxed`} />
            <div className="flex gap-2"><Button type="submit" disabled={act.isPending}>Save</Button><Button look="quiet" onClick={() => setDescribing(false)}>Cancel</Button></div>
          </form>
        ) : t.description ? <div className="max-w-[75ch] leading-relaxed break-words"><Words text={t.description} mentions={[]} /></div>
          : edit ? <button type="button" onClick={() => setDescribing(true)} className="min-h-11 w-full rounded-2xl bg-mist px-4 text-left text-soft hover:bg-haze">Add details</button> : <p className="text-soft">None.</p>}
      </section>

      {(edit || t.children.length > 0) && (
        <section aria-label="Subtasks">
          <Head>Subtasks {t.children.length > 0 && <span className="font-semibold text-soft">{t.children.filter((c) => c.done).length} of {t.children.length}</span>}</Head>
          <ul>{t.children.map((c) => <li key={c.id} className="settle flex min-h-11 items-center gap-3"><TaskTick task={c} disabled={!edit} /><Link to={link(c.id)} className={`min-w-0 flex-1 py-2 font-semibold break-words hover:underline ${c.done ? 'text-soft line-through' : ''}`}>{c.title}</Link><span className="text-sm text-soft">{c.key}</span></li>)}</ul>
          {edit && (
            <form className="mt-1" onSubmit={(e) => { e.preventDefault(); const form = e.currentTarget; const title = String(new FormData(form).get('title')); act.mutate(() => api('POST', `/projects/${t.projectId}/tasks`, { title, parentId: t.id, sprintId: t.sprintId }), { onSuccess: () => form.reset() }) }}>
              <input name="title" required maxLength={200} aria-label="Add a subtask" placeholder="Add a subtask, then press Enter" className={INPUT} />
            </form>
          )}
        </section>
      )}

      <Time t={t} />

      <section aria-label="Files">
        <Head action={<label className="press inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full bg-panel px-4 font-bold ring-1 ring-line ring-inset hover:bg-mist has-focus-visible:outline-3 has-focus-visible:outline-sky"><Paperclip aria-hidden className="size-4" />Add files<input type="file" multiple className="sr-only" onChange={(e) => { void attach([...(e.target.files ?? [])]); e.target.value = '' }} /></label>}>Files</Head>
        {t.files.length ? <Files files={t.files} onRemove={edit ? (f) => act.mutate(() => api('DELETE', `/files/${f.id}`)) : undefined} /> : <p className="text-soft">Up to 5 MB each.</p>}
      </section>

      {(edit || t.links.length > 0) && (
        <section aria-label="Linked tasks">
          <Head>Linked tasks</Head>
          <ul>{t.links.map((l) => <li key={l.id} className="flex min-h-11 items-center gap-3"><span className={`w-24 shrink-0 text-sm font-bold ${l.how === 'blocked by' && !l.done ? 'text-brick' : 'text-soft'}`}>{l.how}</span><Link to={link(l.id)} className={`min-w-0 flex-1 font-semibold break-words hover:underline ${l.done ? 'text-soft line-through' : ''}`}>{l.key} {l.title}</Link>{edit && <button type="button" aria-label={`Unlink ${l.key}`} onClick={() => act.mutate(() => api('DELETE', `/tasks/${t.id}/links/${l.id}`))} className="press grid size-10 place-items-center rounded-full hover:bg-mist"><X aria-hidden className="size-4" /></button>}</li>)}</ul>
          {edit && others.length > 0 && (
            <div className="mt-1 flex flex-wrap gap-2">
              <select aria-label="How they are linked" value={linking} onChange={(e) => setLinking(e.target.value)} className={`${INPUT} max-w-40`}><option value="blocks">Blocks</option><option value="blocked">Blocked by</option><option value="relates">Relates to</option></select>
              <select aria-label="Task to link" value="" onChange={(e) => { const other = e.target.value; act.mutate(() => (linking === 'blocked' ? api('POST', `/tasks/${other}/links`, { toId: t.id, kind: 'blocks' }) : api('POST', `/tasks/${t.id}/links`, { toId: other, kind: linking }))) }} className={`${INPUT} min-w-0 flex-1 basis-48`}>
                <option value="" disabled>Pick a task</option>{others.filter((s) => !t.links.some((l) => l.id === s.id)).map((s) => <option key={s.id} value={s.id}>{s.key} {s.title}</option>)}
              </select>
            </div>
          )}
        </section>
      )}

      <section aria-label="Comments and history">
        <div className="mb-3 flex w-fit gap-1 rounded-full bg-haze p-1">
          {(['comments', 'history'] as const).map((x) => <button key={x} type="button" aria-pressed={tab === x} onClick={() => setTab(x)} className="press min-h-10 rounded-full px-4 font-bold aria-pressed:bg-panel">{x === 'comments' ? `Comments ${t.comment.length || ''}` : 'History'}</button>)}
        </div>
        {tab === 'history' ? <TaskHistory t={t} team={team} /> : (
          <>
            <ul className="mb-3 space-y-4">
              {t.comment.map((c) => (
                <li key={c.id} className="settle flex gap-3">
                  <Avatar name={c.author?.name ?? '?'} id={c.author?.userId} />
                  <div className="min-w-0 flex-1"><p className="flex items-baseline gap-2"><strong>{c.author?.name ?? 'Someone who left'}</strong><time dateTime={c.createdAt} className="text-sm text-soft">{when(c.createdAt)}</time></p><div className="leading-relaxed break-words"><Words text={c.body} mentions={c.mentions} me={me} /></div></div>
                  {(c.author?.userId === me || project?.canManage) && <button type="button" aria-label={`Delete comment by ${c.author?.name ?? 'someone who left'}`} onClick={() => act.mutate(() => api('DELETE', `/comments/${c.id}`))} className="press grid size-10 shrink-0 place-items-center rounded-full text-soft hover:bg-mist"><Trash2 aria-hidden className="size-4" /></button>}
                </li>
              ))}
            </ul>
            <Composer id={`${t.id}-comments`} label="Add a comment" people={canTake(team, project).filter((m) => m.userId !== me)} team={team} onSend={(d) => act.mutate(() => api('POST', `/tasks/${t.id}/comments`, { body: d.body, mentions: d.mentions.map((m) => m.userId) }))} />
          </>
        )}
      </section>

      {edit && <div className="border-t border-line pt-6"><ConfirmButton look="quiet" className="text-brick" title={`Delete ${t.key}?`} detail="Its comments, files and time go too. The history keeps a note that it was here." action="Delete task" onConfirm={() => act.mutate(() => api('DELETE', `/tasks/${t.id}`), { onSuccess: onClose })}><Trash2 aria-hidden className="size-5" />Delete task</ConfirmButton></div>}
    </div>
  )
}

function Time({ t }: { t: TaskDetail }) {
  const running = useQuery(timerQuery).data?.timer?.taskId === t.id
  const act = useAct()
  return (
    <section aria-label="Time" className="rounded-3xl bg-mist p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xl font-extrabold tracking-tight">{duration(t.minutes)} <span className="font-semibold text-soft">spent</span></p>
        {running ? <Button look="main" disabled={act.isPending} onClick={() => act.mutate(() => api('POST', '/timer/stop'))}>Stop timer</Button>
          : <Button look="bright" disabled={act.isPending} onClick={() => act.mutate(() => api('POST', `/tasks/${t.id}/timer`))}><Play aria-hidden className="size-4" />Start timer</Button>}
      </div>
      <LogTime taskId={t.id} />
    </section>
  )
}
/** Time added afterwards. It counts back from the end of that day, or from now if it was today. */
export function LogTime({ taskId, onDone }: { taskId: string; onDone?: () => void }) {
  const act = useAct('Time added.')
  return (
    <form
      className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => {
        e.preventDefault()
        const form = e.currentTarget, data = new FormData(form)
        const minutes = Number(data.get('hours') || 0) * 60 + Number(data.get('minutes') || 0)
        const day = String(data.get('day'))
        const end = day === localDay() ? new Date() : new Date(`${day}T17:00`)
        act.mutate(() => api('POST', `/tasks/${taskId}/time`, { startedAt: new Date(end.getTime() - minutes * 60_000).toISOString(), minutes, note: data.get('note') }), { onSuccess: () => { form.reset(); onDone?.() } })
      }}
    >
      <label className="w-20 text-sm font-bold">Hours<input type="number" name="hours" min={0} max={24} className={`${INPUT} mt-1`} /></label>
      <label className="w-22 text-sm font-bold">Minutes<input type="number" name="minutes" min={0} max={59} className={`${INPUT} mt-1`} /></label>
      <label className="text-sm font-bold">Day<input type="date" name="day" required defaultValue={localDay()} max={localDay()} className={`${INPUT} mt-1`} /></label>
      <label className="min-w-32 flex-1 text-sm font-bold">Note<input name="note" maxLength={200} className={`${INPUT} mt-1`} /></label>
      <Button type="submit" look="quiet" disabled={act.isPending}>Add time</Button>
    </form>
  )
}

function TaskHistory({ t, team }: { t: TaskDetail; team: TeamDetail }) {
  const log = useInfiniteQuery(activityQuery(team.id, { taskId: t.id }))
  if (!log.data) return <Loading />
  return (
    <>
      <ul className="space-y-3">{log.data.pages.flat().map((a) => <li key={a.id} className="flex gap-3"><Avatar name={a.actor?.name ?? 'Workflow'} id={a.actor?.userId} className="size-8 text-xs" /><p className="min-w-0 flex-1 pt-1 break-words"><Sentence a={a} short /></p><time dateTime={a.at} className="pt-1 text-sm whitespace-nowrap text-soft">{when(a.at)}</time></li>)}</ul>
      {log.hasNextPage && <Button look="quiet" className="mt-4" onClick={() => void log.fetchNextPage()}>Show older</Button>}
    </>
  )
}

/** One line of history in plain words. */
export function Sentence({ a, short }: { a: Activity; short?: boolean }) {
  const link = useTaskLink()
  const thing = short ? 'this' : a.taskId ? <Link to={link(a.taskId)} className="font-bold hover:underline">{a.title}</Link> : <strong>{a.title}</strong>
  const from = <strong>{a.from ?? 'nothing'}</strong>, to = <strong>{a.to ?? 'nothing'}</strong>
  const changed = (what: string) => <>changed the {what} of {thing} from {from} to {to}</>
  // Every line below is worked out for every kind, so this must cope with values that are not dates.
  const day = (d: string | null) => (d && (a.kind === 'due' || a.kind === 'start') ? dateOf(d) : 'nothing')
  const text: Record<Activity['kind'], ReactNode> = {
    joined: a.to ? <>joined through <strong>{a.to}</strong></> : 'joined the team',
    left: a.actor?.name === a.title ? 'left the team' : <>removed <strong>{a.title}</strong> from the team</>,
    project: <>started the project {thing}</>, created: <>added {thing}</>, deleted: <>deleted {thing}</>, moved: <>moved {thing} from {from} to {to}</>,
    title: <>renamed {from} to {to}</>, description: <>changed the details of {thing}</>, type: changed('type'), priority: changed('priority'),
    assignee: a.to ? <>gave {thing} to {to}</> : <>took {thing} off {from}</>, labels: changed('labels'),
    due: <>changed the due date of {thing} from <strong>{day(a.from)}</strong> to <strong>{day(a.to)}</strong></>, estimate: changed('points'),
    sprint: a.to ? <>moved {thing} into {to}</> : <>moved {thing} to the backlog</>, parent: a.to ? <>put {thing} inside {to}</> : <>took {thing} out of {from}</>,
    comment: <>commented on {thing}{a.to && <>: “{a.to}”</>}</>, link: <>linked {thing}: {a.to}</>, unlink: <>unlinked {thing} from {from}</>, file: <>added {to} to {thing}</>,
    'sprint-started': <>started {thing}</>, 'sprint-completed': <>finished {thing}, {a.to}</>, time: <>spent <strong>{duration(Number(a.to))}</strong> on {thing}</>, rule: <>made the workflow {thing}</>,
    start: <>changed the start of {thing} from <strong>{day(a.from)}</strong> to <strong>{day(a.to)}</strong></>,
    repeat: a.to ? <>made {thing} repeat: <strong>{(REPEAT_NAMES as Record<string, string>)[a.to]?.toLowerCase()}</strong></> : <>stopped {thing} repeating</>,
    hill: a.to ? <>moved {thing} on the hill: <strong>{Number(a.to) >= 100 ? 'done' : Number(a.to) > 50 ? 'getting it done' : 'still working it out'}</strong></> : <>took {thing} off the hill</>,
    field: a.to ? <>set {to} on {thing}</> : <>cleared {from} on {thing}</>,
    decision: <>wrote down a decision: <strong>{a.to ?? a.title}</strong></>, page: <>started the page <strong>{a.to ?? a.title}</strong></>, goal: <>set the goal <strong>{a.to ?? a.title}</strong></>,
  }
  return <><strong>{a.actor?.name ?? 'A workflow'}</strong> {text[a.kind]}</>
}

/** One task in a plain list: tick it, open it, see when it's due. */
export function TaskLine({ task: t, done = t.kind === 'done', canEdit, onTicked, where, children }: { task: TaskSummary; done?: boolean; canEdit: boolean; onTicked?: (done: boolean) => void; where?: boolean; children?: ReactNode }) {
  const link = useTaskLink()
  return (
    <li className="settle flex min-h-14 items-center gap-3.5 rounded-2xl px-2 py-2 hover:bg-mist">
      <TaskTick task={{ id: t.id, title: t.title, done }} disabled={!canEdit} onTicked={onTicked} />
      <Link to={link(t.id)} className="min-w-0 flex-1 rounded-lg"><span className={`block font-bold break-words ${done ? 'text-soft line-through' : ''}`}>{t.title}</span>{where ? <span className="text-sm text-soft">{t.projectName}, {t.column}</span> : <TaskFacts task={t} />}</Link>
      {!done && <Due task={t} />}
      {children}
    </li>
  )
}
