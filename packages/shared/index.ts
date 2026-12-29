import { z } from 'zod'

// Otherwise it tries out eval once, which the site's own security rules refuse and report.
z.config({ jitless: true })
import { PASSWORD_MAX, REPEATS, type Repeat } from './rules.ts'

export * from './rules.ts'

export const TEAM_COLORS = ['#c5f82a', '#ff5a36', '#a9c7ff', '#ffd84a', '#8fe6d0', '#cdb8ff'] as const

export const ROLES = ['owner', 'admin', 'member', 'guest'] as const
export type Role = (typeof ROLES)[number]
export const TASK_TYPES = ['task', 'bug', 'story', 'epic'] as const
export type TaskType = (typeof TASK_TYPES)[number]
export const PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const
export type Priority = (typeof PRIORITIES)[number]
export const LOOKS = ['coral', 'lime', 'white', 'yellow', 'mint', 'lilac', 'pink'] as const
export type Look = (typeof LOOKS)[number]
/** Shapes take any of the colours above. Festive ones come in their own. */
export const SHAPES = ['round', 'star', 'heart', 'rocket', 'bulb', 'book', 'house', 'camera', 'trophy', 'palette', 'note', 'gamepad', 'globe', 'leaf', 'ladybird', 'elephant'] as const
export const FESTIVE = ['lamp', 'lantern', 'colours', 'kite', 'moon', 'snowstar', 'marigold', 'mango'] as const
export const BALLOON_SHAPES = [...SHAPES, ...FESTIVE] as const
export type BalloonShape = (typeof BALLOON_SHAPES)[number]
export const AVATARS = ['1', '2', '3', '4', '5', '6', '7', '8'] as const
/** One of the ready-made pictures, or their own photo by its address. */
export type AvatarId = (typeof AVATARS)[number] | `photo:${string}`
export const PHOTO_SIDE = 512
export const MAX_PHOTO = 300_000
export const BANNERS = ['day', 'sunrise', 'kites', 'mountains', 'golden', 'monsoon', 'night', 'aurora'] as const
export type Banner = (typeof BANNERS)[number]
/** What a sticker says, for people who can't see it and for alerts. */
export const STICKERS = {
  'lift/off': "Let's go", 'lift/done': 'Done', 'lift/thanks': 'Thank you', 'lift/onit': "I'm on it", 'lift/wow': 'Wow', 'lift/party': 'Celebrate',
  'lift/thinking': 'Thinking', 'lift/stuck': "I'm stuck", 'lift/help': 'Need help', 'lift/sorry': 'Sorry', 'lift/high-five': 'High five', 'lift/goodnight': 'Good night',
  'chai/break': 'Chai?', 'chai/samosa': 'Snack time', 'chai/monday': 'Monday', 'chai/jugaad': 'Quick fix', 'chai/rain': 'Running late', 'chai/auto': 'On my way', 'chai/diya': 'Festive wishes', 'chai/cricket': 'Out of the park',
} as const
export type Sticker = keyof typeof STICKERS
export const STICKER_IDS = Object.keys(STICKERS) as [Sticker, ...Sticker[]]
export const COLUMN_KINDS = ['todo', 'doing', 'done'] as const
export type ColumnKind = (typeof COLUMN_KINDS)[number]
export const LINK_KINDS = ['blocks', 'relates'] as const
export type LinkKind = (typeof LINK_KINDS)[number]
export const EMOJI = ['👍', '❤️', '😂', '🎉', '👀', '✅'] as const
export const MAX_FILE = 5_000_000
/** Changes when the terms or the privacy policy change in a way people should know about. */
export const TERMS_VERSION = '2026-12-29'
export const ALERTS = ['all', 'mentions', 'none'] as const
export type Alerts = (typeof ALERTS)[number]
export const FIELD_KINDS = ['text', 'number', 'date', 'choice'] as const
export type FieldKind = (typeof FIELD_KINDS)[number]

// ---- What people may send ----
const uuid = z.uuid()
const ids = (max: number) => z.array(z.string().max(100)).max(max)
const named = (label: string, max: number) =>
  z.string().trim().min(1, `Give the ${label} a name.`).max(max, `Use ${max} characters or fewer.`)
