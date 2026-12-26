import type { ActivityKind, ChannelKind, ColumnKind, LinkKind, Look, NotificationKind, Priority, Role, RuleInput, Sprint, TaskType } from '@collabtask/shared'
import { sql } from 'drizzle-orm'
import { type AnyPgColumn, bigserial, boolean, check, customType, date, index, integer, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core'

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
  lastSeenAt: time('last_seen_at'),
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
  /** Set when the invite is for one group. */
  channelId: uuid('channel_id').references((): AnyPgColumn => channel.id, { onDelete: 'cascade' }),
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
  index().on(t.channelId),
  check('invite_role', sql`${t.role} in ('member', 'guest')`),
])

/** A row here means the person is waiting. Approving or declining removes it. */
export const joinRequest = pgTable('join_request', {
  teamId: teamId(),
  userId: userId(),
  channelId: uuid('channel_id').references((): AnyPgColumn => channel.id, { onDelete: 'cascade' }),
  role: text('role').$type<Role>().notNull(),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.teamId, t.userId] }), index().on(t.userId), index().on(t.channelId)])

const person = (name: string) => text(name).references(() => user.id, { onDelete: 'set null' })
const id = () => uuid('id').primaryKey().defaultRandom()

// Chat
export const channel = pgTable('channel', {
  id: id(),
  teamId: teamId(),
  kind: text('kind').$type<ChannelKind>().notNull(),
  name: text('name').notNull(),
  topic: text('topic').notNull().default(''),
  isDefault: boolean('is_default').notNull().default(false),
  /** The people in a direct message, sorted, so the same people always share one. */
  directKey: text('direct_key'),
  /** Counts up with every message, so order never depends on a clock. */
  lastSeq: integer('last_seq').notNull().default(0),
  createdBy: person('created_by'),
  createdAt: createdAt(),
}, (t) => [
  unique().on(t.teamId, t.directKey),
  uniqueIndex('channel_name').on(t.teamId, sql`lower(${t.name})`).where(sql`${t.kind} <> 'dm'`),
  check('channel_kind', sql`${t.kind} in ('public', 'private', 'dm')`),
])
const channelId = () => uuid('channel_id').notNull().references(() => channel.id, { onDelete: 'cascade' })

export const channelMember = pgTable('channel_member', {
  channelId: channelId(),
  userId: userId(),
  lastReadSeq: integer('last_read_seq').notNull().default(0),
}, (t) => [primaryKey({ columns: [t.channelId, t.userId] }), index().on(t.userId)])

export const message = pgTable('message', {
  id: uuid('id').primaryKey(),
  channelId: channelId(),
  seq: integer('seq').notNull(),
  parentId: uuid('parent_id').references((): AnyPgColumn => message.id, { onDelete: 'cascade' }),
  authorId: person('author_id'),
  body: text('body').notNull(),
  mentions: text('mentions').array().notNull().default(sql`'{}'`),
  pinned: boolean('pinned').notNull().default(false),
  createdAt: createdAt(),
  editedAt: time('edited_at'),
  deletedAt: time('deleted_at'),
}, (t) => [unique().on(t.channelId, t.seq), index().on(t.parentId), index().on(t.authorId)])

export const reaction = pgTable('reaction', {
  messageId: uuid('message_id').notNull().references(() => message.id, { onDelete: 'cascade' }),
  userId: userId(),
  emoji: text('emoji').notNull(),
}, (t) => [primaryKey({ columns: [t.messageId, t.userId, t.emoji] }), index().on(t.userId)])

