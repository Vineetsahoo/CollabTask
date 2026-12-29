import type { ActivityKind, Alerts, Answer, AvatarId, BalloonShape, Banner, ChannelKind, ColumnKind, FieldKind, Forwarded, LinkKind, Look, MessageKind, NotificationKind, Priority, Repeat, Role, RuleInput, Sprint, Sticker, TaskType, TemplateData } from '@collabtask/shared'
import { sql } from 'drizzle-orm'
import { type AnyPgColumn, bigserial, boolean, check, customType, date, index, integer, jsonb, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core'

const time = (name: string) => timestamp(name, { withTimezone: true })
const createdAt = () => time('created_at').notNull().defaultNow()
const updatedAt = () => time('updated_at').notNull().defaultNow().$onUpdate(() => new Date())

const bytes = customType<{ data: Buffer }>({ dataType: () => 'bytea' })

// Accounts: the shape of these four tables is set by Better Auth.
export const user = pgTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  lastSeenAt: time('last_seen_at'),
  organization: text('organization'),
  termsVersion: text('terms_version'),
  termsAcceptedAt: time('terms_accepted_at'),
  statusText: text('status_text').notNull().default(''),
  statusUntil: time('status_until'),
  statusQuiet: boolean('status_quiet').notNull().default(false),
  quietFrom: text('quiet_from'),
  quietTo: text('quiet_to'),
  timeZone: text('time_zone').notNull().default('UTC'),
  /** When they left, the last time they were gone for a while. */
  awayFrom: time('away_from'),
  /** One of the ready-made pictures. Without one, their initials show. */
  avatar: text('avatar').$type<AvatarId>(),
  banner: text('banner').$type<Banner>().notNull().default('day'),
  jobTitle: text('job_title').notNull().default(''),
  about: text('about').notNull().default(''),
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

/** The hash of a code that lets someone back in without their password. One each, used once. */
export const recovery = pgTable('recovery', {
  userId: userId().primaryKey(),
  hash: text('hash').notNull(),
  createdAt: createdAt(),
})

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
  caughtUpAt: time('caught_up_at'),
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
  alerts: text('alerts').$type<Alerts>().notNull().default('mentions'),
  starred: boolean('starred').notNull().default(false),
  section: text('section').notNull().default(''),
}, (t) => [primaryKey({ columns: [t.channelId, t.userId] }), index().on(t.userId)])

export const message = pgTable('message', {
  id: uuid('id').primaryKey(),
  channelId: channelId(),
  seq: integer('seq').notNull(),
  parentId: uuid('parent_id').references((): AnyPgColumn => message.id, { onDelete: 'cascade' }),
  authorId: person('author_id'),
  kind: text('kind').$type<MessageKind>().notNull().default('text'),
  checkinId: uuid('checkin_id').references((): AnyPgColumn => checkin.id, { onDelete: 'set null' }),
  forwarded: jsonb('forwarded').$type<Forwarded>(),
  body: text('body').notNull(),
  sticker: text('sticker').$type<Sticker>(),
  mentions: text('mentions').array().notNull().default(sql`'{}'`),
  pinned: boolean('pinned').notNull().default(false),
  createdAt: createdAt(),
  editedAt: time('edited_at'),
  deletedAt: time('deleted_at'),
}, (t) => [unique().on(t.channelId, t.seq), index().on(t.parentId), index().on(t.authorId), index().on(t.checkinId, t.seq)])

export const reaction = pgTable('reaction', {
  messageId: uuid('message_id').notNull().references(() => message.id, { onDelete: 'cascade' }),
  userId: userId(),
  emoji: text('emoji').notNull(),
}, (t) => [primaryKey({ columns: [t.messageId, t.userId, t.emoji] }), index().on(t.userId)])