const day = z.iso.date('Pick a real date.')
const moment = z.iso.datetime('Pick a real time.')
const clockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Pick a time.')
export const timeZone = z.string().max(60).refine((tz) => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true } catch { return false } }, 'That time zone is not known.')
const someChange = <T extends z.ZodObject>(shape: T) =>
  shape.partial().refine((v) => Object.keys(v as object).length > 0, 'Nothing to change.')

const teamShape = z.object({ name: named('team', 60), color: z.enum(TEAM_COLORS) })
export const createTeamInput = teamShape
export const updateTeamInput = someChange(teamShape.extend({ membersCanInvite: z.boolean() }))
// Nobody can be made an owner here, and an invite can never grant more than Member.
export const changeRoleInput = z.object({ role: z.enum(['admin', 'member', 'guest']) })
export const createInviteInput = z.object({
  role: z.enum(['member', 'guest']).default('member'),
  expiresInDays: z.union([z.literal(1), z.literal(7), z.literal(30)]).default(7),
  maxUses: z.number().int().min(1).max(1000).nullable().default(null),
  needsApproval: z.boolean().default(false),
  channelId: uuid.nullable().default(null),
})
export type CreateInviteInput = z.infer<typeof createInviteInput>

const channelShape = z.object({ name: named('group', 50), topic: z.string().trim().max(200) })
export const createChannelInput = channelShape.partial({ topic: true }).extend({ private: z.boolean().default(false), userIds: ids(200).default([]) })
export const updateChannelInput = someChange(channelShape)
export const peopleInput = z.object({ userIds: ids(200).min(1, 'Pick someone first.') })
export const directInput = z.object({ userIds: ids(8).min(1, 'Pick someone first.') })
const body = z.string().trim().max(8000, 'That message is too long. Use 8,000 characters or fewer.')
export const sendMessageInput = z.object({
  /** Made on the sender's device, so trying again can never post twice. */
  id: uuid,
  body: body.default(''),
  parentId: uuid.nullable().default(null),
  mentions: ids(50).default([]),
  fileIds: z.array(uuid).max(6, 'Send up to 6 files at a time.').default([]),
  sticker: z.enum(STICKER_IDS).nullable().default(null),
}).refine((m) => m.body || m.fileIds.length || m.sticker, 'Write something first.')
  .refine((m) => !m.sticker || (!m.body && !m.fileIds.length), 'A sticker goes on its own.')
export const editMessageInput = z.object({ body: body.min(1, 'Write something first.') })
export const reactInput = z.object({ emoji: z.enum(EMOJI) })
export const pinInput = z.object({ pinned: z.boolean() })
export const readInput = z.object({ seq: z.number().int().min(0) })

