import { shiftDay, type ProjectDetail, type TaskSummary, type TeamDetail } from '@collabtask/shared'
import { useQuery } from '@tanstack/react-query'
import { BalloonArt } from '../art.tsx'
import { Copy, Download, ExternalLink, Trash2 } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { api, configQuery, decisionsQuery, formQuery, queries } from '../api.ts'
import { dateOf, isLate, localDay, plural, when } from '../format.ts'
import { useTaskLink } from '../state.ts'
import { canTake } from '../task.tsx'
import { Avatar, Button, ConfirmButton, Empty, Failed, Field, INPUT, Loading, useAct } from '../ui.tsx'
import { DecideWindow } from './talk.tsx'

// ---- Timeline ----
const DAY = 34, ROW = 52
const between = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000)

export function Timeline({ tasks }: { tasks: TaskSummary[] }) {
  const link = useTaskLink()
  const scroll = useRef<HTMLDivElement>(null)
  const today = localDay()
  const dated = tasks.filter((t) => t.dueOn || t.startsOn).map((t) => ({ t, from: t.startsOn ?? t.dueOn!, to: t.dueOn ?? t.startsOn! })).sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to))
  // One forgotten date years away shouldn't make a chart miles wide.
  const near = dated.filter((d) => Math.abs(between(today, d.from)) < 370 && Math.abs(between(today, d.to)) < 370)
  const first = shiftDay([today, ...near.map((d) => d.from)].sort()[0]!, -3)
  const days = between(first, [today, ...near.map((d) => d.to)].sort().at(-1)!) + 12
  useLayoutEffect(() => { if (scroll.current) scroll.current.scrollLeft = Math.max(0, (between(first, today) - 4) * DAY) }, [])
  if (!near.length) return <Empty title="Nothing to line up yet"><p>Give tasks a due date, and a start date if they take a while. Each becomes a bar here, with an arrow to whatever has to wait for it.</p></Empty>
  const x = (day: string) => between(first, day) * DAY
  const row = new Map(near.map((d, i) => [d.t.id, i]))
  const marks = Array.from({ length: days }, (_, i) => shiftDay(first, i))
  const arrows = near.flatMap((d, i) => d.t.waitsFor.flatMap((id) => {
    const j = row.get(id)
    if (j === undefined) return []
    const a = near[j]!, from = [x(a.to) + DAY - 4, j * ROW + ROW / 2] as const, to = [x(d.from) + 4, i * ROW + ROW / 2] as const
    return [{ key: `${id}-${d.t.id}`, clash: a.to >= d.from, path: `M${from[0]} ${from[1]} C${from[0] + 26} ${from[1]}, ${to[0] - 26} ${to[1]}, ${to[0]} ${to[1]}` }]
  }))
  return (
    <section aria-label="Timeline" className="rounded-3xl bg-panel p-3 sm:p-4">
      <div ref={scroll} tabIndex={0} role="group" aria-label="Tasks over time, scroll sideways" className="scroll-thin overflow-x-auto pb-2">
        <div className="relative" style={{ width: days * DAY }}>
          <div aria-hidden className="flex h-14 text-sm">
            {marks.map((d, i) => <div key={d} style={{ width: DAY }} className={`relative flex shrink-0 flex-col justify-end pb-1.5 text-center font-semibold ${d === today ? 'text-ink' : 'text-soft'}`}>{(i === 0 || d.endsWith('-01')) && <span className="absolute top-0 left-1 font-extrabold whitespace-nowrap text-ink">{new Date(`${d}T12:00`).toLocaleDateString(undefined, { month: 'long' })}</span>}<span className={d === today ? 'mx-auto grid size-7 place-items-center rounded-full bg-sky text-white' : ''}>{Number(d.slice(8))}</span></div>)}
          </div>
          <div className="relative" style={{ height: near.length * ROW, backgroundImage: `repeating-linear-gradient(90deg, var(--color-mist) 0 2px, transparent 2px ${DAY}px)` }}>
            <span aria-hidden className="absolute inset-y-0 w-0.5 bg-sky" style={{ left: x(today) + DAY / 2 - 1 }} />
            <svg aria-hidden className="pointer-events-none absolute inset-0 size-full overflow-visible" fill="none" strokeWidth="2.5" strokeLinecap="round">
              <defs>{['ink', 'coral'].map((c) => <marker key={c} id={`to-${c}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L8 4L0 8Z" fill={`var(--color-${c})`} stroke="none" /></marker>)}</defs>
              {arrows.map((a) => <path key={a.key} d={a.path} stroke={`var(--color-${a.clash ? 'coral' : 'ink'})`} markerEnd={`url(#to-${a.clash ? 'coral' : 'ink'})`} />)}
            </svg>
            <ul>
              {near.map(({ t, from, to }, i) => {
                const width = (between(from, to) + 1) * DAY - 6, done = t.kind === 'done'
                return (
                  <li key={t.id} className="absolute flex items-center" style={{ top: i * ROW + 7, left: x(from) + 3, height: ROW - 14 }}>
                    <Link to={link(t.id)} title={`${t.title}, ${from === to ? dateOf(to) : `${dateOf(from)} to ${dateOf(to)}`}`} style={{ width }} className={`press flex h-full shrink-0 items-center rounded-xl ${done ? 'bg-lime text-deep' : isLate(t) ? 'bg-coral text-deep' : 'bg-[#a9c7ff]'}`}>
                      <span className={`sticky left-2 px-2.5 font-bold whitespace-nowrap ${done ? 'line-through' : ''}`}>{t.title}{t.blocked && <span className="font-medium"> (waiting)</span>}<span className="sr-only">, {dateOf(from)} to {dateOf(to)}{done ? ', done' : isLate(t) ? ', late' : ''}</span></span>
                    </Link>
                  </li>
                )
              })}
            </ul>
          </div>
        </div>
      </div>
      <p className="px-2 pt-3 text-soft">Arrows point to what has to wait. A coral one means there isn't enough time between them.{tasks.length > near.length && ` ${plural(tasks.length - near.length, 'task')} without a date ${tasks.length - near.length === 1 ? "isn't" : "aren't"} shown.`}</p>
    </section>
  )
}

// ---- Hill ----
/** How high the hill is at some point along it, from 0 to 1. */
const height = (at: number) => (1 - Math.cos((at / 100) * 2 * Math.PI)) / 2
const SHAPE = `M0 100 ${Array.from({ length: 51 }, (_, i) => `L${i * 2} ${(100 - height(i * 2) * 100).toFixed(1)}`).join(' ')} Z`
const hillWords = (at: number) => (at >= 100 ? 'Done' : at > 50 ? 'Getting it done' : at === 50 ? 'At the top: we know what to do' : 'Still working it out')

export function Hill({ p, tasks }: { p: ProjectDetail; tasks: TaskSummary[] }) {
  const link = useTaskLink()
  const act = useAct()
  const hill = useRef<HTMLDivElement>(null)
  const [held, setHeld] = useState<{ id: string; at: number } | null>(null)
  const on = tasks.filter((t) => t.hill !== null && t.kind !== 'done'), off = tasks.filter((t) => t.hill === null && t.kind !== 'done')
  const at = (t: TaskSummary) => (held?.id === t.id ? held.at : t.hill!)
  const save = (id: string, value: number | null) => {
    queries.setQueryData<TaskSummary[]>(['tasks', p.id], (all) => all?.map((t) => (t.id === id ? { ...t, hill: value } : t)))
    act.mutate(() => api('PATCH', `/tasks/${id}`, { hill: value }), { onError: () => void queries.invalidateQueries({ queryKey: ['tasks', p.id] }) })
  }
  // Pressing an arrow key many times is one move, saved when it stops.
  const pause = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(pause.current), [])
  const read = (clientX: number) => { const box = hill.current!.getBoundingClientRect(); return Math.round(Math.min(100, Math.max(0, ((clientX - box.left) / box.width) * 100))) }
  // Neighbours take turns hanging lower and higher, so their names don't cover each other.
  const lane = new Map(on.toSorted((a, b) => a.hill! - b.hill! || a.id.localeCompare(b.id)).map((t, i) => [t.id, i % 3]))
  return (
    <div className="grid grid-cols-1 gap-3">
      <section aria-label="Hill" className="sky on-sky rounded-3xl px-6 pt-52 sm:px-20">
        <div ref={hill} className="relative h-56">
          <svg aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute -inset-x-6 bottom-0 h-full w-[calc(100%+3rem)] sm:-inset-x-20 sm:w-[calc(100%+10rem)]"><path d={SHAPE} fill="#c5f82a" /></svg>
          <span aria-hidden className="absolute bottom-0 left-1/2 h-full border-l-2 border-dashed border-ink/35" />
          {on.map((t) => {
            const v = at(t), low = 14 + lane.get(t.id)! * 46
            return (
              <div
                key={t.id} role="slider" tabIndex={p.canEdit ? 0 : undefined} aria-label={t.title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={v} aria-valuetext={hillWords(v)} aria-disabled={!p.canEdit}
                className={`absolute z-10 flex w-28 -translate-x-1/2 touch-none flex-col items-center select-none sm:w-36 ${p.canEdit ? 'cursor-grab active:cursor-grabbing' : ''} ${held?.id === t.id ? 'z-20' : 'transition-[left,bottom] duration-300'}`}
                style={{ left: `${v}%`, bottom: `${height(v) * 100}%` }}
                onPointerDown={(e) => { if (!p.canEdit || e.button) return; e.currentTarget.setPointerCapture(e.pointerId); setHeld({ id: t.id, at: v }) }}
                onPointerMove={(e) => { if (held?.id === t.id && e.currentTarget.hasPointerCapture(e.pointerId)) setHeld({ id: t.id, at: read(e.clientX) }) }}
                onPointerUp={() => { if (held?.id === t.id) { if (held.at !== t.hill) save(t.id, held.at); setHeld(null) } }}
                onPointerCancel={() => setHeld(null)}
                onKeyDown={(e) => {
                  const by = { ArrowRight: 2, ArrowUp: 2, ArrowLeft: -2, ArrowDown: -2, PageUp: 10, PageDown: -10, Home: -100, End: 100 }[e.key]
                  if (!by || !p.canEdit) return
                  e.preventDefault()
                  const next = Math.min(100, Math.max(0, v + by))
                  setHeld({ id: t.id, at: next })
                  clearTimeout(pause.current)
                  pause.current = setTimeout(() => { save(t.id, next); setHeld(null) }, 500)
                }}
              >
                <span className="max-w-full rounded-xl bg-panel px-2.5 py-1.5 text-center text-sm leading-tight font-bold text-ink shadow-[0_10px_24px_-10px_#06205e]"><span className="line-clamp-2 break-words">{t.title}</span></span>
                <BalloonArt look={p.look} shape={p.shape} className="w-11" /><span aria-hidden className="w-0.5 bg-ink/60" style={{ height: low }} />
              </div>
            )
          })}
        </div>
        <div className="relative -mx-6 grid grid-cols-2 bg-lime pb-4 text-center font-extrabold text-deep sm:-mx-20"><span>Still working it out</span><span>Getting it done</span></div>
      </section>
      <section aria-labelledby="on-hill" className="rounded-3xl bg-panel p-4 sm:p-5">
        <h2 id="on-hill" className="px-2 text-2xl">On the hill</h2>
        {on.length ? (
          <ul className="mt-2">{on.map((t) => (
            <li key={t.id} className="flex min-h-14 flex-wrap items-center gap-x-4 gap-y-1 rounded-2xl px-2 py-2 hover:bg-mist">
              <Link to={link(t.id)} className="min-w-0 flex-1 basis-52 rounded-md font-bold break-words">{t.title}</Link><span className="text-soft">{hillWords(at(t))}</span>
              {p.canEdit && <Button look="bare" disabled={act.isPending} onClick={() => save(t.id, null)}>Take off</Button>}
            </li>
          ))}</ul>
        ) : <p className="px-2 pt-2 text-soft">Going up means still working out what to do. Going down means it's clear, and just needs doing. Put the big pieces of work here, not every small task.</p>}
        {p.canEdit && off.length > 0 && <select aria-label="Put a task on the hill" value="" onChange={(e) => save(e.target.value, 5)} className={`${INPUT} mt-3 sm:max-w-sm`}><option value="" disabled>Put a task on the hill</option>{off.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}</select>}
      </section>
    </div>
  )
}

// ---- Decisions ----
export function Decisions({ p, team }: { p: ProjectDetail; team: TeamDetail }) {
  const decisions = useQuery(decisionsQuery(p.id))
  const [adding, setAdding] = useState(false)
  const act = useAct('Removed.')
  if (decisions.isPending) return <Loading />
  if (!decisions.data) return <Failed error={decisions.error} retry={() => void decisions.refetch()} />
  const add = p.canEdit && <Button onClick={() => setAdding(true)}>Write one down</Button>
  return (
    <>
      {!decisions.data.length ? <Empty title="Nothing decided yet"><p>When the group agrees on something in chat, open that message's menu and pick “We decided this”. It lands here, so nobody has to ask twice.</p>{add}</Empty> : (
        <section aria-labelledby="decided" className="max-w-4xl rounded-3xl bg-panel p-4 sm:p-6">
          <div className="flex items-center justify-between gap-3"><h2 id="decided" className="text-2xl">What was decided</h2>{add}</div>
          <ol className="mt-4 divide-y divide-line">
            {decisions.data.map((d) => (
              <li key={d.id} className="settle flex items-start gap-4 py-4">
                <Avatar name={d.by?.name ?? '?'} id={d.by?.userId} />
                <div className="min-w-0 flex-1"><p className="text-xl leading-snug font-bold break-words whitespace-pre-wrap">{d.text}</p><p className="mt-1 text-soft">{d.by?.name ?? 'Someone who left'}, {when(d.at)}{d.source && <>, in <Link to={`/t/${team.id}/chat/${d.source.channelId}?thread=${d.source.messageId}`} className="font-bold text-sky-deep underline underline-offset-4">{d.source.channelName}</Link></>}</p></div>
                {d.canRemove && <ConfirmButton look="bare" className="px-3" aria-label="Remove this decision" title="Remove this decision?" detail="It leaves this list for everyone. The message it came from stays." action="Remove" onConfirm={() => act.mutate(() => api('DELETE', `/decisions/${d.id}`))}><Trash2 aria-hidden className="size-5" /></ConfirmButton>}
              </li>
            ))}
          </ol>
        </section>
      )}
      {adding && <DecideWindow team={team} projectId={p.id} onClose={() => setAdding(false)} />}
    </>
  )
}

// ---- Requests from outside ----
export function Requests({ p, team }: { p: ProjectDetail; team: TeamDetail }) {
  const form = useQuery(formQuery(p.id))
  const local = useQuery(configQuery).data?.localOnly
  const act = useAct()
  const [changing, setChanging] = useState(false)
  if (form.isPending) return <Loading />
  if (!form.data) return <Failed error={form.error} retry={() => void form.refetch()} />
  const f = form.data.form
  const save = (body: object, done: string) => act.mutate(() => api('PUT', `/projects/${p.id}/form`, body), {
    onSuccess: async () => {
      await queries.invalidateQueries({ queryKey: formQuery(p.id).queryKey })
      setChanging(false)
      // A new form shows its code straight away, and a note would cover it.
      if (f) toast(done)
    },
  })
  if (!f && !changing) return <Empty title="Let people ask you for things"><p>Make a form with its own link and QR code. Anyone can fill it in without an account. What they send waits here until you turn it into a task.</p><Button onClick={() => setChanging(true)}>Make a form</Button></Empty>
  const settings = (
    <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); const data = new FormData(e.currentTarget); save({ title: data.get('title'), intro: data.get('intro'), open: f?.open ?? true }, 'Saved.') }}>
      <Field label="Title" name="title" required maxLength={100} defaultValue={f?.title ?? `Ask for something: ${p.name}`} hint="People outside your team see this." />
      <label className="block font-bold">What should they know? (optional)<textarea name="intro" maxLength={500} defaultValue={f?.intro} className={`${INPUT} mt-1.5 field-sizing-content min-h-24 py-2.5 font-medium`} /></label>
      <div className="flex gap-2"><Button type="submit" disabled={act.isPending}>{f ? 'Save changes' : 'Make the form'}</Button><Button look="quiet" onClick={() => setChanging(false)}>Cancel</Button></div>
    </form>
  )
  const copy = () => navigator.clipboard?.writeText(f!.url).then(() => toast('Link copied.'), () => toast('Select the link and copy it.')) ?? toast('Select the link and copy it.')
  return (
    <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-[1fr_22rem]">
      <section aria-labelledby="sent" className="rounded-3xl bg-panel p-4 sm:p-6">
        <h2 id="sent" className="text-2xl">Waiting for an answer{f && f.entries.length > 0 && <span className="font-semibold text-soft"> {f.entries.length}</span>}</h2>
        {f?.entries.length ? (
          <ul className="mt-2 divide-y divide-line">
            {f.entries.map((x) => (
              <li key={x.id} className="settle py-5">
                <p className="text-xl leading-snug font-bold break-words">{x.title}</p>
                <p className="mt-1 break-words text-soft">{x.name}{x.contact && `, ${x.contact}`}, {when(x.at)}{x.wantedOn && <strong className="text-ink">. Needed by {dateOf(x.wantedOn)}</strong>}</p>
                {x.details && <p className="mt-2 max-w-[70ch] break-words whitespace-pre-wrap">{x.details}</p>}
                <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); const data = new FormData(e.currentTarget); act.mutate(() => api('POST', `/requests/${x.id}/accept`, { assigneeId: data.get('who') || null, dueOn: data.get('due') || null }), { onSuccess: () => void toast('It’s on the board now.') }) }}>
                  <label className="min-w-36 flex-1 text-sm font-bold sm:flex-none">Who<select name="who" className={`${INPUT} mt-1 font-medium`}><option value="">No one yet</option>{canTake(team, p).map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}</select></label>
                  <label className="min-w-36 flex-1 text-sm font-bold sm:flex-none">Due<input type="date" name="due" defaultValue={x.wantedOn ?? ''} className={`${INPUT} mt-1 font-medium`} /></label>
                  <Button type="submit" look="bright" disabled={act.isPending}>Make it a task</Button>
                  <ConfirmButton look="bare" title="Decline this request?" detail={`It's deleted, along with ${x.name}'s details. They aren't told.`} action="Decline" onConfirm={() => act.mutate(() => api('DELETE', `/requests/${x.id}`))}>Decline</ConfirmButton>
                </form>
              </li>
            ))}
          </ul>
        ) : <p className="mt-2 text-soft">Nothing right now. New ones show up here, and you get a notification.</p>}
      </section>
      <section aria-label="The form" className="space-y-5 rounded-3xl bg-panel p-5 sm:p-6">
        {changing || !f ? settings : (
          <>
            <div><h2 className="text-2xl break-words">{f.title}</h2>{f.intro && <p className="mt-2 break-words whitespace-pre-wrap text-soft">{f.intro}</p>}</div>
            <label className="flex min-h-11 cursor-pointer items-center justify-between gap-4 font-bold">{f.open ? 'Taking requests' : 'Closed'}<input type="checkbox" role="switch" className="switch" checked={f.open} disabled={act.isPending} onChange={(e) => save({ title: f.title, intro: f.intro, open: e.target.checked }, e.target.checked ? 'The form is open.' : 'The form is closed.')} /></label>
            {f.open && (
              <>
                <img src={`/api/projects/${p.id}/form/qr?${encodeURIComponent(f.url)}`} alt={`QR code for ${f.title}`} width={288} height={288} className="mx-auto aspect-square w-full max-w-72" />
                <input readOnly value={f.url} aria-label="Link to the form" onFocus={(e) => e.target.select()} className={INPUT} />
                <div className="flex flex-wrap gap-2"><Button look="quiet" onClick={() => void copy()}><Copy aria-hidden className="size-5" />Copy link</Button><a href={f.url} target="_blank" rel="noreferrer" className="press inline-flex min-h-11 items-center gap-2 rounded-full px-4 font-bold hover:bg-mist"><ExternalLink aria-hidden className="size-5" />Open it</a><a href={`/api/projects/${p.id}/form/qr`} download={`${f.title}.png`} className="press inline-flex min-h-11 items-center gap-2 rounded-full px-4 font-bold hover:bg-mist"><Download aria-hidden className="size-5" />Save QR</a></div>
                {local && <p className="rounded-2xl bg-lime-soft px-3.5 py-3">This only works on this computer for now, because CollabTask isn't online yet.</p>}
              </>
            )}
            <div className="flex flex-wrap gap-2 border-t border-line pt-4"><Button look="quiet" onClick={() => setChanging(true)}>Change the words</Button><ConfirmButton look="bare" title="Make a new link?" detail="The old link and QR code stop working at once. Use this if someone is sending rubbish." action="Make a new link" onConfirm={() => act.mutate(() => api('POST', `/projects/${p.id}/form/new-link`), { onSuccess: () => void toast('New link made.') })}>New link</ConfirmButton></div>
          </>
        )}
      </section>
    </div>
  )
}
