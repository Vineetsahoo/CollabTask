import { duration, noticeLink, noticeTitle, STICKERS, type ProjectSummary } from '@collabtask/shared'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { ArrowRight, Check } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { activityQuery, auth, awayQuery, calendarQuery, channelsQuery, meQuery, noticesQuery, projectsQuery, savedQuery, timeQuery } from '../api.ts'
import { addDays, clock, localDay, plural, weekdayOf, when } from '../format.ts'
import { newTask, useTeam } from '../state.ts'
import { celebrate, Special } from '../art.tsx'
import farCloud from '../assets/cloud-far.webp'
import lateCloud from '../assets/cloud-late.webp'
import { Sentence, TaskLine } from '../task.tsx'
import { Avatar, Balloon, Button, ButtonLink, Loading } from '../ui.tsx'
import { needsYou } from './away.tsx'
import { authorOf } from './chat.tsx'
import { NewProject } from './project.tsx'
import { useMyTasks } from './tasks.tsx'

/** A project hanging from its balloon. The more of it is done, the higher it floats. */
export function Lift({ project: p, to, className = '' }: { project: ProjectSummary; to: string; className?: string }) {
  const full = p.total > 0 && p.done === p.total
  const was = useRef(full)
  const [leaving, setLeaving] = useState(false)
  useEffect(() => {
    if (full && !was.current) { setLeaving(true); celebrate() }
    was.current = full
  }, [full])
  return (
    <div className={`lift ${leaving ? 'takeoff' : ''} ${className}`} style={{ '--p': p.total ? p.done / p.total : 0 }} onAnimationEnd={(e) => e.animationName === 'takeoff' && setLeaving(false)}>
      {p.late > 0 && <img src={lateCloud} alt="" aria-hidden className="late" />}
      <Balloon look={p.look} shape={p.shape} />
      <Link to={to} className="press relative block rounded-2xl bg-panel px-3.5 py-3 text-left text-ink shadow-(--lift)">
        <span className="flex justify-between gap-2 leading-tight font-extrabold"><span className="line-clamp-2 min-w-0 break-words">{p.name}</span><span className="font-semibold whitespace-nowrap text-soft">{p.done}/{p.total}<span className="sr-only"> done</span></span></span>
        <span className="mt-1 block truncate text-[0.95rem] text-soft">{p.late > 0 && <strong className="text-brick">{p.late} late. </strong>}{full ? 'All done' : p.next ? `Next: ${p.next}` : 'No tasks yet'}</span>
      </Link>
    </div>
  )
}

const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine']

