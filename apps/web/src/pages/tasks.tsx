import type { TaskSummary } from '@collabtask/shared'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { myTasksQuery } from '../api.ts'
import { addDays, localDay } from '../format.ts'
import { newTask, useTeam } from '../state.ts'
import { TaskLine } from '../task.tsx'
import { Button, Empty, Failed, Loading, Page } from '../ui.tsx'

/** My open tasks, plus the ones just ticked here, which stay in place so they can be unticked. */
export function useMyTasks(teamId: string) {
  const query = useQuery(myTasksQuery(teamId))
  const [ticked, setTicked] = useState<TaskSummary[]>([])
  const open = query.data ?? []
  const tasks = [...open, ...ticked.filter((t) => !open.some((o) => o.id === t.id))].sort((a, b) => (a.dueOn ?? '9').localeCompare(b.dueOn ?? '9') || a.createdAt.localeCompare(b.createdAt))
  return {
    ...query, tasks,
    isDone: (t: TaskSummary) => ticked.some((x) => x.id === t.id) && !open.some((o) => o.id === t.id),
    tick: (t: TaskSummary) => (done: boolean) => setTicked((all) => (done ? [...all.filter((x) => x.id !== t.id), t] : all.filter((x) => x.id !== t.id))),
  }
}

export function MyTasks() {
  const team = useTeam()
  const mine = useMyTasks(team.id)
  const maker = team.role !== 'guest'
  if (mine.isPending) return <Loading />
  if (!mine.data) return <Failed error={mine.error!} retry={() => void mine.refetch()} />
  const today = localDay(), week = addDays(today, 7)
  const groups: [string, (d: string | null) => boolean][] = [
    ['Late', (d) => !!d && d < today], ['Today', (d) => d === today], ['Next 7 days', (d) => !!d && d > today && d <= week], ['Later', (d) => !!d && d > week], ['No date', (d) => !d],
  ]
  return (
    <Page title="My tasks" action={maker && <Button onClick={() => newTask.set({})}>New task</Button>}>
      {mine.tasks.length === 0 ? <Empty art="tasks" title="Nothing on your plate"><p>Tasks people give you, or that you take on yourself, show up here in the order they're due.</p></Empty> : (
        <div className="grid grid-cols-1 gap-3">
          {groups.map(([title, belongs]) => {
            const rows = mine.tasks.filter((t) => belongs(t.dueOn))
            return rows.length > 0 && (
              <section key={title} aria-label={title} className="rounded-3xl bg-panel p-3 sm:p-4">
                <h2 className="px-2 pt-1 pb-1 text-2xl">{title}</h2>
                <ul>{rows.map((t) => <TaskLine key={t.id} task={t} where done={mine.isDone(t)} canEdit={maker} onTicked={mine.tick(t)} />)}</ul>
              </section>
            )
          })}
        </div>
      )}
    </Page>
  )
}