/** Belongs to a message or a task once attached. Until then only the person who sent it can open it. */
export const file = pgTable('file', {
  id: id(),
  uploadedBy: userId(),
  messageId: uuid('message_id').references(() => message.id, { onDelete: 'cascade' }),
  taskId: uuid('task_id').references((): AnyPgColumn => task.id, { onDelete: 'cascade' }),
  /** Waiting for a message that goes out later. */
  laterId: uuid('later_id').references((): AnyPgColumn => later.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  type: text('type').notNull(),
  size: integer('size').notNull(),
  data: bytes('data').notNull(),
  createdAt: createdAt(),
}, (t) => [index().on(t.messageId), index().on(t.taskId), index().on(t.uploadedBy), index().on(t.laterId)])

// Work
export const project = pgTable('project', {
  id: id(),
  teamId: teamId(),
  name: text('name').notNull(),
  key: text('key').notNull(),
  look: text('look').$type<Look>().notNull(),
  shape: text('shape').$type<BalloonShape>().notNull().default('round'),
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
  startsOn: date('starts_on'),
  repeat: text('repeat').$type<Repeat>(),
  /** The day of the month it was set for, so a short month doesn't move it for good. */
  repeatDay: integer('repeat_day'),
  hill: integer('hill'),
  promised: boolean('promised').notNull().default(false),
  fields: jsonb('fields').$type<Record<string, string | number>>().notNull().default({}),
  sourceMessageId: uuid('source_message_id').references(() => message.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
  completedAt: time('completed_at'),
}, (t) => [
  unique().on(t.projectId, t.number),
  index().on(t.columnId, t.position),
  index().on(t.sprintId), index().on(t.parentId), index().on(t.assigneeId), index().on(t.sourceMessageId), index().on(t.dueOn),
  check('task_hill', sql`${t.hill} between 0 and 100`),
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
  projectId: uuid('project_id').references(() => project.id, { onDelete: 'cascade' }),
  /** Stops the same reminder being made twice. */
  onceKey: text('once_key').unique(),
  readAt: time('read_at'),
  createdAt: createdAt(),
}, (t) => [index().on(t.userId, t.teamId, t.createdAt), index().on(t.channelId), index().on(t.messageId), index().on(t.taskId), index().on(t.projectId)])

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

// Alerts on phones and computers
/** Things the server makes for itself once, such as its key for sending alerts. */
export const setting = pgTable('setting', { key: text('key').primaryKey(), value: jsonb('value').notNull() })
export const device = pgTable('device', {
  endpoint: text('endpoint').primaryKey(),
  userId: userId(),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  createdAt: createdAt(),
}, (t) => [index().on(t.userId)])

// More for chat
const messageKey = () => uuid('message_id').primaryKey().references(() => message.id, { onDelete: 'cascade' })
/** A message waiting for its time. It keeps its id when it is sent, so it can only ever go out once. */
export const later = pgTable('later', {
  id: id(),
  channelId: channelId(),
  userId: userId(),
  body: text('body').notNull(),
  mentions: text('mentions').array().notNull().default(sql`'{}'`),
  sendAt: time('send_at').notNull(),
  problem: text('problem'),
}, (t) => [index().on(t.userId), index().on(t.channelId), index().on(t.sendAt)])

export const saved = pgTable('saved', {
  userId: userId(),
  messageId: uuid('message_id').notNull().references(() => message.id, { onDelete: 'cascade' }),
  remindAt: time('remind_at'),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.userId, t.messageId] }), index().on(t.messageId), index().on(t.remindAt)])

export const poll = pgTable('poll', { messageId: messageKey(), multiple: boolean('multiple').notNull(), closed: boolean('closed').notNull().default(false) })
export const pollOption = pgTable('poll_option', {
  id: id(),
  messageId: uuid('message_id').notNull().references(() => poll.messageId, { onDelete: 'cascade' }),
  label: text('label').notNull(),
  position: integer('position').notNull(),
}, (t) => [index().on(t.messageId)])
export const pollVote = pgTable('poll_vote', { optionId: uuid('option_id').notNull().references(() => pollOption.id, { onDelete: 'cascade' }), userId: userId() },
  (t) => [primaryKey({ columns: [t.optionId, t.userId] }), index().on(t.userId)])

export const event = pgTable('event', {
  messageId: messageKey(),
  title: text('title').notNull(),
  place: text('place').notNull(),
  startsAt: time('starts_at').notNull(),
  endsAt: time('ends_at'),
}, (t) => [index().on(t.startsAt)])
export const eventAnswer = pgTable('event_answer', {
  messageId: uuid('message_id').notNull().references(() => event.messageId, { onDelete: 'cascade' }),
  userId: userId(),
  answer: text('answer').$type<Answer>().notNull(),
}, (t) => [primaryKey({ columns: [t.messageId, t.userId] }), index().on(t.userId)])

