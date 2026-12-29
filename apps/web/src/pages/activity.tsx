import type { ActivityKind } from '@collabtask/shared'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { activityQuery, projectsQuery } from '../api.ts'
import { addDays, clock, localDay, longDayName } from '../format.ts'
import { useTeam } from '../state.ts'
import { Sentence } from '../task.tsx'
import { Avatar, Button, Empty, Failed, INPUT, Loading, Page } from '../ui.tsx'

const KINDS: Record<string, ActivityKind[]> = {
  'Tasks added and finished': ['created', 'moved', 'deleted'],
  'Changes to tasks': ['title', 'description', 'type', 'priority', 'assignee', 'labels', 'due', 'estimate', 'sprint', 'parent', 'link', 'unlink', 'start', 'repeat', 'hill', 'field'],
  'Comments and files': ['comment', 'file'],
  'Sprints and time': ['sprint-started', 'sprint-completed', 'time'],
  'Decisions, pages and goals': ['decision', 'page', 'goal'],
  'People and set-up': ['joined', 'left', 'project', 'rule'],
}

export function ActivityPage() {
  const team = useTeam()
  const projects = useQuery(projectsQuery(team.id)).data ?? []
  const [filter, setFilter] = useState({ projectId: '', userId: '', kind: '', days: '' })
  const query: Record<string, string> = {}
  if (filter.projectId) query.projectId = filter.projectId
  if (filter.userId) query.userId = filter.userId
  if (filter.kind) query.kind = KINDS[filter.kind]!.join()
  if (filter.days) query.from = new Date(`${addDays(localDay(), 1 - Number(filter.days))}T00:00`).toISOString()
  const log = useInfiniteQuery(activityQuery(team.id, query))
  const rows = log.data?.pages.flat() ?? []
  const pick = (key: keyof typeof filter, label: string, any: string, options: [string, string][]) => (
    <select aria-label={label} value={filter[key]} onChange={(e) => setFilter({ ...filter, [key]: e.target.value })} className={`${INPUT} sm:w-auto`}>
      <option value="">{any}</option>{options.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
    </select>
  )
  return (
    <Page title="Activity">
      <div className="mb-3 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
        {pick('userId', 'Person', 'Everyone', team.members.map((m) => [m.userId, m.name]))}
        {pick('projectId', 'Project', 'All projects', projects.map((p) => [p.id, p.name]))}
        {pick('kind', 'Kind', 'Everything', Object.keys(KINDS).map((k) => [k, k]))}
        {pick('days', 'When', 'Any time', [['1', 'Today'], ['7', 'Last 7 days'], ['30', 'Last 30 days']])}
      </div>
      {log.isPending ? <Loading /> : log.isError ? <Failed error={log.error} retry={() => void log.refetch()} /> : !rows.length ? <Empty art="search" title="Nothing here"><p>{Object.keys(query).length ? 'Nothing matches these filters.' : 'Everything that happens to your projects is written down here.'}</p></Empty> : (
        <div className="rounded-3xl bg-panel p-4 sm:p-6">
          <ul>
            {rows.map((a, i) => {
              const day = localDay(new Date(a.at)), before = rows[i - 1]
              const first = !before || localDay(new Date(before.at)) !== day
              return [
                first && <li key={day} className="pt-5 pb-1 text-xl font-extrabold tracking-tight first:pt-0">{longDayName(day)}</li>,
                <li key={a.id} className="settle flex items-start gap-3 py-2"><Avatar name={a.actor?.name ?? 'Workflow'} id={a.actor?.userId} className="size-9 text-xs" /><p className="min-w-0 flex-1 pt-1.5 leading-snug break-words"><Sentence a={a} /></p><time dateTime={a.at} className="pt-1.5 text-sm whitespace-nowrap text-soft">{clock(a.at)}</time></li>,
              ]
            })}
          </ul>
          {log.hasNextPage && <Button look="quiet" className="mt-4" disabled={log.isFetchingNextPage} onClick={() => void log.fetchNextPage()}>Show older</Button>}
        </div>
      )}
    </Page>
  )
}