export function Home() {
  const team = useTeam()
  const me = auth.useSession().data!.user
  const base = `/t/${team.id}`
  const maker = team.role !== 'guest'
  const projects = useQuery(projectsQuery(team.id))
  const mine = useMyTasks(team.id)
  const [starting, setStarting] = useState(false)
  if (projects.isPending || mine.isPending) return <Loading />

  const hour = new Date().getHours()
  const soon = (mine.data ?? []).filter((t) => t.dueOn && t.dueOn <= addDays(localDay(), 1)).length
  const all = projects.data ?? []
  return (
    <div>
      <title>{`Home | ${team.name}`}</title>
      <section aria-label="Your projects" className="sky sky-wide on-sky rounded-3xl p-5 lg:h-[28.5rem] lg:rounded-4xl lg:px-7 lg:py-6">
        <div aria-hidden className="clouds"><img src={farCloud} alt="" className="far" /></div>
        <EventToday />
        <div className="relative z-10 flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-[clamp(2.4rem,4.4vw,4rem)] break-words">{hour < 12 ? 'Morning' : hour < 18 ? 'Afternoon' : 'Evening'}, {me.name.split(' ')[0]}</h1>
            <p className="mt-3 text-lg">{soon ? `${WORDS[soon] ?? soon} ${soon === 1 ? 'thing is' : 'things are'} due by tomorrow.` : mine.data?.length ? 'Nothing is due by tomorrow.' : all.length ? 'Nothing is waiting on you.' : 'Your projects will float here.'}</p>
          </div>
          {maker && <div className="flex gap-2">{all.length > 0 && <Button look="glass" onClick={() => setStarting(true)}>New project</Button>}{all.length > 0 && <Button look="bright" onClick={() => newTask.set({})}>New task</Button>}</div>}
        </div>
        {all.length ? (
          <div tabIndex={all.length > 4 ? 0 : undefined} role="group" aria-label="Projects, highest is closest to done" className="air scroll-thin">
            {all.map((p) => <Lift key={p.id} project={p} to={`${base}/p/${p.id}/board`} />)}
          </div>
        ) : (
          <div className="air justify-center">
            <div className="lift" style={{ '--p': 0.25 }}><Balloon look="lime" />{maker ? <Button look="bright" onClick={() => setStarting(true)}>Start your first project</Button> : <p className="rounded-2xl bg-panel px-4 py-3 text-ink">No project is shared with you yet.</p>}</div>
          </div>
        )}
      </section>

      <div className="mt-3 grid items-start gap-3 lg:grid-cols-[1.35fr_1fr]">
        <div className="grid min-w-0 gap-3">
          <NoWayBack />
          <Returned />
          <GettingStarted projects={all.length} />
          <section aria-labelledby="yours" className="rounded-3xl bg-panel p-4 sm:p-5">
            <div className="flex items-center justify-between gap-3 px-2"><h2 id="yours" className="text-2xl">Yours to do</h2>{mine.tasks.length > 0 && <ButtonLink look="quiet" to={`${base}/my-tasks`}>See all</ButtonLink>}</div>
            {mine.tasks.length ? <ul className="mt-2">{mine.tasks.slice(0, 6).map((t) => <TaskLine key={t.id} task={t} where done={mine.isDone(t)} canEdit={maker} onTicked={mine.tick(t)} />)}</ul> : <p className="mt-2 px-2 text-soft">Tasks with your name on them show up here, soonest first.</p>}
          </section>
          <Recent />
        </div>
        <div className="grid min-w-0 gap-3"><WaitingForYou /><SavedForYou /><Week /></div>
      </div>
      {starting && <NewProject team={team} onClose={() => setStarting(false)} />}
    </div>
  )
}

/** An airship carries the name of what the team is doing today. */
function EventToday() {
  const team = useTeam(), today = localDay()
  const next = useQuery(calendarQuery(team.id, today, today)).data?.events.find((e) => e.mine !== 'no' && Date.parse(e.endsAt ?? e.startsAt) > Date.now() - 3_600_000)
  if (!next) return null
  return <Link to={`/t/${team.id}/chat/${next.channelId}?thread=${next.messageId}`} title={`${next.title}, ${clock(next.startsAt)}`} aria-label={`Today at ${clock(next.startsAt)}: ${next.title}`} className="airship max-lg:hidden"><Special name="airship" className="w-full" /><span>{next.title}</span></Link>
}

/** Without a saved code, a forgotten password means a lost account. */
function NoWayBack() {
  const me = useQuery(meQuery).data
  if (!me || me.recoveryMadeAt) return null
  return <section aria-label="Recovery code" className="flex flex-wrap items-center justify-between gap-3 rounded-3xl bg-panel p-4 pl-6 sm:p-5 sm:pl-7"><p className="min-w-0 flex-1 basis-60"><strong className="block text-lg">Save a recovery code</strong><span className="text-soft">It's the only way back in if you forget your password.</span></p><ButtonLink look="quiet" to="/account">Get my code</ButtonLink></section>
}

