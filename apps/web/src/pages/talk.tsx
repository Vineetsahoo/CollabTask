import { ALERTS, ANSWERS, findPromise, type Alerts, type Answer, type ChannelDetail, type Message, type TeamDetail } from '@collabtask/shared'
import { useQuery } from '@tanstack/react-query'
import { CalendarDays, Check, HandHelping, MapPin, MessageSquareReply, Plus, Star, X } from 'lucide-react'
import { useId, useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { api, auth, channelsQuery, newId, projectsQuery } from '../api.ts'
import { channelName, clock, dayName, list, localDay, plural } from '../format.ts'
import { newTask } from '../state.ts'
import { LAST_PROJECT } from '../task.tsx'
import { Avatar, Button, ButtonLink, Dialog, Field, INPUT, Loading, useAct } from '../ui.tsx'
import { dayAndTime, momentHere, PickTime } from '../when.tsx'

const lastProject = (projects: { id: string }[]) => projects.find((p) => p.id === localStorage.getItem(LAST_PROJECT))?.id ?? projects[0]?.id ?? ''
export const PRIVATE_NOTE = 'This was said in private. The people who see it next may not be in this conversation.'

// ---- Polls ----
export function PollCard({ m, me, canClose, onDecide }: { m: Message; me: string; canClose: boolean; onDecide?: (text: string) => void }) {
  const act = useAct()
  const p = m.poll!
  const mine = p.options.filter((o) => o.votes.some((v) => v.userId === me)).map((o) => o.id)
  const most = Math.max(...p.options.map((o) => o.votes.length))
  const winners = most ? p.options.filter((o) => o.votes.length === most) : []
  const vote = (id: string) => act.mutate(() => api('PUT', `/messages/${m.id}/vote`, { optionIds: mine.includes(id) ? mine.filter((x) => x !== id) : p.multiple ? [...mine, id] : [id] }))
  return (
    <div className="mt-1 w-full max-w-lg rounded-3xl bg-panel p-4 ring-1 ring-line ring-inset">
      <p className="text-lg leading-snug font-extrabold break-words">{m.body}</p>
      <ul className="mt-3 space-y-2">
        {p.options.map((o) => (
          <li key={o.id}>
            <button
              type="button" role={p.multiple ? 'checkbox' : 'radio'} aria-checked={mine.includes(o.id)} disabled={p.closed || act.isPending} onClick={() => vote(o.id)}
              title={o.votes.length ? list.format(o.votes.map((v) => (v.userId === me ? 'You' : v.name))) : 'No votes yet'}
              className="press relative flex min-h-12 w-full items-center gap-3 overflow-clip rounded-2xl bg-mist px-3.5 text-left font-semibold disabled:cursor-default"
            >
              <span aria-hidden className={`absolute inset-0 origin-left transition-transform duration-500 ${p.closed && winners.includes(o) ? 'bg-lime text-deep' : 'bg-haze'}`} style={{ transform: `scaleX(${p.voters ? o.votes.length / p.voters : 0})` }} />
              <span aria-hidden className={`relative grid size-6 shrink-0 place-items-center border-2 ${p.multiple ? 'rounded-lg' : 'rounded-full'} ${mine.includes(o.id) ? 'border-ink bg-solid text-white' : 'border-soft bg-panel'}`}>{mine.includes(o.id) && <Check className="size-4" strokeWidth={3.4} />}</span>
              <span className="relative min-w-0 flex-1 py-2 break-words">{o.label}</span><span className="relative font-extrabold">{o.votes.length}<span className="sr-only"> votes</span></span>
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="mr-auto text-sm text-soft">{p.voters ? `${plural(p.voters, 'person', 'people')} voted` : 'No votes yet'}{p.closed ? '. Closed' : p.multiple ? '. Pick as many as you like' : ''}</span>
        {onDecide && winners.length === 1 && !m.decision && <Button look="quiet" onClick={() => onDecide(`${m.body} ${winners[0]!.label}`)}>Make it a decision</Button>}
        {canClose && <Button look="bare" disabled={act.isPending} onClick={() => act.mutate(() => api('POST', `/messages/${m.id}/close`, { closed: !p.closed }))}>{p.closed ? 'Open again' : 'Close poll'}</Button>}
      </div>
    </div>
  )
}

export function NewPoll({ channelId, onClose }: { channelId: string; onClose: () => void }) {
  const act = useAct()
  const [id] = useState(newId)
  const [options, setOptions] = useState(['', ''])
  return (
    <Dialog title="Ask everyone" onClose={onClose}>
      <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); const data = new FormData(e.currentTarget); act.mutate(() => api('POST', `/channels/${channelId}/polls`, { id, question: data.get('question'), multiple: data.get('multiple') === 'on', options: options.filter((o) => o.trim()) }), { onSuccess: onClose }) }}>
        <Field label="Question" name="question" required maxLength={300} />
        <fieldset><legend className="mb-1.5 font-bold">Answers</legend>
          <ul className="space-y-2">
            {options.map((o, i) => (
              <li key={i} className="flex gap-1"><input aria-label={`Answer ${i + 1}`} value={o} required={i < 2} maxLength={100} onChange={(e) => setOptions(options.map((x, j) => (j === i ? e.target.value : x)))} className={INPUT} />{options.length > 2 && <Button look="bare" className="px-3" aria-label={`Remove answer ${i + 1}`} onClick={() => setOptions(options.filter((_, j) => j !== i))}><X aria-hidden className="size-5" /></Button>}</li>
            ))}
          </ul>
          {options.length < 10 && <Button look="bare" className="mt-2" onClick={() => setOptions([...options, ''])}><Plus aria-hidden className="size-5" />Add an answer</Button>}
        </fieldset>
        <label className="flex min-h-11 cursor-pointer items-center gap-3 font-semibold"><input type="checkbox" name="multiple" className="size-5" />People can pick more than one</label>
        <Button type="submit" disabled={act.isPending} className="w-full">Post poll</Button>
      </form>
    </Dialog>
  )
}

// ---- Events ----
const ANSWER_NAMES: Record<Answer, string> = { yes: 'Going', maybe: 'Maybe', no: "Can't go" }
export const eventTime = (e: { startsAt: string; endsAt: string | null }) => {
  if (!e.endsAt) return dayAndTime(e.startsAt)
  const same = localDay(new Date(e.startsAt)) === localDay(new Date(e.endsAt))
  return `${dayAndTime(e.startsAt)} to ${same ? clock(e.endsAt) : `${dayName(localDay(new Date(e.endsAt)))}, ${clock(e.endsAt)}`}`
}
export function EventCard({ m, me }: { m: Pick<Message, 'id' | 'event'>; me: string }) {
  const act = useAct()
  const e = m.event!
  const mine = e.answers.find((a) => a.userId === me)?.answer
  const over = Date.parse(e.endsAt ?? e.startsAt) < Date.now()
  const day = new Date(e.startsAt)
  return (
    <div className="mt-1 w-full max-w-lg overflow-clip rounded-3xl bg-panel ring-1 ring-line ring-inset">
      <div className="sky sky-top on-sky flex items-center gap-4 p-4">
        <div aria-hidden className="grid size-16 shrink-0 place-content-center rounded-2xl bg-panel text-center text-ink"><span className="text-3xl leading-none font-extrabold">{day.getDate()}</span><span className="text-sm font-bold">{day.toLocaleDateString(undefined, { month: 'short' })}</span></div>
        <div className="min-w-0"><p className="text-xl leading-tight font-extrabold break-words">{e.title}</p><p className="mt-1 font-semibold">{eventTime(e)}</p></div>
      </div>
      <div className="p-4">
        {e.place && <p className="mb-3 flex items-start gap-2 font-semibold break-words"><MapPin aria-hidden className="mt-0.5 size-5 shrink-0" />{e.place}</p>}
        <div role="group" aria-label="Are you going?" className="flex flex-wrap gap-2">
          {ANSWERS.map((a) => { const n = e.answers.filter((x) => x.answer === a).length; return <button key={a} type="button" aria-pressed={mine === a} disabled={over || act.isPending} onClick={() => act.mutate(() => api('PUT', `/messages/${m.id}/answer`, { answer: a }))} className="press min-h-11 rounded-full bg-mist px-4 font-bold hover:bg-haze aria-pressed:bg-lime aria-pressed:text-deep disabled:opacity-60">{ANSWER_NAMES[a]}{n > 0 && ` ${n}`}</button> })}
        </div>
        {ANSWERS.map((a) => { const names = e.answers.filter((x) => x.answer === a).map((x) => (x.userId === me ? 'You' : x.name)); return names.length > 0 && <p key={a} className="mt-2 text-sm break-words text-soft"><strong className="text-ink">{ANSWER_NAMES[a]}:</strong> {list.format(names)}</p> })}
        {over && <p className="mt-2 text-sm text-soft">This has finished.</p>}
      </div>
    </div>
  )
}

export function NewEvent({ channelId, day, onClose }: { channelId: string; day?: string; onClose: () => void }) {
  const act = useAct()
  return (
    <Dialog title="Plan an event" onClose={onClose}>
      <form
        className="space-y-5" onSubmit={(e) => {
          e.preventDefault()
          const v = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>
          let until = v.until ? momentHere(v.day!, v.until) : null
          const startsAt = momentHere(v.day!, v.time!)
          // Ending "before" it starts means after midnight.
          if (until && until <= startsAt) until = new Date(Date.parse(until) + 86_400_000).toISOString()
          act.mutate(() => api('POST', `/channels/${channelId}/events`, { title: v.title, place: v.place, startsAt, endsAt: until }), { onSuccess: onClose })
        }}
      >
        <Field label="What is it?" name="title" required maxLength={100} />
        <Field label="Where (optional)" name="place" maxLength={200} hint="An address, a room, or a video link." />
        <Field label="Day" name="day" type="date" required min={localDay()} defaultValue={day} />
        <div className="grid grid-cols-2 gap-4"><Field label="Starts" name="time" type="time" required defaultValue="18:00" /><Field label="Ends (optional)" name="until" type="time" /></div>
        <p className="text-soft">Everyone in this group can say if they're coming. People who are get a reminder 30 minutes before.</p>
        <Button type="submit" disabled={act.isPending} className="w-full">Post event</Button>
      </form>
    </Dialog>
  )
}

// ---- Forward, save, decide ----
export function ForwardWindow({ m, from, team, onClose }: { m: Message; from: ChannelDetail; team: TeamDetail; onClose: () => void }) {
  const channels = useQuery(channelsQuery(team.id)).data?.filter((c) => c.joined && c.id !== from.id)
  const act = useAct('Forwarded.')
  const [id] = useState(newId)
  const hidden = from.kind !== 'public'
  return (
    <Dialog title="Forward this message" onClose={onClose}>
      {!channels ? <Loading /> : !channels.length ? <p>You're not in another group yet, so there is nowhere to send it.</p> : (
        <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); const data = new FormData(e.currentTarget); act.mutate(() => api('POST', `/messages/${m.id}/forward`, { id, channelId: data.get('to'), note: data.get('note'), sure: hidden }), { onSuccess: onClose }) }}>
          <blockquote className="line-clamp-4 rounded-2xl bg-mist px-4 py-3 break-words whitespace-pre-wrap">{m.body || m.forwarded?.body || plural(m.files.length, 'file')}</blockquote>
          <label className="block font-bold">Send it to<select name="to" required className={`${INPUT} mt-1.5 font-medium`}>{channels.map((c) => <option key={c.id} value={c.id}>{channelName(c)}</option>)}</select></label>
          <Field label="Add a note (optional)" name="note" maxLength={2000} />
          {hidden && <label className="flex cursor-pointer items-start gap-3 rounded-2xl bg-coral-soft px-4 py-3"><input type="checkbox" required className="mt-0.5 size-5 shrink-0" /><span><strong>I'm fine with more people seeing this.</strong> {PRIVATE_NOTE}</span></label>}
          <Button type="submit" disabled={act.isPending} className="w-full">Forward</Button>
        </form>
      )}
    </Dialog>
  )
}

