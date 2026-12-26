import type { AppConfig, Invite, TeamDetail, TeamSummary } from '@collabtask/shared'
import { QueryClient, queryOptions } from '@tanstack/react-query'
import { createAuthClient } from 'better-auth/react'

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export async function api<T = void>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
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
export const invitesQuery = (id: string) => queryOptions({ queryKey: ['invites', id], queryFn: () => api<Invite[]>('GET', `/teams/${id}/invites`) })
