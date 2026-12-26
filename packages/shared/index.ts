import { z } from 'zod'

export const TEAM_COLORS = ['#1F6F54', '#2B5FA8', '#8A3FA0', '#B3421E', '#9A6700', '#0F6E78'] as const

export const ROLES = ['owner', 'admin', 'member', 'guest'] as const
export type Role = (typeof ROLES)[number]

const teamName = z.string().trim().min(1, 'Give your team a name.').max(60, 'Use 60 characters or fewer.')
const teamColor = z.enum(TEAM_COLORS)

export const createTeamInput = z.object({ name: teamName, color: teamColor })
export const updateTeamInput = z
  .object({ name: teamName, color: teamColor, membersCanInvite: z.boolean() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to change.')
// Nobody can be made an owner here, and an invite can never grant more than Member.
export const changeRoleInput = z.object({ role: z.enum(['admin', 'member', 'guest']) })
export const createInviteInput = z.object({
  role: z.enum(['member', 'guest']).default('member'),
  expiresInDays: z.union([z.literal(1), z.literal(7), z.literal(30)]).default(7),
  maxUses: z.number().int().min(1).max(1000).nullable().default(null),
  needsApproval: z.boolean().default(false),
})
export type CreateInviteInput = z.infer<typeof createInviteInput>

export type InviteStatus = 'active' | 'expired' | 'cancelled' | 'full'

export interface AppConfig {
  google: boolean
  email: boolean
  /** True when invite links point at this computer, so other devices cannot open them. */
  localOnly: boolean
}
export interface TeamSummary {
  id: string
  name: string
  color: string
  role: Role
}
export interface Member {
  userId: string
  name: string
  role: Role
  joinedAt: string
  /** Only sent to owners and admins. */
  email?: string
}
export interface JoinRequest {
  userId: string
  name: string
  email: string
  role: Role
  createdAt: string
}
export interface TeamDetail extends TeamSummary {
  membersCanInvite: boolean
  canInvite: boolean
  members: Member[]
  /** Empty unless you are an owner or admin. */
  requests: JoinRequest[]
}
export interface Invite {
  id: string
  url: string
  code: string
  role: Role
  needsApproval: boolean
  maxUses: number | null
  uses: number
  createdBy: string
  expiresAt: string
  status: InviteStatus
}
export interface InvitePreview {
  teamName: string
  teamColor: string
  inviterName: string
  needsApproval: boolean
  status: InviteStatus
}
export type AcceptResult = { result: 'joined' | 'already-member' | 'waiting'; teamId: string }

/** `ab3k-9xyz` and `AB3K9XYZ` are the same code. */
export const normaliseCode = (input: string) => input.toUpperCase().replace(/[^A-Z0-9]/g, '')
export const formatCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`

/** Only allow a path on this site, so a sign-in link cannot send someone elsewhere. */
export const safeNextPath = (next: string | null | undefined) =>
  next && /^\/(?![/\\])[^\\\s]*$/.test(next) ? next : '/app'