export function RemindWindow({ m, onClose }: { m: Pick<Message, 'id'>; onClose: () => void }) {
  const act = useAct()
  return <PickTime title="Remind me about this" action="Remind me then" onClose={onClose} onPick={(remindAt) => act.mutate(() => api('PUT', `/messages/${m.id}/save`, { remindAt }), { onSuccess: () => { toast(`Saved. You'll be reminded ${dayAndTime(remindAt).replace(/^To/, 'to')}.`); onClose() } })} />
}

export function DecideWindow({ team, text = '', from, projectId, onClose }: { team: TeamDetail; text?: string; from?: { id: string; hidden: boolean }; projectId?: string; onClose: () => void }) {
  const projects = useQuery(projectsQuery(team.id)).data
  const act = useAct('Written down in the project.')
  return (
    <Dialog title="We decided this" onClose={onClose}>
      {!projects ? <Loading /> : !projects.length ? <div className="space-y-4"><p>Decisions are kept in a project, so everyone can find them later. Start one first.</p><ButtonLink to={`/t/${team.id}/projects`}>Go to projects</ButtonLink></div> : (
        <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); const data = new FormData(e.currentTarget); const project = String(data.get('project')); act.mutate(() => api('POST', '/decisions', { projectId: project, text: data.get('text'), messageId: from?.id ?? null, sure: !!from?.hidden }), { onSuccess: () => { localStorage.setItem(LAST_PROJECT, project); onClose() } }) }}>
          <label className="block font-bold">What was decided?<textarea name="text" required maxLength={500} defaultValue={text.slice(0, 500)} className={`${INPUT} mt-1.5 field-sizing-content min-h-20 py-2.5 font-medium`} /></label>
          <label className="block font-bold">Keep it in<select name="project" defaultValue={projectId ?? lastProject(projects)} className={`${INPUT} mt-1.5 font-medium`}>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          {from?.hidden && <label className="flex cursor-pointer items-start gap-3 rounded-2xl bg-coral-soft px-4 py-3"><input type="checkbox" required className="mt-0.5 size-5 shrink-0" /><span><strong>The project can see this.</strong> {PRIVATE_NOTE}</span></label>}
          <Button type="submit" look="bright" disabled={act.isPending} className="w-full">Write it down</Button>
        </form>
      )}
    </Dialog>
  )
}

