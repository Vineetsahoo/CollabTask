import type { Role } from '@collabtask/shared'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import type { Database } from './db.ts'
import { team, teamMember } from './schema.ts'

export class HttpError extends Error {
  statusCode: number
  constructor(statusCode: number, message: string) {
    super(message)
    this.statusCode = statusCode
  }
}
const notFound = () => new HttpError(404, "This team doesn't exist, or you're not in it.")

export const isAdmin = (role: Role) => role === 'owner' || role === 'admin'
export const canInvite = (role: Role, membersCanInvite: boolean) =>
  isAdmin(role) || (role === 'member' && membersCanInvite)

/** A malformed id gets the same answer as an unknown one. */
export function parseId(id: string) {
  if (!z.uuid().safeParse(id).success) throw notFound()
  return id
}

/** Every team route starts here. Someone outside the team can't tell whether it exists. */
export async function requireMember(db: Database, teamId: string, userId: string) {
  const [row] = await db
    .select({ team, role: teamMember.role })
    .from(teamMember)
    .innerJoin(team, eq(team.id, teamMember.teamId))
    .where(and(eq(teamMember.teamId, parseId(teamId)), eq(teamMember.userId, userId)))
  if (!row) throw notFound()
  return row
}

export async function requireAdmin(db: Database, teamId: string, userId: string) {
  const row = await requireMember(db, teamId, userId)
  if (!isAdmin(row.role)) throw new HttpError(403, 'Only an owner or admin can do this.')
  return row
}