const projectShape = z.object({ name: named('project', 60), look: z.enum(LOOKS), shape: z.enum(BALLOON_SHAPES) })
export const createProjectInput = projectShape.partial({ shape: true }).extend({
  /** One of the ready-made ones, or the id of one the team saved. */
  template: z.string().max(40).default('plain'),
  key: z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9]{1,5}$/, 'Use 2 to 6 letters or numbers, starting with a letter.'),
})
export const updateProjectInput = someChange(projectShape)
export const columnInput = z.object({ name: named('column', 40), kind: z.enum(COLUMN_KINDS), wipLimit: z.number().int().min(1).max(999).nullable().default(null) })
export const orderInput = z.object({ ids: z.array(uuid).min(1).max(30) })
const taskShape = z.object({
  title: named('task', 200),
  description: z.string().trim().max(20_000),
  type: z.enum(TASK_TYPES),
  priority: z.enum(PRIORITIES),
  columnId: uuid,
  sprintId: uuid.nullable(),
  parentId: uuid.nullable(),
  assigneeId: z.string().max(100).nullable(),
  labels: z.array(z.string().trim().min(1).max(30)).max(10, 'Use up to 10 labels.').transform((l) => [...new Set(l)]),
  dueOn: day.nullable(),
  estimate: z.number().int().min(0).max(999).nullable(),
  startsOn: day.nullable(),
  repeat: z.enum(REPEATS).nullable(),
  /** Where it is on the hill: up to 50 is working it out, after that is getting it done. */
  hill: z.number().int().min(0).max(100).nullable(),
  /** Values for the project's own fields. Null clears one. */
  fields: z.record(uuid, z.union([z.string().trim().max(500, 'Use 500 characters or fewer.'), z.number(), z.null()])),
})
export const createTaskInput = taskShape.partial().required({ title: true }).extend({ sourceMessageId: uuid.optional(), promised: z.boolean().default(false) })
export type CreateTaskInput = z.input<typeof createTaskInput>
export const updateTaskInput = someChange(taskShape)
export type UpdateTaskInput = Partial<z.output<typeof taskShape>>
export const moveTaskInput = z.object({ columnId: uuid, beforeId: uuid.nullable().default(null) })
export const bulkInput = z.object({
  ids: z.array(uuid).min(1, 'Pick some tasks first.').max(100, 'Change up to 100 tasks at a time.'),
  changes: someChange(taskShape.pick({ columnId: true, assigneeId: true, priority: true, sprintId: true, dueOn: true })).optional(),
  remove: z.literal(true).optional(),
}).refine((v) => !!v.changes !== !!v.remove, 'Nothing to change.')
export const commentInput = z.object({ body: body.min(1, 'Write something first.'), mentions: ids(50).default([]) })
export const linkInput = z.object({ toId: uuid, kind: z.enum(LINK_KINDS) })
const sprintShape = z.object({ name: named('sprint', 60), goal: z.string().trim().max(300), startsOn: day.nullable(), endsOn: day.nullable() })
export const createSprintInput = sprintShape.partial().required({ name: true })
export const updateSprintInput = someChange(sprintShape)
export const startSprintInput = z.object({ startsOn: day, endsOn: day }).refine((s) => s.endsOn >= s.startsOn, 'The end date is before the start date.')
export const completeSprintInput = z.object({ moveTo: uuid.nullable() })
export const logTimeInput = z.object({
  startedAt: z.iso.datetime(),
  minutes: z.number().int().min(1, 'Enter at least 1 minute.').max(1440, 'Enter up to 24 hours at a time.'),
  note: z.string().trim().max(200).default(''),
})
export const ruleInput = z.object({
  name: named('workflow', 80),
  projectId: uuid,
  trigger: z.enum(['created', 'moved', 'done']),
  columnId: uuid.nullable().default(null),
  action: z.enum(['post', 'assign', 'notify']),
  channelId: uuid.nullable().default(null),
  userId: z.string().max(100).nullable().default(null),
}).superRefine((r, ctx) => {
  if (r.trigger === 'moved' && !r.columnId) ctx.addIssue({ code: 'custom', message: 'Pick the column.' })
  if (r.action === 'post' && !r.channelId) ctx.addIssue({ code: 'custom', message: 'Pick the group to tell.' })
  if (r.action !== 'post' && !r.userId) ctx.addIssue({ code: 'custom', message: 'Pick a person.' })
})
export type RuleInput = z.infer<typeof ruleInput>


// ---- Later features: what people may send ----
export const meInput = someChange(z.object({
  name: z.string().trim().min(1, 'Enter your name.').max(80, 'Use 80 characters or fewer.'),
  organization: z.string().trim().max(80, 'Use 80 characters or fewer.'),
  statusText: z.string().trim().max(60, 'Use 60 characters or fewer.'),
  statusUntil: moment.nullable(),
  /** Hold alerts back while the status is showing. */
  statusQuiet: z.boolean(),
  quietFrom: clockTime.nullable(),
  quietTo: clockTime.nullable(),
  timeZone,
  avatar: z.enum(AVATARS).nullable(),
  banner: z.enum(BANNERS),
  jobTitle: z.string().trim().max(60, 'Use 60 characters or fewer.'),
  about: z.string().trim().max(160, 'Use 160 characters or fewer.'),
}))
/** A fault on someone's page. No words they typed are ever sent. */
export const problemInput = z.object({ message: z.string().max(500), stack: z.string().max(4000).default(''), path: z.string().max(300).default('') })
export const deviceInput = z.object({ endpoint: z.url().max(1000), keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }) })
export const myChannelInput = someChange(z.object({ alerts: z.enum(ALERTS), starred: z.boolean(), section: z.string().trim().max(30, 'Use 30 characters or fewer.') }))
export const sendLaterInput = z.object({ body: body.default(''), mentions: ids(50).default([]), fileIds: z.array(uuid).max(6).default([]), sendAt: moment })
  .refine((m) => m.body || m.fileIds.length, 'Write something first.')
