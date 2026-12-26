import type { Role } from '@collabtask/shared'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import type { Database } from './db.ts'
import { channel, channelMember, project, projectGuest, task, team, teamMember } from './schema.ts'

export class HttpError extends Error {
  statusCode: number
  constructor(statusCode: number, message: string) {
    super(message)
    this.statusCode = statusCode
  }
}
const notFound = () => new HttpError(404, "This doesn't exist, or you can't see it.")

/** The database, or a transaction on it. */
export type Db = Pick<Database, 'select' | 'selectDistinct' | 'insert' | 'update' | 'delete' | 'execute'>

export const isAdmin = (role: Role) => role === 'owner' || role === 'admin'
export const canInvite = (role: Role, membersCanInvite: boolean) =>
  isAdmin(role) || (role === 'member' && membersCanInvite)

/** A malformed id gets the same answer as an unknown one. */
export function parseId(id: string) {
  if (!z.uuid().safeParse(id).success) throw notFound()
  return id
}

/** Every team route starts here. Someone outside the team can't tell whether it exists. */
export async function requireMember(db: Db, teamId: string, userId: string) {
  const [row] = await db
    .select({ team, role: teamMember.role })
    .from(teamMember)
    .innerJoin(team, eq(team.id, teamMember.teamId))
    .where(and(eq(teamMember.teamId, parseId(teamId)), eq(teamMember.userId, userId)))
  if (!row) throw notFound()
  return row
}

export async function requireAdmin(db: Db, teamId: string, userId: string) {
  const row = await requireMember(db, teamId, userId)
  if (!isAdmin(row.role)) throw new HttpError(403, 'Only an owner or admin can do this.')
  return row
}

/** Chat is only for the people in the group, and only while they are still in the team. */
export async function requireChannel(db: Db, channelId: string, userId: string) {
  const [row] = await db
    .select({ channel, role: teamMember.role })
    .from(channelMember)
    .innerJoin(channel, eq(channel.id, channelMember.channelId))
    .innerJoin(teamMember, and(eq(teamMember.teamId, channel.teamId), eq(teamMember.userId, channelMember.userId)))
    .where(and(eq(channelMember.channelId, parseId(channelId)), eq(channelMember.userId, userId)))
  if (!row) throw notFound()
  return { ...row, canManage: row.channel.kind !== 'dm' && (isAdmin(row.role) || row.channel.createdBy === userId) }
}

export type Need = 'see' | 'edit' | 'manage'
/** Everyone in the team sees every project, except guests, who see the ones they were added to. */
export async function requireProject(db: Db, projectId: string, userId: string, need: Need = 'see') {
  const [row] = await db
    .select({ project, role: teamMember.role, guest: projectGuest.userId })
    .from(project)
    .innerJoin(teamMember, and(eq(teamMember.teamId, project.teamId), eq(teamMember.userId, userId)))
    .leftJoin(projectGuest, and(eq(projectGuest.projectId, project.id), eq(projectGuest.userId, userId)))
    .where(eq(project.id, parseId(projectId)))
  if (!row || (row.role === 'guest' && !row.guest)) throw notFound()
  const canEdit = row.role !== 'guest'
  const canManage = isAdmin(row.role) || (canEdit && row.project.createdBy === userId)
  if (need === 'edit' && !canEdit) throw new HttpError(403, 'Guests can look and comment, but not change tasks.')
  if (need === 'manage' && !canManage) throw new HttpError(403, 'Only an admin or the person who made this project can do this.')
  return { project: row.project, role: row.role, canEdit, canManage }
}

export async function requireTask(db: Db, taskId: string, userId: string, need: Need = 'see') {
  const [row] = await db.select().from(task).where(eq(task.id, parseId(taskId)))
  if (!row) throw notFound()
  return { task: row, ...(await requireProject(db, row.projectId, userId, need)) }
}

/** Guests don't create anything new. */
export async function requireMaker(db: Db, teamId: string, userId: string) {
  const row = await requireMember(db, teamId, userId)
  if (row.role === 'guest') throw new HttpError(403, "Guests can't do this. Ask an admin to make you a member.")
  return row
}
