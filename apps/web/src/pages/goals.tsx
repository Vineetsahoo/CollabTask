import type { Goal } from '@collabtask/shared'
import { useQuery } from '@tanstack/react-query'
import { Pencil, Plus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, Navigate } from 'react-router'
import { api, goalsQuery, projectsQuery, workloadQuery } from '../api.ts'
import { celebrate, Special } from '../art.tsx'
import { dateOf, localDay, plural } from '../format.ts'
import { useTeam } from '../state.ts'
import { Avatar, Button, ConfirmButton, Dialog, Empty, Failed, Field, Loading, Page, useAct } from '../ui.tsx'

export function Goals() {
  const team = useTeam()
  const goals = useQuery({ ...goalsQuery(team.id), enabled: team.role !== 'guest' })
  const [open, setOpen] = useState<Goal | 'new' | null>(null)
  if (team.role === 'guest') return <Navigate to={`/t/${team.id}`} replace />
  if (goals.isPending) return <Loading />
  if (!goals.data) return <Failed error={goals.error} retry={() => void goals.refetch()} />
  return (
    <Page title="Goals" action={<Button onClick={() => setOpen('new')}><Plus aria-hidden className="size-5" />New goal</Button>}>
      {!goals.data.length ? <Empty title="What are you all working towards?"><p>Name the big thing and pick the projects that get you there. The goal moves by itself as their tasks finish.</p><Button onClick={() => setOpen('new')}>Set a goal</Button></Empty> : (
        <ul className="fit items-stretch [--col:36rem]">
          {goals.data.map((g) => {
            const part = g.total ? g.done / g.total : 0, reached = g.total > 0 && g.done === g.total, late = !reached && !!g.dueOn && g.dueOn < localDay()
            return (
              <li key={g.id} className={`settle flex gap-5 rounded-3xl p-5 sm:p-7 ${reached ? 'bg-lime text-deep' : 'bg-panel'}`}>
                <GoalBalloon part={part} reached={reached} />
                <div className="min-w-0 flex-1">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1"><h2 className="text-2xl break-words sm:text-3xl">{g.name}</h2><p className={`mt-1.5 ${reached ? '' : 'text-soft'}`}>{reached ? 'Reached' : g.dueOn ? <span className={late ? 'font-bold text-brick' : ''}>{late ? 'Was due' : 'By'} {dateOf(g.dueOn)}</span> : 'No date'}{g.owner && `, set by ${g.owner.name}`}</p></div>
                  <p className="text-right text-4xl leading-none font-extrabold tracking-tight sm:text-5xl">{Math.floor(part * 100)}%</p>
                  {g.canManage && <Button look="bare" className="px-3" aria-label={`Change ${g.name}`} onClick={() => setOpen(g)}><Pencil aria-hidden className="size-5" /></Button>}
                </div>
                <div role="progressbar" aria-label={g.name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor(part * 100)} className={`mt-5 h-4 overflow-clip rounded-full ${reached ? 'bg-white/50' : 'bg-haze'}`}><span className={`block h-full origin-left rounded-full transition-transform duration-700 ${reached ? 'bg-solid' : 'bg-sky'}`} style={{ transform: `scaleX(${part})` }} /></div>
                {g.projects.length ? <ul className="mt-4 flex flex-wrap gap-2">{g.projects.map((p) => <li key={p.id}><Link to={`/t/${team.id}/p/${p.id}/board`} className={`press flex min-h-10 items-center gap-2 rounded-full px-4 font-semibold ${reached ? 'bg-white/60' : 'bg-mist hover:bg-haze'}`}>{p.name}<span className={reached ? '' : 'text-soft'}>{p.done}/{p.total}</span></Link></li>)}</ul> : <p className="mt-4 text-soft">No project is linked yet, so this can't move.</p>}
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {open && <GoalForm goal={open === 'new' ? undefined : open} onClose={() => setOpen(null)} />}
    </Page>
  )
}

/** The whole team's balloon. It climbs as the projects finish. */
function GoalBalloon({ part, reached }: { part: number; reached: boolean }) {
  const was = useRef(reached)
  useEffect(() => { if (reached && !was.current) celebrate(); was.current = reached }, [reached])
  return <div aria-hidden className="sky relative hidden h-44 w-28 shrink-0 rounded-2xl sm:block"><div className="absolute bottom-1 left-1/2 w-14 transition-transform duration-1000 ease-float" style={{ transform: `translate(-50%, ${-part * 84}px)` }}><Special name="goal" className="w-full" /></div></div>
}

function GoalForm({ goal, onClose }: { goal?: Goal; onClose: () => void }) {
  const team = useTeam()
  const projects = useQuery(projectsQuery(team.id)).data ?? []
  const act = useAct()
  return (
    <Dialog title={goal ? 'Change this goal' : 'New goal'} onClose={onClose}>
      <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); const data = new FormData(e.currentTarget); const body = { name: data.get('name'), dueOn: data.get('dueOn') || null, projectIds: data.getAll('projects') }; act.mutate(() => (goal ? api('PUT', `/goals/${goal.id}`, body) : api('POST', `/teams/${team.id}/goals`, body)), { onSuccess: onClose }) }}>
        <Field label="What do you want to reach?" name="name" required maxLength={120} defaultValue={goal?.name} />
        <Field label="By when (optional)" name="dueOn" type="date" defaultValue={goal?.dueOn ?? ''} />
        <fieldset><legend className="mb-1 font-bold">Projects that get you there</legend>
          {projects.map((p) => <label key={p.id} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-2 font-semibold hover:bg-mist"><input type="checkbox" name="projects" value={p.id} defaultChecked={goal?.projects.some((x) => x.id === p.id)} className="size-5" />{p.name}<span className="ml-auto text-soft">{p.done}/{p.total}</span></label>)}
          {!projects.length && <p className="text-soft">There are no projects yet. You can link some later.</p>}
        </fieldset>
        <div className="flex flex-wrap justify-between gap-2"><Button type="submit" disabled={act.isPending}>{goal ? 'Save changes' : 'Set goal'}</Button>{goal && <ConfirmButton look="bare" className="text-brick" title={`Delete ${goal.name}?`} detail="Only the goal goes. Its projects and tasks stay." action="Delete goal" onConfirm={() => act.mutate(() => api('DELETE', `/goals/${goal.id}`), { onSuccess: onClose })}>Delete goal</ConfirmButton>}</div>
      </form>
    </Dialog>
  )
}

export function Workload() {
  const team = useTeam()
  const load = useQuery({ ...workloadQuery(team.id), enabled: team.role !== 'guest' })
  if (team.role === 'guest') return <Navigate to={`/t/${team.id}`} replace />
  if (load.isPending) return <Loading />
  if (!load.data) return <Failed error={load.error} retry={() => void load.refetch()} />
  const now = (l: { late: number; thisWeek: number }) => l.late + l.thisWeek
  const people = load.data.toSorted((a, b) => now(b) - now(a) || a.name.localeCompare(b.name))
  const most = Math.max(...people.map(now), 1), usual = people.reduce((n, p) => n + now(p), 0) / people.length
  const busy = people.filter((p) => now(p) >= 3 && now(p) > usual * 1.5), free = people.filter((p) => now(p) === 0)
  return (
    <Page title="Workload">
      <section aria-label="This week" className="rounded-3xl bg-panel p-5 sm:p-7">
        <p className="max-w-[60ch] text-xl leading-snug font-bold">{busy.length ? `${busy[0]!.name} has the most to do this week.${free.length ? ` ${free.length === 1 ? free[0]!.name : plural(free.length, 'person', 'people')} ${free.length === 1 ? 'has' : 'have'} nothing due.` : ''}` : usual ? 'This week looks evenly shared.' : 'Nothing is due this week.'}</p>
        <div className="mt-4 flex gap-5 text-sm font-semibold"><span className="flex items-center gap-2"><span aria-hidden className="size-3.5 rounded bg-coral text-deep" />Late</span><span className="flex items-center gap-2"><span aria-hidden className="size-3.5 rounded bg-sky" />Due by Sunday</span></div>
        <ul className="mt-5 space-y-5">
          {people.map((p) => (
            <li key={p.userId} className="grid items-center gap-x-4 gap-y-2 sm:grid-cols-[11rem_1fr_13rem]">
              <span className="flex min-w-0 items-center gap-3 font-bold"><Avatar name={p.name} id={p.userId} className="size-9 text-xs" /><span className="min-w-0 break-words">{p.name}</span></span>
              <span className="flex h-7 items-center gap-0.5"><span aria-hidden title={`${p.late} late`} className="h-full rounded-sm bg-coral text-deep last:rounded-r-lg empty:hidden" style={{ width: `${(p.late / most) * 88}%` }}>{p.late > 0 && ' '}</span><span aria-hidden title={`${p.thisWeek} due by Sunday`} className="h-full rounded-r-lg bg-sky empty:hidden" style={{ width: `${(p.thisWeek / most) * 88}%` }}>{p.thisWeek > 0 && ' '}</span><strong className="pl-2">{now(p)}<span className="sr-only"> due: {p.late} late, {p.thisWeek} by Sunday</span></strong></span>
              <span className="text-sm text-soft">{p.later} later, {p.undated} without a date{p.points > 0 && `, ${p.points} points`}</span>
            </li>
          ))}
        </ul>
      </section>
      <p className="mt-4 px-2 text-soft">Counted from open tasks with someone's name on them. Epics are left out.</p>
    </Page>
  )
}