export const changeLaterInput = someChange(z.object({ body: body.min(1, 'Write something first.'), sendAt: moment }))
export const saveInput = z.object({ remindAt: moment.nullable().default(null) })
export const forwardInput = z.object({ id: uuid, channelId: uuid, note: body.default(''), /** Needed when it comes from somewhere private. */ sure: z.boolean().default(false) })
export const pollInput = z.object({
  id: uuid, question: z.string().trim().min(1, 'Write the question.').max(300), multiple: z.boolean().default(false),
  options: z.array(z.string().trim().min(1, 'Fill in every answer, or remove the empty ones.').max(100)).min(2, 'Give at least two answers.').max(10, 'Give up to 10 answers.')
    .refine((o) => new Set(o.map((x) => x.toLowerCase())).size === o.length, 'Two of the answers are the same.'),
})
export const voteInput = z.object({ optionIds: z.array(uuid).max(10) })
export const eventInput = z.object({ title: named('event', 100), place: z.string().trim().max(200).default(''), startsAt: moment, endsAt: moment.nullable().default(null) })
  .refine((e) => !e.endsAt || e.endsAt > e.startsAt, 'It ends before it starts.')
export const ANSWERS = ['yes', 'maybe', 'no'] as const
export type Answer = (typeof ANSWERS)[number]
export const answerInput = z.object({ answer: z.enum(ANSWERS) })
export const checkinInput = z.object({
  question: z.string().trim().min(1, 'Write the question.').max(200),
  days: z.array(z.number().int().min(0).max(6)).min(1, 'Pick at least one day.').max(7).transform((d) => [...new Set(d)].sort()),
  time: clockTime, timeZone,
})
export const decisionInput = z.object({
  projectId: uuid, text: z.string().trim().min(1, 'Write what was decided.').max(500, 'Use 500 characters or fewer.'),
  messageId: uuid.nullable().default(null), /** Needed when it comes from somewhere private. */ sure: z.boolean().default(false),
})
export const fieldInput = z.object({ name: named('field', 40), kind: z.enum(FIELD_KINDS), options: z.array(z.string().trim().min(1).max(40)).max(20).default([]) })
  .refine((f) => f.kind !== 'choice' || f.options.length > 0, 'Give at least one choice.')
export const goalInput = z.object({ name: named('goal', 120), dueOn: day.nullable().default(null), projectIds: z.array(uuid).max(30).default([]) })
export const pageInput = z.object({ title: named('page', 120), channelId: uuid.nullable().default(null), projectId: uuid.nullable().default(null) })
  .refine((p) => !!p.channelId !== !!p.projectId, 'Pick a group or a project for this page.')
export const savePageInput = z.object({ title: named('page', 120), body: z.string().max(20_000, 'This page is full. Start another one.'), /** The version you started from. */ version: z.number().int().min(1) })
export const formInput = z.object({ title: named('form', 100), intro: z.string().trim().max(500).default(''), open: z.boolean().default(true) })
export const formEntryInput = z.object({
  title: z.string().trim().min(1, 'Say what you need.').max(200), details: z.string().trim().max(4000).default(''),
  name: z.string().trim().min(1, 'Tell us your name.').max(80), contact: z.string().trim().max(120).default(''),
  wantedOn: z.union([day, z.literal('').transform(() => null)]).nullable().default(null),
  /** Hidden from people. Only a program filling in every box would write here. */
  website: z.string().max(200).default(''),
})
export const acceptEntryInput = z.object({ assigneeId: z.string().max(100).nullable().default(null), dueOn: day.nullable().default(null) })

// ---- What the server sends back ----
export type InviteStatus = 'active' | 'expired' | 'cancelled' | 'full'
export const recoveryInput = z.object({ password: z.string().min(1, 'Enter your password.').max(PASSWORD_MAX) })
export const recoverInput = z.object({ email: z.email('Enter your email address.').max(254), code: z.string().trim().min(1, 'Enter your recovery code.').max(60), password: z.string().max(PASSWORD_MAX * 4) })

