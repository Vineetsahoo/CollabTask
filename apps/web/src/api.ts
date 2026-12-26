import {
  MAX_FILE, type Activity, type AppConfig, type Burndown, type ChannelDetail, type ChannelSummary, type FileInfo, type Invite, type Message, type MessagePage,
  type Notification, type ProjectDetail, type ProjectSummary, type Report, type Rule, type TaskDetail, type TaskSummary, type TeamDetail, type TeamSummary, type TimeEntry,
} from '@collabtask/shared'
import { infiniteQueryOptions, QueryClient, queryOptions } from '@tanstack/react-query'
import { createAuthClient } from 'better-auth/react'

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export async function api<T = void>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method,
    ...(body !== undefined && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  }).catch(() => {
    throw new ApiError(0, "Can't reach CollabTask. Check your connection, then try again.")
  })
  const data = response.status === 204 ? undefined : await response.json().catch(() => undefined)
  if (!response.ok) throw new ApiError(response.status, data?.message ?? 'Something went wrong. Try again.')
  return data as T
}

export async function upload(path: string, file: File): Promise<FileInfo> {
  if (file.size > MAX_FILE) throw new ApiError(413, `${file.name} is over 5 MB. Pick a smaller file.`)
  const response = await fetch(`/api${path}`, {
    method: 'POST', body: file, headers: { 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(file.name) },
  }).catch(() => { throw new ApiError(0, `${file.name} didn't upload. Check your connection, then try again.`) })
  const data = await response.json().catch(() => undefined)
  if (!response.ok) throw new ApiError(response.status, data?.message ?? `${file.name} didn't upload. Try again.`)
  return data
}

export const auth = createAuthClient()

export const queries = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      // Trying again won't help when the answer is "no".
      retry: (count, error) => count < 2 && !(error instanceof ApiError && error.status >= 400 && error.status < 500),
    },
  },
})

export const configQuery = queryOptions({ queryKey: ['config'], queryFn: () => api<AppConfig>('GET', '/config'), staleTime: Infinity })
export const teamsQuery = queryOptions({ queryKey: ['teams'], queryFn: () => api<TeamSummary[]>('GET', '/teams') })
export const teamQuery = (id: string) => queryOptions({ queryKey: ['team', id], queryFn: () => api<TeamDetail>('GET', `/teams/${id}`) })
export const invitesQuery = (id: string, channelId?: string) =>
  queryOptions({ queryKey: ['invites', id, channelId], queryFn: () => api<Invite[]>('GET', `/teams/${id}/invites${channelId ? `?channelId=${channelId}` : ''}`) })

const get = <T>(queryKey: unknown[], path: string) => queryOptions({ queryKey, queryFn: () => api<T>('GET', path) })
export const channelsQuery = (team: string) => get<ChannelSummary[]>(['channels', team], `/teams/${team}/channels`)
export const channelQuery = (id: string) => get<ChannelDetail>(['channel', id], `/channels/${id}`)
export const messagesQuery = (id: string) => infiniteQueryOptions({
  queryKey: ['messages', id],
  queryFn: ({ pageParam }) => api<MessagePage>('GET', `/channels/${id}/messages${pageParam ? `?before=${pageParam}` : ''}`),
  initialPageParam: 0,
  getNextPageParam: (page) => (page.more ? page.messages[0]!.seq : undefined),
})
export const pinsQuery = (id: string) => get<Message[]>(['pins', id], `/channels/${id}/pins`)
export const threadQuery = (id: string) => get<Message[]>(['thread', id], `/messages/${id}/thread`)
export const projectsQuery = (team: string) => get<ProjectSummary[]>(['projects', team], `/teams/${team}/projects`)
export const projectQuery = (id: string) => get<ProjectDetail>(['project', id], `/projects/${id}`)
export const tasksQuery = (project: string) => get<TaskSummary[]>(['tasks', project], `/projects/${project}/tasks`)
export const taskQuery = (id: string) => get<TaskDetail>(['task', id], `/tasks/${id}`)
export const myTasksQuery = (team: string) => get<TaskSummary[]>(['my-tasks', team], `/teams/${team}/my-tasks`)
export const noticesQuery = (team: string) => get<Notification[]>(['notices', team], `/teams/${team}/notifications`)
export const timerQuery = get<{ timer: TimeEntry | null }>(['timer'], '/timer')
export const rulesQuery = (team: string) => get<Rule[]>(['rules', team], `/teams/${team}/rules`)
export const activityQuery = (team: string, filter: Record<string, string> = {}) => infiniteQueryOptions({
  queryKey: ['activity', team, filter],
  queryFn: ({ pageParam }) => api<Activity[]>('GET', `/teams/${team}/activity?${new URLSearchParams({ ...filter, ...(pageParam && { before: String(pageParam) }) })}`),
  initialPageParam: 0,
  getNextPageParam: (page) => (page.length === 50 ? page.at(-1)!.id : undefined),
})
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
export const timeQuery = (team: string, filter: Record<string, string>) => get<TimeEntry[]>(['time', team, filter], `/teams/${team}/time?${new URLSearchParams({ tz, ...filter })}`)
export const reportQuery = (team: string, filter: Record<string, string>) => get<Report>(['report', team, filter], `/teams/${team}/report?${new URLSearchParams({ tz, ...filter })}`)
export const burndownQuery = (sprint: string) => get<Burndown>(['burndown', sprint], `/sprints/${sprint}/burndown?tz=${encodeURIComponent(tz)}`)