const bytes = customType<{ data: Buffer }>({ dataType: () => 'bytea' })
/** Belongs to a message or a task once attached. Until then only the person who sent it can open it. */
export const file = pgTable('file', {
  id: id(),
  uploadedBy: userId(),
  messageId: uuid('message_id').references(() => message.id, { onDelete: 'cascade' }),
  taskId: uuid('task_id').references((): AnyPgColumn => task.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  type: text('type').notNull(),
  size: integer('size').notNull(),
  data: bytes('data').notNull(),
  createdAt: createdAt(),
}, (t) => [index().on(t.messageId), index().on(t.taskId), index().on(t.uploadedBy)])

// Work
export const project = pgTable('project', {
  id: id(),
  teamId: teamId(),
  name: text('name').notNull(),
  key: text('key').notNull(),
  look: text('look').$type<Look>().notNull(),
  lastNumber: integer('last_number').notNull().default(0),
  createdBy: person('created_by'),
  createdAt: createdAt(),
}, (t) => [unique().on(t.teamId, t.key)])
const projectId = () => uuid('project_id').notNull().references(() => project.id, { onDelete: 'cascade' })

/** Only guests need a row here. Everyone else in the team sees every project. */
export const projectGuest = pgTable('project_guest', { projectId: projectId(), userId: userId() },
  (t) => [primaryKey({ columns: [t.projectId, t.userId] }), index().on(t.userId)])

export const boardColumn = pgTable('board_column', {
  id: id(),
  projectId: projectId(),
  name: text('name').notNull(),
  kind: text('kind').$type<ColumnKind>().notNull(),
  wipLimit: integer('wip_limit'),
  position: integer('position').notNull(),
}, (t) => [index().on(t.projectId), check('column_kind', sql`${t.kind} in ('todo', 'doing', 'done')`)])

export const sprint = pgTable('sprint', {
  id: id(),
  projectId: projectId(),
  name: text('name').notNull(),
  goal: text('goal').notNull().default(''),
  state: text('state').$type<Sprint['state']>().notNull().default('planned'),
  startsOn: date('starts_on'),
  endsOn: date('ends_on'),
  /** How many tasks it held when it finished, because unfinished ones then move on. */
  finalTotal: integer('final_total'),
  completedAt: time('completed_at'),
  createdAt: createdAt(),
}, (t) => [index().on(t.projectId), uniqueIndex('one_active_sprint').on(t.projectId).where(sql`${t.state} = 'active'`)])

export const task = pgTable('task', {
  id: id(),
  projectId: projectId(),
  number: integer('number').notNull(),
  title: text('title').notNull(),
  description: text('description').notNull().default(''),
  type: text('type').$type<TaskType>().notNull().default('task'),
  priority: text('priority').$type<Priority>().notNull().default('medium'),
  columnId: uuid('column_id').notNull().references(() => boardColumn.id),
  position: integer('position').notNull(),
  sprintId: uuid('sprint_id').references(() => sprint.id, { onDelete: 'set null' }),
  parentId: uuid('parent_id').references((): AnyPgColumn => task.id, { onDelete: 'set null' }),
  assigneeId: person('assignee_id'),
  reporterId: person('reporter_id'),
  labels: text('labels').array().notNull().default(sql`'{}'`),
  dueOn: date('due_on'),
  estimate: integer('estimate'),
  sourceMessageId: uuid('source_message_id').references(() => message.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
  completedAt: time('completed_at'),
}, (t) => [
  unique().on(t.projectId, t.number),
  index().on(t.columnId, t.position),
  index().on(t.sprintId), index().on(t.parentId), index().on(t.assigneeId), index().on(t.sourceMessageId),
])
const taskId = () => uuid('task_id').notNull().references(() => task.id, { onDelete: 'cascade' })

export const taskLink = pgTable('task_link', {
  fromId: uuid('from_id').notNull().references(() => task.id, { onDelete: 'cascade' }),
  toId: uuid('to_id').notNull().references(() => task.id, { onDelete: 'cascade' }),
  kind: text('kind').$type<LinkKind>().notNull(),
}, (t) => [primaryKey({ columns: [t.fromId, t.toId] }), index().on(t.toId)])

export const comment = pgTable('comment', {
  id: id(),
  taskId: taskId(),
  authorId: person('author_id'),
  body: text('body').notNull(),
  mentions: text('mentions').array().notNull().default(sql`'{}'`),
  createdAt: createdAt(),
  editedAt: time('edited_at'),
}, (t) => [index().on(t.taskId)])

export const timeEntry = pgTable('time_entry', {
  id: id(),
  taskId: taskId(),
  userId: userId(),
  startedAt: time('started_at').notNull(),
  endedAt: time('ended_at'),
  note: text('note').notNull().default(''),
}, (t) => [index().on(t.taskId), index().on(t.userId, t.startedAt), uniqueIndex('one_running_timer').on(t.userId).where(sql`${t.endedAt} is null`)])

/** What changed, who did it, and the values before and after. Rows are only ever added. */
export const activity = pgTable('activity', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  teamId: teamId(),
  projectId: uuid('project_id').references(() => project.id, { onDelete: 'cascade' }),
  taskId: uuid('task_id').references(() => task.id, { onDelete: 'set null' }),
  actorId: person('actor_id'),
  kind: text('kind').$type<ActivityKind>().notNull(),
  taskKey: text('task_key'),
  title: text('title'),
  from: text('from_value'),
  to: text('to_value'),
  at: time('at').notNull().defaultNow(),
}, (t) => [index().on(t.teamId, t.id), index().on(t.projectId, t.id), index().on(t.taskId, t.id), index().on(t.actorId)])

export const notification = pgTable('notification', {
  id: id(),
  userId: userId(),
  teamId: teamId(),
  kind: text('kind').$type<NotificationKind>().notNull(),
  actorId: person('actor_id'),
  text: text('text').notNull(),
  channelId: uuid('channel_id').references(() => channel.id, { onDelete: 'cascade' }),
  messageId: uuid('message_id').references(() => message.id, { onDelete: 'cascade' }),
  taskId: uuid('task_id').references(() => task.id, { onDelete: 'cascade' }),
  /** Stops the same reminder being made twice. */
  onceKey: text('once_key').unique(),
  readAt: time('read_at'),
  createdAt: createdAt(),
}, (t) => [index().on(t.userId, t.teamId, t.createdAt), index().on(t.channelId), index().on(t.messageId), index().on(t.taskId)])

export const rule = pgTable('rule', {
  id: id(),
  teamId: teamId(),
  projectId: projectId(),
  name: text('name').notNull(),
  enabled: boolean('enabled').notNull().default(true),
  trigger: text('trigger').$type<RuleInput['trigger']>().notNull(),
  columnId: uuid('column_id').references(() => boardColumn.id, { onDelete: 'cascade' }),
  action: text('action').$type<RuleInput['action']>().notNull(),
  channelId: uuid('channel_id').references(() => channel.id, { onDelete: 'cascade' }),
  userId: text('user_id').references(() => user.id, { onDelete: 'cascade' }),
  runs: integer('runs').notNull().default(0),
  lastRunAt: time('last_run_at'),
  createdAt: createdAt(),
}, (t) => [index().on(t.teamId), index().on(t.projectId)])