export interface AppConfig {
  /** The terms this server asks people to accept. A page from another version can notice, and say so. */
  termsVersion: string
  /** True when invite links point at this computer, so other devices cannot open them. */
  localOnly: boolean
  /** Who runs this copy, for the privacy policy and terms. Null until they fill it in. */
  operator: string | null
  contact: string | null
  /** Lets this browser receive alerts from this server only. */
  pushKey: string
  /** Where to open the live connection. Null means the same address as the page. */
  liveUrl: string | null
}
export interface Person { userId: string; name: string }
export interface Status { text: string; until: string | null; quiet: boolean }
/** Small thanks for things that help a team. Worked out when someone looks, so there is nothing to keep in step. */
export const BADGES = { 'first-lift': 'First project finished', promise: 'Ten promises kept', host: 'Five people brought in', compass: 'Ten decisions written down', helper: 'Twenty tasks done for others', early: 'Here before version 3' } as const
export type BadgeId = keyof typeof BADGES
export interface Profile { avatar: AvatarId | null; banner: Banner; jobTitle: string; about: string }
export interface Me extends Profile {
  organization: string
  status: Status | null
  quietFrom: string | null
  quietTo: string | null
  timeZone: string
  /** When they last made a recovery code. Null if they have none. */
  recoveryMadeAt: string | null
}
export interface TeamSummary { id: string; name: string; color: string; role: Role }
export interface Member extends Person, Profile {
  role: Role
  joinedAt: string
  online: boolean
  lastSeenAt: string | null
  organization: string
  status: Status | null
  /** Only sent to owners and admins. */
  email?: string
}
export interface JoinRequest extends Person { email: string; role: Role; createdAt: string; channelName: string | null }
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
  /** Set when the invite is for one group. */
  channelName: string | null
  inviterName: string
  needsApproval: boolean
  status: InviteStatus
}
export type AcceptResult = { result: 'joined' | 'already-member' | 'waiting'; teamId: string; channelId: string | null }

export type ChannelKind = 'public' | 'private' | 'dm'
export interface ChannelSummary {
  id: string
  kind: ChannelKind
  name: string
  topic: string
  joined: boolean
  unread: number
  lastAt: string | null
  alerts: Alerts
  starred: boolean
  /** My own heading in the menu for it. */
  section: string
  /** The other people, for direct messages. */
  people: Person[]
  /** Someone is in a call here now. */
  calling: boolean
}
export interface ChannelDetail extends Omit<ChannelSummary, 'joined' | 'unread' | 'lastAt' | 'starred' | 'section' | 'calling'> {
  inCall: Person[]
  teamId: string
  isDefault: boolean
  canManage: boolean
  members: (Person & { lastReadSeq: number })[]
}
/** One person's place in a call. The id is their connection, not the person. */
export interface Seat {
  id: string; userId: string; name: string; muted: boolean; showing: 'camera' | 'screen' | null
  /** When they raised their hand, so the first one up is first in line. */
  hand: number | null
  look: CallLook
  /** They asked for small pictures, to use less data. */
  saver: boolean
}
export interface CallAnswer { you: string; seats: Seat[]; servers: { urls: string | string[]; username?: string; credential?: string }[]; room: CallRoom; board: Stroke[] }
export const CALL_MAX = 6
export const CALL_LOOKS = ['none', 'golden', 'cool', 'bright', 'grey', 'film'] as const
export type CallLook = (typeof CALL_LOOKS)[number]
export const CALL_EMOJI = ['👍', '👏', '❤️', '😂', '🎉', '🤔'] as const
export const PENS = ['ink', 'blue', 'red', 'green', 'rubber'] as const
export type Pen = (typeof PENS)[number]
/** One line on the whiteboard. Points are x, y, x, y on a board of 1600 by 900. */
export interface Stroke { id: string; by: string; pen: Pen; size: number; points: number[] }
export const BOARD = { width: 1600, height: 900 } as const
export interface CallNote { id: string; userId: string; name: string; text: string }
export interface CallGame {
  /** Cross goes first. Nought is whoever answers. */
  cross: Person; nought: Person | null; cells: ('x' | 'o' | null)[]; next: 'x' | 'o'
  over: { winner: Person | null; line: number[] } | null
}
/** What everyone in a call shares. It is forgotten when the last person leaves, except the notes, which go to the group. */
export interface CallRoom {
  startedAt: number
  /** The server's clock when this was sent, so a countdown agrees on every device. */
  now: number
  timer: { endsAt: number; minutes: number; name: string } | null
  notes: CallNote[]
  game: CallGame | null
}
/** Something that happens once and is then over. */
export type CallMoment =
  | { kind: 'emoji'; id: string; name: string; emoji: (typeof CALL_EMOJI)[number] }
  | { kind: 'dice'; name: string; value: number }
  | { kind: 'pick'; name: string; picked: string; id: string }
  | { kind: 'picture'; name: string }
  | { kind: 'board'; name: string }
