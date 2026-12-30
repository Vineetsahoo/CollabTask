import {
  MAX_FILE, type Away, type Calendar, type Checkin, type Decision, type FormDetail, type Goal, type Later, type Load, type Me, type PageDetail, type PageInfo, type PageVersion, type Round, type Saved, type SavedTemplate, type Activity, type AppConfig, type AvatarId, type Burndown, type ChannelDetail, type ChannelSummary, type FileInfo, type Invite, type Message, type MessagePage,
  type Notification, type ProjectDetail, type ProjectSummary, type Report, type Rule, type TaskDetail, type TaskSummary, type TeamDetail, type TeamSummary, type TimeEntry,
} from '@collabtask/shared'
import { infiniteQueryOptions, QueryClient, queryOptions } from '@tanstack/react-query'
import { createAuthClient } from 'better-auth/react'
import { ASLEEP_TEXT, reach, wasAsleep } from './wake.ts'

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/** Set while signing out. Anything still on the page then waits, instead of asking as nobody. */
export const leaving = { now: false }

export async function api<T = void>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
  if (leaving.now) return new Promise(() => {})
  const response = await reach(`/api${path}`, {
    method,
    ...(body !== undefined && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  }).catch(() => {
    throw new ApiError(0, "Can't reach CollabTask. Check your connection, then try again.")
  })
  const data = response.status === 204 ? undefined : await response.json().catch(() => undefined)
  if (!response.ok) throw new ApiError(response.status, data?.message ?? (wasAsleep(response.status) ? ASLEEP_TEXT : 'Something went wrong. Try again.'))
  return data as T
}

export async function upload(path: string, file: File): Promise<FileInfo> {
  if (file.size > MAX_FILE) throw new ApiError(413, `${file.name} is over 5 MB. Pick a smaller file.`)
  const response = await reach(`/api${path}`, {
    method: 'POST', body: file, headers: { 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(file.name) },
  }).catch(() => { throw new ApiError(0, `${file.name} didn't upload. Check your connection, then try again.`) })
  const data = await response.json().catch(() => undefined)
  if (!response.ok) throw new ApiError(response.status, data?.message ?? `${file.name} didn't upload. Try again.`)
  return data
}

/** Your own picture, already cropped and shrunk. */
export async function sendPhoto(photo: Blob): Promise<AvatarId> {
  const response = await reach('/api/me/photo', { method: 'PUT', body: photo, headers: { 'content-type': 'application/octet-stream' } })
    .catch(() => { throw new ApiError(0, "Your picture didn't upload. Check your connection, then try again.") })
  const data = await response.json().catch(() => undefined)
  if (!response.ok) throw new ApiError(response.status, data?.message ?? "Your picture didn't upload. Try again.")
  return data.avatar
}

export const auth = createAuthClient({ fetchOptions: { customFetchImpl: reach } })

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
export const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
export const timeQuery = (team: string, filter: Record<string, string>) => get<TimeEntry[]>(['time', team, filter], `/teams/${team}/time?${new URLSearchParams({ tz, ...filter })}`)
export const reportQuery = (team: string, filter: Record<string, string>) => get<Report>(['report', team, filter], `/teams/${team}/report?${new URLSearchParams({ tz, ...filter })}`)
export const burndownQuery = (sprint: string) => get<Burndown>(['burndown', sprint], `/sprints/${sprint}/burndown?tz=${encodeURIComponent(tz)}`)
export const meQuery = get<Me>(['me'], '/me')
export const laterQuery = (team: string) => get<Later[]>(['later', team], `/teams/${team}/later`)
export const savedQuery = (team: string) => get<Saved[]>(['saved', team], `/teams/${team}/saved`)
export const awayQuery = (team: string) => get<Away>(['away', team], `/teams/${team}/away`)
export const decisionsQuery = (project: string) => get<Decision[]>(['decisions', project], `/projects/${project}/decisions`)
export const calendarQuery = (team: string, from: string, to: string, projectId?: string) => get<Calendar>(['calendar', team, from, to, projectId], `/teams/${team}/calendar?${new URLSearchParams({ from, to, tz, ...(projectId && { projectId }) })}`)
export const workloadQuery = (team: string) => get<Load[]>(['workload', team], `/teams/${team}/workload?tz=${encodeURIComponent(tz)}`)
export const goalsQuery = (team: string) => get<Goal[]>(['goals', team], `/teams/${team}/goals`)
export const templatesQuery = (team: string) => get<SavedTemplate[]>(['templates', team], `/teams/${team}/templates`)
export const formQuery = (project: string) => get<{ form: FormDetail | null }>(['form', project], `/projects/${project}/form`)
export const pagesQuery = (team: string) => get<PageInfo[]>(['pages', team], `/teams/${team}/pages`)
export const pageQuery = (id: string) => get<PageDetail>(['page', id], `/pages/${id}`)
export const versionsQuery = (id: string) => get<PageVersion[]>(['versions', id], `/pages/${id}/versions`)
export const checkinsQuery = (team: string) => get<Checkin[]>(['checkins', team], `/teams/${team}/checkins`)
export const roundsQuery = (id: string) => get<Round[]>(['rounds', id], `/checkins/${id}/rounds`)

/** An id made here, so sending twice can't post twice. randomUUID only exists on https and localhost, and phones may open this over plain http on your own network. */
export const newId = () => {
  if (crypto.randomUUID) return crypto.randomUUID()
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6]! & 15) | 64
  b[8] = (b[8]! & 63) | 128
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}
