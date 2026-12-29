import { noticeLink, noticeTitle, type Away } from '@collabtask/shared'
import { useQuery } from '@tanstack/react-query'
import { Check } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'
import { api, awayQuery } from '../api.ts'
import plane from '../assets/plane.webp'
import { localDay, longDayName, plural, when } from '../format.ts'
import { useTaskLink, useTeam } from '../state.ts'
import { TaskLine } from '../task.tsx'
import { Avatar, Button, ButtonLink, Failed, Loading, useAct } from '../ui.tsx'

/** Things that need this person, counted once each. */
export const needsYou = (a: Away) => a.mine.length + a.notices.length

const Part = ({ title, children }: { title: string; children: ReactNode }) => <section aria-label={title} className="rounded-3xl bg-panel p-4 sm:p-6"><h2 className="px-1 text-2xl">{title}</h2><div className="mt-2">{children}</div></section>

export function CatchUp() {
  const team = useTeam()
  const away = useQuery(awayQuery(team.id))
  const link = useTaskLink()
  const navigate = useNavigate()
  const act = useAct()
  const maker = team.role !== 'guest'
  if (away.isPending) return <Loading />
  if (!away.data) return <Failed error={away.error} retry={() => void away.refetch()} />
  const a = away.data, quiet = !needsYou(a) && !a.decisions.length && !a.done.length && !a.slipped.length && !a.busy.length
  return (
    <div className="max-w-4xl">
      <title>While you were away | CollabTask</title>
      <header className="sky sky-top on-sky mb-3 grid items-center gap-4 rounded-3xl p-6 sm:grid-cols-[1fr_auto] sm:p-8">
        <div><h1 className="text-4xl sm:text-6xl">{a.returned ? 'While you were away' : 'What changed'}</h1><p className="mt-4 text-lg">Since {longDayName(localDay(new Date(a.since))).replace(/^(Today|Yesterday)/, (w) => w.toLowerCase())}: {plural(a.decisions.length, 'decision')}, {plural(a.done.length, 'task')} done, {needsYou(a)} for you.</p></div>
        <img src={plane} alt="" width={1100} height={593} className="plane-in w-56 max-sm:hidden" />
      </header>
      <div className="grid grid-cols-1 gap-3">
        {quiet && <Part title="All quiet"><p className="px-1 text-soft">Nothing was decided or finished, and nobody is waiting on you.</p></Part>}
        {needsYou(a) > 0 && (
          <Part title="Needs you">
            {a.notices.length > 0 && <ul>{a.notices.map((n) => <li key={n.id}><Link to={noticeLink(team.id, n)} className="flex items-start gap-3 rounded-2xl px-2 py-2.5 hover:bg-mist"><Avatar name={n.from ?? '?'} className="size-9 text-xs" /><span className="min-w-0 flex-1"><strong className="block">{noticeTitle(n.kind, n.from ?? 'Someone')}</strong><span className="line-clamp-2 break-words text-ink-soft">{n.text}</span></span><time dateTime={n.at} className="text-sm text-soft">{when(n.at)}</time></Link></li>)}</ul>}
            {a.mine.length > 0 && <ul>{a.mine.map((t) => <TaskLine key={t.id} task={t} where canEdit={maker} />)}</ul>}
          </Part>
        )}
        {a.decisions.length > 0 && <Part title="Decided">
          <ul>{a.decisions.map((d) => <li key={d.id}><Link to={`/t/${team.id}/p/${d.projectId}/decisions`} className="block rounded-2xl px-2 py-2.5 hover:bg-mist"><strong className="block text-lg leading-snug break-words">{d.text}</strong><span className="text-soft">{d.projectName}, {d.by?.name ?? 'someone who left'}, {when(d.at)}</span></Link></li>)}</ul>
        </Part>}
        {a.done.length > 0 && <Part title="Got done">
          <ul>{a.done.map((t) => <li key={t.id}><Link to={link(t.id)} className="flex items-start gap-3 rounded-2xl px-2 py-2.5 hover:bg-mist"><span aria-hidden className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-lg bg-lime text-deep"><Check className="size-4" strokeWidth={3.4} /></span><span className="min-w-0 flex-1"><strong className="break-words">{t.title}</strong><span className="block text-sm text-soft">{t.projectName}{t.by && `, ${t.by}`}</span></span><time dateTime={t.at} className="text-sm text-soft">{when(t.at)}</time></Link></li>)}</ul>
        </Part>}
        {a.slipped.length > 0 && <Part title="Promises that slipped"><ul>{a.slipped.map((t) => <TaskLine key={t.id} task={t} where canEdit={false} />)}</ul></Part>}
        {a.busy.length > 0 && <Part title="Where people talked"><ul className="flex flex-wrap gap-2 pt-1">{a.busy.map((b) => <li key={b.channelId}><ButtonLink look="quiet" to={`/t/${team.id}/chat/${b.channelId}`}>{b.name}<span className="font-semibold text-soft">{plural(b.messages, 'message')}</span></ButtonLink></li>)}</ul></Part>}
        <Button look="bright" className="justify-self-start px-7" disabled={act.isPending} onClick={() => act.mutate(() => api('POST', `/teams/${team.id}/away`), { onSuccess: () => navigate(`/t/${team.id}`) })}>I'm caught up</Button>
      </div>
    </div>
  )
}