export const callAction = z.discriminatedUnion('do', [
  z.object({ do: z.literal('emoji'), emoji: z.enum(CALL_EMOJI) }),
  z.object({ do: z.literal('hand'), up: z.boolean() }),
  z.object({ do: z.literal('dice') }),
  z.object({ do: z.literal('pick') }),
  z.object({ do: z.literal('picture') }),
  z.object({ do: z.literal('timer'), minutes: z.number().int().min(1).max(120).nullable() }),
  z.object({ do: z.literal('note'), text: z.string().trim().min(1, 'Write something first.').max(300, 'Use 300 characters or fewer.') }),
  z.object({ do: z.literal('unnote'), id: uuid }),
  z.object({ do: z.literal('send-notes') }),
  z.object({ do: z.literal('game') }),
  z.object({ do: z.literal('move'), cell: z.number().int().min(0).max(8) }),
  z.object({ do: z.literal('end-game') }),
  z.object({ do: z.literal('open-board') }),
  z.object({ do: z.literal('draw'), id: uuid, pen: z.enum(PENS), size: z.number().int().min(2).max(80), points: z.array(z.number().int().min(-200).max(1800)).min(2).max(400) }),
  z.object({ do: z.literal('undo') }),
  z.object({ do: z.literal('clear') }),
])
export type CallAction = z.infer<typeof callAction>
export interface FileInfo { id: string; name: string; type: string; size: number }
export interface TaskCard { id: string; key: string; title: string; column: string; done: boolean; assignee: string | null }
export type MessageKind = 'text' | 'poll' | 'event' | 'checkin' | 'app'
export interface Poll { multiple: boolean; closed: boolean; voters: number; options: { id: string; label: string; votes: Person[] }[] }
export interface EventInfo { title: string; place: string; startsAt: string; endsAt: string | null; answers: (Person & { answer: Answer })[] }
export interface Decision {
  id: string
  projectId: string
  projectName: string
  text: string
  by: Person | null
  at: string
  /** Null when it came from a conversation you can't open. */
  source: { channelId: string; channelName: string; messageId: string } | null
  canRemove: boolean
}
export interface Message {
  kind: MessageKind
  id: string
  channelId: string
  seq: number
  parentId: string | null
  /** Null when CollabTask posted it, or the person deleted their account. */
  author: Person | null
  body: string
  mentions: Person[]
  createdAt: string
  edited: boolean
  deleted: boolean
  pinned: boolean
  replies: number
  reactions: { emoji: string; userIds: string[] }[]
  files: FileInfo[]
  tasks: TaskCard[]
  poll: Poll | null
  event: EventInfo | null
  decision: Pick<Decision, 'id' | 'text' | 'projectId' | 'projectName'> | null
  forwarded: Forwarded | null
  saved: boolean
  sticker: Sticker | null
}
export interface Forwarded { author: string; from: string; at: string; body: string }
export interface MessagePage { messages: Message[]; more: boolean }