/** A question asked in a group on a schedule. Each time it is asked is a message, and the answers are its replies. */
export const checkin = pgTable('checkin', {
  id: id(),
  channelId: channelId(),
  question: text('question').notNull(),
  days: integer('days').array().notNull(),
  time: text('time').notNull(),
  timeZone: text('time_zone').notNull(),
  paused: boolean('paused').notNull().default(false),
  nextAt: time('next_at').notNull(),
  createdBy: person('created_by'),
  createdAt: createdAt(),
}, (t) => [index().on(t.channelId), index().on(t.nextAt)])

// More for work
/** Keeps its own words, chosen by whoever marked it, so it can outlive the message. */
export const decision = pgTable('decision', {
  id: id(),
  projectId: projectId(),
  messageId: uuid('message_id').unique().references(() => message.id, { onDelete: 'set null' }),
  text: text('text').notNull(),
  decidedBy: person('decided_by'),
  createdAt: createdAt(),
}, (t) => [index().on(t.projectId, t.createdAt)])

export const projectField = pgTable('project_field', {
  id: id(),
  projectId: projectId(),
  name: text('name').notNull(),
  kind: text('kind').$type<FieldKind>().notNull(),
  options: text('options').array().notNull().default(sql`'{}'`),
  createdAt: createdAt(),
}, (t) => [index().on(t.projectId)])

export const projectTemplate = pgTable('project_template', {
  id: id(),
  teamId: teamId(),
  name: text('name').notNull(),
  data: jsonb('data').$type<TemplateData>().notNull(),
  createdBy: person('created_by'),
  createdAt: createdAt(),
}, (t) => [index().on(t.teamId)])

export const goal = pgTable('goal', {
  id: id(),
  teamId: teamId(),
  name: text('name').notNull(),
  dueOn: date('due_on'),
  ownerId: person('owner_id'),
  createdAt: createdAt(),
}, (t) => [index().on(t.teamId)])
export const goalProject = pgTable('goal_project', { goalId: uuid('goal_id').notNull().references(() => goal.id, { onDelete: 'cascade' }), projectId: projectId() },
  (t) => [primaryKey({ columns: [t.goalId, t.projectId] }), index().on(t.projectId)])

/** Belongs to one group or one project, and follows its rules about who can see it. */
export const page = pgTable('page', {
  id: id(),
  teamId: teamId(),
  channelId: uuid('channel_id').references(() => channel.id, { onDelete: 'cascade' }),
  projectId: uuid('project_id').references(() => project.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  body: text('body').notNull().default(''),
  version: integer('version').notNull().default(1),
  editedBy: person('edited_by'),
  editedAt: time('edited_at').notNull().defaultNow(),
  createdBy: person('created_by'),
}, (t) => [index().on(t.teamId), index().on(t.channelId), index().on(t.projectId), check('page_place', sql`(${t.channelId} is null) <> (${t.projectId} is null)`)])
export const pageVersion = pgTable('page_version', {
  pageId: uuid('page_id').notNull().references(() => page.id, { onDelete: 'cascade' }),
  version: integer('version').notNull(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  editedBy: person('edited_by'),
  at: time('at').notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.pageId, t.version] })])

/** One open form for a project. Whoever has the link can send something in, and learns nothing back. */
export const form = pgTable('form', {
  projectId: uuid('project_id').primaryKey().references(() => project.id, { onDelete: 'cascade' }),
  token: text('token').notNull().unique(),
  title: text('title').notNull(),
  intro: text('intro').notNull(),
  open: boolean('open').notNull().default(true),
})
/** Something sent in and not looked at yet. Accepting makes a task, declining deletes it. */
export const formEntry = pgTable('form_entry', {
  id: id(),
  projectId: uuid('project_id').notNull().references(() => form.projectId, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  details: text('details').notNull(),
  name: text('name').notNull(),
  contact: text('contact').notNull(),
  wantedOn: date('wanted_on'),
  createdAt: createdAt(),
}, (t) => [index().on(t.projectId, t.createdAt)])

/** A profile picture people took or chose themselves. One each. */
export const photo = pgTable('photo', {
  userId: text('user_id').primaryKey().references(() => user.id, { onDelete: 'cascade' }),
  id: uuid('id').notNull().unique().defaultRandom(),
  data: bytes('data').notNull(),
  createdAt: time('created_at').notNull().defaultNow(),
})
