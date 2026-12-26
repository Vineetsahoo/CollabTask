import type { Role } from '@collabtask/shared'
import { sql } from 'drizzle-orm'
import { boolean, check, index, integer, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core'

const time = (name: string) => timestamp(name, { withTimezone: true })
const createdAt = () => time('created_at').notNull().defaultNow()
const updatedAt = () => time('updated_at').notNull().defaultNow().$onUpdate(() => new Date())

// Accounts: the shape of these four tables is set by Better Auth.
export const user = pgTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})
const userId = () => text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' })

export const session = pgTable('session', {
  id: text('id').primaryKey(),
  token: text('token').notNull().unique(),
  userId: userId(),
  expiresAt: time('expires_at').notNull(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index().on(t.userId)])

export const account = pgTable('account', {
  id: text('id').primaryKey(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  userId: userId(),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: time('access_token_expires_at'),
  refreshTokenExpiresAt: time('refresh_token_expires_at'),
  scope: text('scope'),
  password: text('password'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index().on(t.userId)])

export const verification = pgTable('verification', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: time('expires_at').notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index().on(t.identifier)])

// Teams
export const team = pgTable('team', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  color: text('color').notNull(),
  membersCanInvite: boolean('members_can_invite').notNull().default(false),
  createdAt: createdAt(),
})
const teamId = () => uuid('team_id').notNull().references(() => team.id, { onDelete: 'cascade' })

export const teamMember = pgTable('team_member', {
  teamId: teamId(),
  userId: userId(),
  role: text('role').$type<Role>().notNull(),
  joinedAt: time('joined_at').notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.teamId, t.userId] }),
  index().on(t.userId),
  check('team_member_role', sql`${t.role} in ('owner', 'admin', 'member', 'guest')`),
])

export const invite = pgTable('invite', {
  id: uuid('id').primaryKey().defaultRandom(),
  teamId: teamId(),
  token: text('token').notNull().unique(),
  code: text('code').notNull().unique(),
  role: text('role').$type<Role>().notNull(),
  needsApproval: boolean('needs_approval').notNull(),
  maxUses: integer('max_uses'),
  uses: integer('uses').notNull().default(0),
  createdBy: text('created_by').notNull().references(() => user.id, { onDelete: 'cascade' }),
  createdAt: createdAt(),
  expiresAt: time('expires_at').notNull(),
  cancelledAt: time('cancelled_at'),
}, (t) => [
  index().on(t.teamId),
  index().on(t.createdBy),
  check('invite_role', sql`${t.role} in ('member', 'guest')`),
])

/** A row here means the person is waiting. Approving or declining removes it. */
export const joinRequest = pgTable('join_request', {
  teamId: teamId(),
  userId: userId(),
  role: text('role').$type<Role>().notNull(),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.teamId, t.userId] }), index().on(t.userId)])