export interface ProjectSummary {
  id: string
  name: string
  key: string
  look: Look
  shape: BalloonShape
  done: number
  total: number
  /** Open tasks whose day has passed, where the person looking is. */
  late: number
  /** The open task to do next: the soonest due, then the highest on the board. */
  next: string | null
}
export interface ProjectField { id: string; name: string; kind: FieldKind; options: string[] }
export interface Column { id: string; name: string; kind: ColumnKind; wipLimit: number | null }
export interface Sprint {
  id: string
  name: string
  goal: string
  state: 'planned' | 'active' | 'done'
  startsOn: string | null
  endsOn: string | null
  completedAt: string | null
}
export interface ProjectDetail extends Omit<ProjectSummary, 'done' | 'total' | 'late' | 'next'> {
  teamId: string
  columns: Column[]
  sprints: Sprint[]
  guestIds: string[]
  fields: ProjectField[]
  canEdit: boolean
  canManage: boolean
}
export interface TaskSummary {
  id: string
  key: string
  projectId: string
  projectName: string
  title: string
  type: TaskType
  priority: Priority
  columnId: string
  column: string
  kind: ColumnKind
  sprintId: string | null
  parentId: string | null
  assignee: Person | null
  labels: string[]
  dueOn: string | null
  estimate: number | null
  startsOn: string | null
  repeat: Repeat | null
  hill: number | null
  promised: boolean
  fields: Record<string, string | number>
  /** Tasks that have to finish first and haven't yet. */
  waitsFor: string[]
  createdAt: string
  completedAt: string | null
  comments: number
  subtasks: number
  subtasksDone: number
  blocked: boolean
}
export interface TaskRef { id: string; key: string; title: string; done: boolean }
export interface Comment { id: string; author: Person | null; body: string; mentions: Person[]; createdAt: string; edited: boolean }
export interface TaskDetail extends TaskSummary {
  description: string
  reporter: Person | null
  parent: TaskRef | null
  children: TaskRef[]
  links: (TaskRef & { how: 'blocks' | 'blocked by' | 'relates to' })[]
  source: { channelId: string; channelName: string; messageId: string } | null
  comment: Comment[]
  files: FileInfo[]
  minutes: number
  canEdit: boolean
}
export type ActivityKind =
  | 'joined' | 'left' | 'project' | 'created' | 'deleted' | 'moved' | 'title' | 'description' | 'type' | 'priority' | 'assignee' | 'labels'
  | 'due' | 'estimate' | 'sprint' | 'parent' | 'comment' | 'link' | 'unlink' | 'file' | 'sprint-started' | 'sprint-completed' | 'time' | 'rule'
  | 'start' | 'repeat' | 'hill' | 'field' | 'decision' | 'page' | 'goal'
export interface Activity {
  id: number
  at: string
  actor: Person | null
  kind: ActivityKind
  projectId: string | null
  taskId: string | null
  taskKey: string | null
  title: string | null
  from: string | null
  to: string | null
}
export interface TimeEntry {
  id: string
  taskId: string
  taskKey: string
  taskTitle: string
  projectId: string
  projectName: string
  person: Person
  startedAt: string
  /** Null while the timer is running. */
  endedAt: string | null
  minutes: number
  note: string
}
export type NotificationKind = 'mention' | 'reply' | 'comment' | 'assigned' | 'request' | 'due' | 'workflow'
  | 'slipped' | 'reminder' | 'checkin' | 'event' | 'form' | 'unsent'
