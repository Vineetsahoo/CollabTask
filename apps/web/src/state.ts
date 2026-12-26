import type { CreateTaskInput, TeamDetail } from '@collabtask/shared'
import { useOutletContext, useSearchParams } from 'react-router'
import { store } from './live.ts'

export const useTeam = () => useOutletContext<TeamDetail>()

/** One value kept in the address, so a link opens the same thing and Back closes it. */
export function useParam(name: string) {
  const [params, setParams] = useSearchParams()
  return [params.get(name), (value: string | null) => setParams((p) => {
    if (value) p.set(name, value)
    else p.delete(name)
    return p
  }, { replace: !value })] as const
}
/** Opens a task on top of whatever page you are on. */
export const useTaskLink = () => {
  const [params] = useSearchParams()
  return (id: string) => { const p = new URLSearchParams(params); p.set('task', id); return `?${p}` }
}

/** The "New task" window, which any page can open with some of it already filled in. */
export const newTask = store<(Partial<CreateTaskInput> & { projectId?: string }) | null>(null)
/** Where the last task was made from, so its card can travel from there into the conversation. */
export const madeTask = { id: '', from: undefined as DOMRect | undefined }
