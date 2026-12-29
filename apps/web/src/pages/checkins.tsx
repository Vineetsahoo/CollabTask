import type { Checkin } from '@collabtask/shared'
import { useQuery } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { api, channelsQuery, checkinsQuery, roundsQuery, tz } from '../api.ts'
import { Words } from '../compose.tsx'
import { clock, list, longDayName, localDay } from '../format.ts'
import { useTeam } from '../state.ts'
import { Avatar, Button, ButtonLink, ConfirmButton, Dialog, Empty, ErrorNote, Failed, Field, INPUT, Loading, Page, useAct } from '../ui.tsx'
import { dayAndTime } from '../when.tsx'

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const daysText = (days: number[]) => (days.length === 7 ? 'Every day' : days.join() === '1,2,3,4,5' ? 'Every weekday' : `Every ${list.format(days.map((d) => DAYS[d]!))}`)

export function Checkins() {
  const team = useTeam()
  const checkins = useQuery(checkinsQuery(team.id))
  const [making, setMaking] = useState(false)
  const maker = team.role !== 'guest'
  if (checkins.isPending) return <Loading />
  if (!checkins.data) return <Failed error={checkins.error} retry={() => void checkins.refetch()} />
  return (
    <Page title="Check-ins" action={maker && <Button onClick={() => setMaking(true)}><Plus aria-hidden className="size-5" />New check-in</Button>}>
      {!checkins.data.length ? <Empty art="chat" title="Skip the meeting"><p>Ask a group the same question on the days you pick, such as “What did you finish today?”. People answer when they can, and the answers collect here.</p>{maker && <Button onClick={() => setMaking(true)}>Set one up</Button>}</Empty>
        : <div className="grid grid-cols-1 gap-3">{checkins.data.map((c) => <One key={c.id} c={c} />)}</div>}
      {making && <NewCheckin onClose={() => setMaking(false)} />}
    </Page>
  )
}

function One({ c }: { c: Checkin }) {
  const team = useTeam()
  const rounds = useQuery(roundsQuery(c.id))
  const act = useAct()
  return (
    <section aria-label={c.question} className="settle rounded-3xl bg-panel p-5 sm:p-7">
      <h2 className="text-2xl break-words sm:text-3xl">{c.question}</h2>
      <p className="mt-2 text-soft">{daysText(c.days)} at {c.time}{c.timeZone !== tz && ` (${c.timeZone.replaceAll('_', ' ')})`}, in <Link to={`/t/${team.id}/chat/${c.channelId}`} className="font-bold text-sky-deep underline underline-offset-4">{c.channelName}</Link>. {c.paused ? <strong className="text-ink">Paused.</strong> : `Next: ${dayAndTime(c.nextAt).replace(/^To/, 'to')}.`}</p>
      {rounds.isError ? <ErrorNote>{rounds.error.message}</ErrorNote> : rounds.data?.map((r, i) => (
        <details key={r.messageId} open={i === 0} className="mt-4 border-t border-line pt-2">
          <summary className="flex min-h-11 items-center gap-3 text-lg font-extrabold">{longDayName(localDay(new Date(r.at)))}<span className="font-medium text-soft">{r.answers.length} of {new Set([...r.answers.map((a) => a.by?.userId), ...r.waiting.map((w) => w.userId)]).size} answered</span></summary>
          <ul>{r.answers.map((a, j) => <li key={j} className="flex gap-3 py-2.5"><Avatar name={a.by?.name ?? '?'} id={a.by?.userId} className="size-9 text-xs" /><div className="min-w-0 flex-1"><p><strong>{a.by?.name ?? 'Someone who left'}</strong> <span className="text-sm text-soft">{clock(a.at)}</span></p><div className="max-w-[70ch] break-words"><Words text={a.body} mentions={[]} /></div></div></li>)}</ul>
          <div className="mt-1 flex flex-wrap items-center gap-3 pb-1">{i === 0 && <ButtonLink look="bright" className="ring-1 ring-line ring-inset" to={`/t/${team.id}/chat/${c.channelId}?thread=${r.messageId}`}>Add your answer</ButtonLink>}{r.waiting.length > 0 && <p className="min-w-0 text-soft">Still to answer: {r.waiting.length > 6 ? `${r.waiting.length} people` : list.format(r.waiting.map((w) => w.name))}</p>}</div>
        </details>
      ))}
      {rounds.data?.length === 0 && <p className="mt-4 border-t border-line pt-4 text-soft">Not asked yet.</p>}
      {c.canManage && <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-4"><Button look="quiet" disabled={act.isPending} onClick={() => act.mutate(() => api('PATCH', `/checkins/${c.id}`, { paused: !c.paused }))}>{c.paused ? 'Start again' : 'Pause'}</Button><ConfirmButton look="bare" title="Stop this check-in?" detail="It won't be asked again. Answers people gave stay in the group." action="Stop it" onConfirm={() => act.mutate(() => api('DELETE', `/checkins/${c.id}`))}>Stop for good</ConfirmButton></div>}
    </section>
  )
}

function NewCheckin({ onClose }: { onClose: () => void }) {
  const team = useTeam()
  const groups = useQuery(channelsQuery(team.id)).data?.filter((c) => c.joined && c.kind !== 'dm') ?? []
  const [days, setDays] = useState([1, 2, 3, 4, 5])
  const act = useAct()
  return (
    <Dialog title="New check-in" onClose={onClose}>
      <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); const data = new FormData(e.currentTarget); act.mutate(() => api('POST', `/channels/${data.get('group')}/checkins`, { question: data.get('question'), days, time: data.get('time'), timeZone: tz }), { onSuccess: onClose }) }}>
        <Field label="Question" name="question" required maxLength={200} defaultValue="What did you finish today?" />
        <label className="block font-bold">Ask<select name="group" required className={`${INPUT} mt-1.5 font-medium`}>{groups.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <fieldset><legend className="mb-1.5 font-bold">On these days</legend>
          <div className="flex flex-wrap gap-1.5">{[1, 2, 3, 4, 5, 6, 0].map((d) => <label key={d} className="press grid min-h-11 cursor-pointer place-items-center rounded-full bg-mist px-3.5 font-bold has-checked:bg-lime has-checked:text-deep has-focus-visible:outline-3 has-focus-visible:outline-sky"><input type="checkbox" checked={days.includes(d)} onChange={() => setDays(days.includes(d) ? days.filter((x) => x !== d) : [...days, d])} aria-label={DAYS[d]} className="sr-only" />{DAYS[d]!.slice(0, 3)}</label>)}</div>
        </fieldset>
        <Field label="At" name="time" type="time" required defaultValue="17:00" hint={`Your time, ${tz.replaceAll('_', ' ')}.`} />
        <Button type="submit" disabled={act.isPending || !days.length} className="w-full">Start asking</Button>
      </form>
    </Dialog>
  )
}