/** The first steps for a new team. Goes away for good once they are done. */
function GettingStarted({ projects }: { projects: number }) {
  const team = useTeam()
  const channels = useQuery(channelsQuery(team.id)).data
  if (team.role === 'guest' || !channels) return null
  const base = `/t/${team.id}`
  const first = channels.find((c) => c.joined && c.kind !== 'dm')
  const steps = [
    { done: team.members.length > 1, text: 'Bring your people in', detail: 'Show them a QR code, or send a link.', to: `${base}/invites`, can: team.canInvite },
    { done: channels.some((c) => c.lastAt), text: 'Say hello', detail: `Everyone is already in ${first?.name ?? 'general'}.`, to: `${base}/chat/${first?.id ?? ''}`, can: !!first },
    { done: projects > 0, text: 'Start a project', detail: 'Each one gets its own balloon and board.', to: `${base}/projects`, can: true },
  ].filter((s) => s.can)
  if (steps.every((s) => s.done)) return null
  return (
    <section aria-labelledby="start" className="rounded-3xl bg-solid p-5 text-white sm:p-6">
      <h2 id="start" className="text-2xl">Get {team.name} going</h2>
      <ol className="on-sky mt-3">
        {steps.map((s) => (
          <li key={s.text}>
            <Link to={s.to} className="flex min-h-16 items-center gap-4 rounded-2xl px-2 hover:bg-solid-soft">
              <span aria-hidden className={`grid size-7 shrink-0 place-items-center rounded-lg ${s.done ? 'bg-lime text-deep' : 'border-2 border-white/60'}`}>{s.done && <Check className="size-5" strokeWidth={3.2} />}</span>
              <span className="min-w-0 flex-1"><strong className={s.done ? 'line-through opacity-70' : ''}>{s.text}</strong>{s.done ? <span className="sr-only"> (done)</span> : <span className="block text-white/80">{s.detail}</span>}</span>
              {!s.done && <ArrowRight aria-hidden className="size-5" />}
            </Link>
          </li>
        ))}
      </ol>
    </section>
  )
}

/** Shown once to someone who comes back after a while. */
function Returned() {
  const team = useTeam()
  const away = useQuery(awayQuery(team.id)).data
  if (!away?.returned) return null
  const facts = [away.decisions.length && plural(away.decisions.length, 'decision'), away.done.length && `${plural(away.done.length, 'task')} done`, needsYou(away) && plural(needsYou(away), 'thing needs you', 'things need you')].filter((f) => typeof f === 'string')
  return (
    <section aria-labelledby="away" className="settle flex flex-wrap items-center justify-between gap-4 rounded-3xl bg-lime text-deep p-5 sm:p-6">
      <div className="min-w-0"><h2 id="away" className="text-2xl">While you were away</h2><p className="mt-1.5 text-lg">{facts.length ? `${facts.join(', ')}.` : 'It was quiet.'}</p></div>
      <ButtonLink to={`/t/${team.id}/away`}>Catch me up</ButtonLink>
    </section>
  )
}

function SavedForYou() {
  const team = useTeam()
  const saved = useQuery(savedQuery(team.id)).data?.filter((s) => !s.message.deleted) ?? []
  if (!saved.length) return null
  return (
    <section aria-labelledby="saved" className="rounded-3xl bg-panel p-5 sm:p-6">
      <div className="flex items-center justify-between gap-3"><h2 id="saved" className="text-2xl">Saved</h2><ButtonLink look="quiet" to={`/t/${team.id}/saved`}>See all</ButtonLink></div>
      <ul className="mt-2">{saved.slice(0, 3).map(({ message: m, channelName, remindAt }) => <li key={m.id}><Link to={`/t/${team.id}/chat/${m.channelId}?thread=${m.parentId ?? m.id}`} className="-mx-2 block rounded-2xl px-2 py-2 hover:bg-mist"><span className="line-clamp-2 font-semibold break-words">{m.body || m.forwarded?.body || (m.sticker ? `Sticker: ${STICKERS[m.sticker]}` : 'A file')}</span><span className="text-sm text-soft">{authorOf(m)} in {channelName}{remindAt && `. Reminder ${when(remindAt)}`}</span></Link></li>)}</ul>
    </section>
  )
}