export interface Notification {
  id: string
  kind: NotificationKind
  at: string
  read: boolean
  from: string | null
  text: string
  channelId: string | null
  messageId: string | null
  taskId: string | null
  projectId: string | null
}
export interface Later { id: string; channelId: string; body: string; mentions: Person[]; files: FileInfo[]; sendAt: string; /** Why it didn't go, if it didn't. */ problem: string | null }
export interface Saved { message: Message; channelName: string; remindAt: string | null; savedAt: string }
export interface Away {
  since: string
  /** They were gone for a while and haven't been through this yet. */
  returned: boolean
  decisions: Decision[]
  done: (TaskRef & { projectName: string; by: string | null; at: string })[]
  /** Promises made to the team whose day has passed. */
  slipped: TaskSummary[]
  mine: TaskSummary[]
  notices: Notification[]
  busy: { channelId: string; name: string; messages: number }[]
}
export interface Checkin { id: string; channelId: string; channelName: string; question: string; days: number[]; time: string; timeZone: string; paused: boolean; nextAt: string; canManage: boolean }
export interface Round { messageId: string; at: string; answers: { by: Person | null; body: string; at: string }[]; waiting: Person[] }
export interface CalendarEvent extends EventInfo { messageId: string; channelId: string; channelName: string; mine: Answer | null }
export interface Calendar { tasks: TaskSummary[]; events: CalendarEvent[] }
export interface Load extends Person { late: number; thisWeek: number; later: number; undated: number; points: number }
export interface Goal { id: string; name: string; dueOn: string | null; owner: Person | null; done: number; total: number; projects: { id: string; name: string; done: number; total: number }[]; canManage: boolean }
export interface PageInfo { id: string; title: string; place: { kind: 'group' | 'project'; id: string; name: string }; editedAt: string; editedBy: string | null }
export interface PageDetail extends PageInfo { body: string; version: number; canEdit: boolean; canRemove: boolean; tasks: TaskCard[] }
export interface PageVersion { version: number; at: string; by: string | null; body: string; title: string }
export interface SavedPage { version: number; /** Someone else saved meanwhile, and both edits were put together. */ joined: boolean; /** Both changed the same lines, so both are kept. */ doubled: boolean }
export interface FormDetail { title: string; intro: string; open: boolean; url: string; entries: FormEntry[] }
export interface FormEntry { id: string; title: string; details: string; name: string; contact: string; wantedOn: string | null; at: string }
export interface PublicForm { title: string; intro: string }
export interface SavedTemplate { id: string; name: string; by: string | null; tasks: number }
export interface Rule extends RuleInput { id: string; enabled: boolean; runs: number; lastRunAt: string | null }
export interface SearchResults {
  messages: { id: string; channelId: string; channelName: string; author: string | null; body: string; at: string }[]
  tasks: (TaskRef & { projectName: string })[]
  people: Person[]
  channels: { id: string; name: string; joined: boolean }[]
}
export interface Report {
  created: number
  completed: number
  open: number
  overdue: number
  minutes: number
  /** One row for every day in the range, including the empty ones. */
  days: { day: string; completed: number; created: number; minutes: number }[]
  people: (Person & { completed: number; minutes: number })[]
  projects: { id: string; name: string; completed: number; open: number; minutes: number }[]
  priorities: { priority: Priority; open: number }[]
}
export interface Burndown { sprint: Sprint; total: number; days: { day: string; left: number | null; ideal: number }[] }

// ---- Small shared rules ----
/** What an alert says at the top. The same words in the list and on a phone. */
export const noticeTitle = (kind: NotificationKind, from: string) => ({
  mention: `${from} mentioned you`, reply: `${from} replied to you`, comment: `${from} commented on your task`, assigned: `${from} gave you a task`,
  request: `${from} wants to join`, due: 'Due soon', workflow: 'Workflow', slipped: 'Your promise is late', reminder: 'You asked to be reminded',
  checkin: 'Time to check in', event: 'Starts soon', form: `${from} sent a request`, unsent: "Your message didn't send",
})[kind]
export const noticeLink = (team: string, n: Pick<Notification, 'kind' | 'taskId' | 'channelId' | 'messageId' | 'projectId'>) =>
  `/t/${team}${n.kind === 'request' ? '/people' : n.kind === 'form' ? `/p/${n.projectId}/requests` : n.taskId ? `/my-tasks?task=${n.taskId}`
    : n.channelId ? `/chat/${n.channelId}${n.messageId ? `?thread=${n.messageId}` : ''}` : ''}`
/** A task's short name, like FAIR-12, wherever it is written. */
export const TASK_KEY = /\b[A-Z][A-Z0-9]{1,5}-\d{1,6}\b/g

/** `ab3k-9xyz` and `AB3K9XYZ` are the same code. */
export const normaliseCode = (input: string) => input.toUpperCase().replace(/[^A-Z0-9]/g, '')
export const formatCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`

/** Only allow a path on this site, so a sign-in link cannot send someone elsewhere. */
export const safeNextPath = (next: string | null | undefined) =>
  next && /^\/(?![/\\])[^\\\s]*$/.test(next) ? next : '/app'

/** `95` minutes reads as `1h 35m`. */
export const duration = (minutes: number) => {
  const h = Math.floor(minutes / 60), m = Math.round(minutes % 60)
  return [h && `${h}h`, (m || !h) && `${m}m`].filter(Boolean).join(' ')
}
