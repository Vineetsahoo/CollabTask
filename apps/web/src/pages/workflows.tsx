import type { Rule, RuleInput } from '@collabtask/shared'
import { useQuery } from '@tanstack/react-query'
import { Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Navigate } from 'react-router'
import { api, channelsQuery, projectQuery, projectsQuery, rulesQuery } from '../api.ts'
import { plural, when } from '../format.ts'
import { useTeam } from '../state.ts'
import { canTake } from '../task.tsx'
import { Button, ConfirmButton, Dialog, Empty, Failed, Field, INPUT, Loading, Page, useAct } from '../ui.tsx'

export function Workflows() {
  const team = useTeam()
  const maker = team.role !== 'guest'
  const rules = useQuery({ ...rulesQuery(team.id), enabled: maker })
  const [making, setMaking] = useState(false)
  const [find, setFind] = useState('')
  if (!maker) return <Navigate to={`/t/${team.id}`} replace />
  if (rules.isPending) return <Loading />
  if (!rules.data) return <Failed error={rules.error!} retry={() => void rules.refetch()} />
  const shown = rules.data.filter((r) => r.name.toLowerCase().includes(find.trim().toLowerCase()))
  return (
    <Page title="Workflows" action={<Button onClick={() => setMaking(true)}><Plus aria-hidden className="size-5" />New workflow</Button>}>
      {!rules.data.length ? <Empty title="Let the board do the telling"><p>When a task is added, moved or finished, CollabTask can post in a group, give the task to someone, or let a person know.</p><Button onClick={() => setMaking(true)}>Make a workflow</Button></Empty> : (
        <>
          {rules.data.length > 4 && <input type="search" value={find} onChange={(e) => setFind(e.target.value)} aria-label="Find a workflow" placeholder="Find a workflow" className={`${INPUT} mb-3 max-w-sm`} />}
          <ul className="grid grid-cols-1 gap-3">{shown.map((r) => <RuleRow key={r.id} r={r} />)}</ul>
          {!shown.length && <p className="p-3 text-soft">No workflow has that name.</p>}
        </>
      )}
      {making && <NewRule onClose={() => setMaking(false)} />}
    </Page>
  )
}

function RuleRow({ r }: { r: Rule }) {
  const team = useTeam()
  const act = useAct()
  const project = useQuery(projectQuery(r.projectId)).data
  const channels = useQuery(channelsQuery(team.id)).data
  const who = team.members.find((m) => m.userId === r.userId)?.name ?? 'someone who left'
  const trigger = { created: 'is added', moved: `moves to ${project?.columns.find((c) => c.id === r.columnId)?.name ?? 'a column'}`, done: 'is finished' }[r.trigger]
  const action = { post: `post in ${channels?.find((c) => c.id === r.channelId)?.name ?? 'a group'}`, assign: `give it to ${who}`, notify: `let ${who} know` }[r.action]
  return (
    <li className={`settle flex flex-wrap items-center gap-4 rounded-3xl p-5 ${r.enabled ? 'bg-white' : 'bg-haze'}`}>
      <div className="min-w-0 flex-1 basis-64"><h2 className="text-xl break-words">{r.name}</h2><p className="mt-1">When a task in <strong>{project?.name ?? '…'}</strong> {trigger}, {action}.</p><p className="mt-1 text-sm text-soft">{r.runs ? `Ran ${plural(r.runs, 'time')}, last ${when(r.lastRunAt!).toLowerCase()}` : 'Has not run yet'}</p></div>
      <label className="flex min-h-11 cursor-pointer items-center gap-2.5 font-bold"><input type="checkbox" role="switch" aria-label={`${r.name} is on`} checked={r.enabled} disabled={act.isPending} onChange={(e) => { const enabled = e.target.checked; act.mutate(() => api('PATCH', `/rules/${r.id}`, { enabled })) }} className="switch" />{r.enabled ? 'On' : 'Off'}</label>
      <ConfirmButton look="bare" aria-label={`Delete ${r.name}`} title={`Delete ${r.name}?`} detail="It stops running straight away. What it already did stays." action="Delete" onConfirm={() => act.mutate(() => api('DELETE', `/rules/${r.id}`))}><Trash2 aria-hidden className="size-5" /></ConfirmButton>
    </li>
  )
}

function NewRule({ onClose }: { onClose: () => void }) {
  const team = useTeam()
  const projects = useQuery(projectsQuery(team.id)).data ?? []
  const groups = useQuery(channelsQuery(team.id)).data?.filter((c) => c.joined && c.kind !== 'dm') ?? []
  const [picked, setPicked] = useState('')
  const [trigger, setTrigger] = useState<RuleInput['trigger']>('done')
  const [action, setAction] = useState<RuleInput['action']>('post')
  const projectId = picked || projects[0]?.id || ''
  const project = useQuery({ ...projectQuery(projectId), enabled: !!projectId }).data
  const act = useAct('Workflow is on.')
  const select = `${INPUT} mt-1.5 font-medium`
  if (!projects.length) return <Dialog title="New workflow" onClose={onClose}><p>Workflows watch a project. Start a project first.</p></Dialog>
  return (
    <Dialog title="New workflow" onClose={onClose}>
      <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); const d = new FormData(e.currentTarget); act.mutate(() => api('POST', `/teams/${team.id}/rules`, { name: d.get('name'), projectId, trigger, action, columnId: d.get('columnId'), channelId: d.get('channelId'), userId: d.get('userId') }), { onSuccess: onClose }) }}>
        <Field label="Name" name="name" required maxLength={80} placeholder="Tell everyone when it's done" />
        <label className="block font-bold">In project<select value={projectId} onChange={(e) => setPicked(e.target.value)} className={select}>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="font-bold">When a task<select value={trigger} onChange={(e) => setTrigger(e.target.value as typeof trigger)} className={select}><option value="created">is added</option><option value="moved">moves to a column</option><option value="done">is finished</option></select></label>
          {trigger === 'moved' && <label className="font-bold">Column<select name="columnId" required className={select}>{project?.columns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="font-bold">Then<select value={action} onChange={(e) => setAction(e.target.value as typeof action)} className={select}><option value="post">post in a group</option><option value="assign">give it to someone</option><option value="notify">let someone know</option></select></label>
          {action === 'post' ? <label className="font-bold">Group<select name="channelId" required className={select}>{groups.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
            : <label className="font-bold">Person<select name="userId" required className={select}>{canTake(team, project).map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}</select></label>}
        </div>
        <Button type="submit" look="bright" disabled={act.isPending} className="w-full">Turn it on</Button>
      </form>
    </Dialog>
  )
}
