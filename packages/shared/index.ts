import { z } from 'zod'

export const TEAM_COLORS = ['#c5f82a', '#ff5a36', '#a9c7ff', '#ffd84a', '#8fe6d0', '#cdb8ff'] as const

export const ROLES = ['owner', 'admin', 'member', 'guest'] as const
export type Role = (typeof ROLES)[number]
export const TASK_TYPES = ['task', 'bug', 'story', 'epic'] as const
export type TaskType = (typeof TASK_TYPES)[number]
export const PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const
export type Priority = (typeof PRIORITIES)[number]
export const LOOKS = ['coral', 'lime', 'white'] as const
export type Look = (typeof LOOKS)[number]
export const COLUMN_KINDS = ['todo', 'doing', 'done'] as const
export type ColumnKind = (typeof COLUMN_KINDS)[number]
export const LINK_KINDS = ['blocks', 'relates'] as const
export type LinkKind = (typeof LINK_KINDS)[number]
export const EMOJI = ['👍', '❤️', '😂', '🎉', '👀', '✅'] as const
export const MAX_FILE = 5_000_000

// ---- What people may send ----
const uuid = z.uuid()
const ids = (max: number) => z.array(z.string().max(100)).max(max)
const named = (label: string, max: number) =>
  z.string().trim().min(1, `Give the ${label} a name.`).max(max, `Use ${max} characters or fewer.`)
const day = z.iso.date('Pick a real date.')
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
}).refine((m) => m.body || m.fileIds.length, 'Write something first.')
export const editMessageInput = z.object({ body: body.min(1, 'Write something first.') })
export const reactInput = z.object({ emoji: z.enum(EMOJI) })
export const pinInput = z.object({ pinned: z.boolean() })
export const readInput = z.object({ seq: z.number().int().min(0) })

const projectShape = z.object({ name: named('project', 60), look: z.enum(LOOKS) })
export const createProjectInput = projectShape.extend({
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
})
export const createTaskInput = taskShape.partial().required({ title: true }).extend({ sourceMessageId: uuid.optional() })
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

// ---- What the server sends back ----
export type InviteStatus = 'active' | 'expired' | 'cancelled' | 'full'
export interface AppConfig {
  google: boolean
  email: boolean
  /** True when invite links point at this computer, so other devices cannot open them. */
  localOnly: boolean
}
export interface Person { userId: string; name: string }
export interface TeamSummary { id: string; name: string; color: string; role: Role }
export interface Member extends Person {
  role: Role
  joinedAt: string
  online: boolean
  lastSeenAt: string | null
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
  /** The other people, for direct messages. */
  people: Person[]
}
export interface ChannelDetail extends Omit<ChannelSummary, 'joined' | 'unread' | 'lastAt'> {
  teamId: string
  isDefault: boolean
  canManage: boolean
  members: (Person & { lastReadSeq: number })[]
}
export interface FileInfo { id: string; name: string; type: string; size: number }
export interface TaskCard { id: string; key: string; title: string; column: string; done: boolean; assignee: string | null }
export interface Message {
  id: string
  channelId: string
  seq: number
  parentId: string | null
  /** Null when CollabTask posted it for a workflow. */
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
}
export interface MessagePage { messages: Message[]; more: boolean }

export interface ProjectSummary {
  id: string
  name: string
  key: string
  look: Look
  done: number
  total: number
  /** The open task to do next: the soonest due, then the highest on the board. */
  next: string | null
}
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
export interface ProjectDetail extends Omit<ProjectSummary, 'done' | 'total' | 'next'> {
  teamId: string
  columns: Column[]
  sprints: Sprint[]
  guestIds: string[]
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
}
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