// ---- Promises ----
export interface Offer { messageId: string; title: string; dueOn: string | null; vague: boolean }
/** What someone just wrote, if it sounds like a promise. Decided here on their device, with word rules. */
export const readPromise = (messageId: string, body: string): Offer | null => {
  const found = findPromise(body, localDay())
  return found && { ...found, messageId }
}
export function PromiseOffer({ offer, team, onDone }: { offer: Offer; team: TeamDetail; onDone: () => void }) {
  const me = auth.useSession().data!.user.id
  const projects = useQuery(projectsQuery(team.id)).data
  const [picked, setPicked] = useState<string>()
  const act = useAct<{ key: string }>()
  if (!projects?.length) return null
  const projectId = picked ?? lastProject(projects)
  const task = { title: offer.title, assigneeId: me, dueOn: offer.dueOn, promised: true, sourceMessageId: offer.messageId }
  const ready = !!offer.dueOn && !offer.vague
  const keep = () => {
    if (!ready) { newTask.set({ ...task, projectId }); return onDone() }
    act.mutate(() => api('POST', `/projects/${projectId}/tasks`, task), { onSuccess: ({ key }) => { localStorage.setItem(LAST_PROJECT, projectId); toast(`${key} is on the board, with your name on it.`); onDone() } })
  }
  return (
    <section aria-label="Promise" className="settle mb-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-3xl bg-lime-soft p-3 pl-4">
      <HandHelping aria-hidden className="size-6 shrink-0" />
      <p role="status" className="min-w-0 flex-1 basis-52 leading-snug"><strong className="block">Keep track of this promise?</strong><span className="line-clamp-2 break-words">{offer.vague ? 'Say what it is, and it becomes your task.' : `${offer.title}${offer.dueOn ? `, by ${dayName(offer.dueOn).replace(/^To/, 'to')}` : ''}`}</span></p>
      {projects.length > 1 && <select aria-label="Project" value={projectId} onChange={(e) => setPicked(e.target.value)} className="min-h-11 max-w-40 rounded-full bg-panel px-3 font-semibold">{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}
      <span className="flex gap-1"><Button disabled={act.isPending} onClick={keep}>Make it a task</Button><Button look="bare" onClick={onDone}>No thanks</Button></span>
    </section>
  )
}

// ---- My own settings for a group ----
const ALERT_NAMES: Record<Alerts, [string, string]> = {
  all: ['Every message', 'A banner for each one.'], mentions: ['Only what needs me', 'Mentions and replies.'], none: ['Nothing', 'New messages still count as unread.'],
}
export function MyGroup({ channel: c, team }: { channel: ChannelDetail; team: TeamDetail }) {
  const id = useId()
  const act = useAct()
  const all = useQuery(channelsQuery(team.id)).data ?? []
  const mine = all.find((x) => x.id === c.id)
  const save = (change: object) => act.mutate(() => api('PATCH', `/channels/${c.id}/mine`, change))
  const sections = [...new Set(all.map((x) => x.section).filter(Boolean))]
  return (
    <section aria-label="Just for you">
      <h3 className="text-xl font-extrabold">Just for you</h3>
      <fieldset className="mt-3"><legend className="mb-1.5 font-bold">Alert me about</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {ALERTS.map((a) => <label key={a} className="cursor-pointer rounded-2xl bg-mist p-3 has-checked:bg-lime has-checked:text-deep has-focus-visible:outline-3 has-focus-visible:outline-sky"><input type="radio" name={`${id}-alerts`} checked={c.alerts === a} onChange={() => save({ alerts: a })} className="sr-only" /><strong className="block">{ALERT_NAMES[a][0]}</strong><span className="text-sm">{ALERT_NAMES[a][1]}</span></label>)}
        </div>
      </fieldset>
      <div className="mt-4 flex flex-wrap items-end gap-3">
        <Button look={mine?.starred ? 'main' : 'quiet'} aria-pressed={!!mine?.starred} disabled={act.isPending} onClick={() => save({ starred: !mine?.starred })}><Star aria-hidden className="size-5" fill={mine?.starred ? 'currentColor' : 'none'} />{mine?.starred ? 'Starred' : 'Star it'}</Button>
        <label className="min-w-48 flex-1 font-bold">Your own section<input list={`${id}-sections`} key={mine?.section} defaultValue={mine?.section} maxLength={30} placeholder="Such as Classes" onBlur={(e) => { const section = e.target.value.trim(); if (section !== mine?.section) save({ section }) }} className={`${INPUT} mt-1.5 font-medium`} /></label>
        <datalist id={`${id}-sections`}>{sections.map((s) => <option key={s} value={s} />)}</datalist>
      </div>
      <p className="mt-2 text-sm text-soft">Starred ones stay at the top of your menu. A section groups them under a heading only you see.</p>
    </section>
  )
}

export const ExtraButtons = ({ onPoll, onEvent, item }: { onPoll: () => void; onEvent: () => void; item: string }) => (
  <>
    <button type="button" onClick={onPoll} className={item}><MessageSquareReply aria-hidden className="size-5" />Ask everyone (poll)</button>
    <button type="button" onClick={onEvent} className={item}><CalendarDays aria-hidden className="size-5" />Plan an event</button>
  </>
)
export const DecisionNote = ({ m, team }: { m: Message; team: TeamDetail }) => m.decision && (
  <Link to={`/t/${team.id}/p/${m.decision.projectId}/decisions`} className="press settle mt-2 flex w-fit max-w-full items-start gap-3 rounded-2xl bg-solid px-4 py-2.5 text-white hover:bg-solid-soft">
    <Check aria-hidden className="mt-0.5 size-5 shrink-0 text-lime" strokeWidth={3.4} /><span className="min-w-0"><strong className="block">Decided</strong><span className="block break-words">{m.decision.text}</span><span className="block text-sm text-white/80">{m.decision.projectName}</span></span>
  </Link>
)
export const ForwardedNote = ({ m }: { m: Message }) => m.forwarded && (
  <figure className="mt-1 max-w-[75ch] rounded-2xl bg-mist px-4 py-3 ring-1 ring-line ring-inset"><figcaption className="mb-1 flex items-center gap-2 text-sm text-soft"><Avatar name={m.forwarded.author} className="size-6 text-[0.65rem]" /><span><strong className="text-ink">{m.forwarded.author}</strong> in {m.forwarded.from}, {dayAndTime(m.forwarded.at)}</span></figcaption><p className="break-words whitespace-pre-wrap">{m.forwarded.body}</p></figure>
)