function Recent() {
  const team = useTeam()
  const rows = useInfiniteQuery(activityQuery(team.id)).data?.pages[0]?.slice(0, 7) ?? []
  if (!rows.length) return null
  return (
    <section aria-labelledby="recent" className="rounded-3xl bg-panel p-5 sm:px-7">
      <div className="flex items-center justify-between gap-3"><h2 id="recent" className="text-2xl">What just happened</h2><ButtonLink look="quiet" to={`/t/${team.id}/activity`}>See all</ButtonLink></div>
      <ul aria-live="polite" className="mt-2">{rows.map((a) => <li key={a.id} className="settle flex items-start gap-3 py-2"><Avatar name={a.actor?.name ?? 'Workflow'} id={a.actor?.userId} className="size-9 text-xs" /><p className="line-clamp-2 min-w-0 flex-1 pt-1.5 leading-snug break-words"><Sentence a={a} /></p><time dateTime={a.at} className="pt-1.5 text-sm whitespace-nowrap text-soft">{when(a.at)}</time></li>)}</ul>
    </section>
  )
}

function WaitingForYou() {
  const team = useTeam()
  const notices = useQuery(noticesQuery(team.id)).data ?? []
  const waiting = notices.filter((n) => !n.read && ['mention', 'reply', 'comment', 'request', 'form', 'checkin', 'unsent'].includes(n.kind))
  const n = waiting[0]
  if (!n) return null
  return (
    <section aria-labelledby="waiting" className="settle rounded-3xl bg-solid p-6 text-white">
      <h2 id="waiting" className="text-2xl">Waiting for you</h2>
      <p className="mt-4 flex items-center gap-3 font-semibold"><Avatar name={n.from ?? '?'} className="size-9 text-xs" />{noticeTitle(n.kind, n.from ?? 'Someone')}</p>
      <p className="mt-3 line-clamp-4 text-xl leading-snug break-words">{n.text}</p>
      <div className="on-sky mt-5 flex flex-wrap items-center gap-3"><ButtonLink look="bright" to={noticeLink(team.id, n)}>{{ request: 'See the request', form: 'See the request', checkin: 'Answer', unsent: 'See the group' }[n.kind as string] ?? 'Reply'}</ButtonLink>{waiting.length > 1 && <span className="text-white/80">and {plural(waiting.length - 1, 'more', 'more')}</span>}</div>
    </section>
  )
}

function Week() {
  const team = useTeam()
  const today = localDay()
  const days = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6))
  const entries = useQuery(timeQuery(team.id, { from: days[0]!, to: today, mine: '1' })).data ?? []
  const spent = days.map((d) => entries.filter((e) => localDay(new Date(e.startedAt)) === d).reduce((n, e) => n + e.minutes, 0))
  const total = spent.reduce((a, b) => a + b, 0), most = Math.max(...spent, 1)
  return (
    <section aria-labelledby="week" className="rounded-3xl bg-panel p-5 sm:p-6">
      <div className="flex items-center justify-between gap-3"><h2 id="week" className="text-2xl">{total ? `${duration(total)} this week` : 'Your time'}</h2><ButtonLink look="quiet" to={`/t/${team.id}/time`}>{total ? 'See time' : 'Track time'}</ButtonLink></div>
      {total ? (
        <ul className="mt-5 grid h-36 grid-cols-7 items-end gap-2">
          {days.map((d, i) => (
            <li key={d} className={`flex h-full flex-col justify-end gap-1.5 text-center text-sm ${d === today ? 'font-extrabold' : 'text-soft'}`}>
              <span className="whitespace-nowrap max-sm:text-xs">{spent[i] ? duration(spent[i]!) : ''}</span>
              <span aria-hidden className={`block rounded-xl ${d === today ? 'bg-sky' : 'bg-[#a9c7ff]'}`} style={{ height: `${Math.max(spent[i] ? 5 : 2, (spent[i]! / most) * 68)}%` }} />{weekdayOf(d)}<span className="sr-only">: {duration(spent[i]!)}</span>
            </li>
          ))}
        </ul>
      ) : <p className="mt-2 text-soft">Open a task and start its timer. The hours add up here.</p>}
    </section>
  )
}
