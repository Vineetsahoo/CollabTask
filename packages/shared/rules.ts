/** Small rules that the server and the page must agree on. No dates or names are looked up here. */

// ---- Days, kept as YYYY-MM-DD ----
/** Counted in whole days, so clock changes can't shift it. */
export const shiftDay = (day: string, n: number) => new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10)
/** 0 is Sunday. */
export const weekdayIndex = (day: string) => new Date(day).getUTCDay()

export const REPEATS = ['daily', 'weekdays', 'weekly', 'monthly'] as const
export type Repeat = (typeof REPEATS)[number]
/**
 * The next day a repeating task falls on, always after today. `anchor` is the day of the month it was
 * first set for, so one due on the 31st goes back to the 31st after a short month.
 */
export function nextRepeat(from: string, repeat: Repeat, anchor: number, today: string) {
  let day = from
  do {
    if (repeat === 'monthly') {
      const [y, m] = day.split('-').map(Number) as [number, number]
      const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate()
      day = new Date(Date.UTC(y, m, Math.min(anchor, last))).toISOString().slice(0, 10)
    } else day = shiftDay(day, repeat === 'weekly' ? 7 : 1)
  } while (day <= today || (repeat === 'weekdays' && [0, 6].includes(weekdayIndex(day))))
  return day
}

// ---- Passwords ----
export const PASSWORD_MIN = 15
export const PASSWORD_MAX = 128
const COMMON = /password|passw0rd|qwerty(uiop)?|asdfgh(jkl)?|zxcvbn(m)?|letmein|welcome|iloveyou|collabtask|admin|abc|0?123(4(5(6(7(8(90?)?)?)?)?)?)?/g
const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
/**
 * Length matters most, so there are no rules about capitals or symbols. Spaces and any language are fine.
 * What is refused is what people guess first.
 */
export function passwordChecks(password: string, about: { name?: string; email?: string } = {}) {
  const text = plain(password)
  const email = about.email ?? ''
  // The whole address first, before its parts are taken out of it.
  const own = [email, about.name ?? '', email.split('@')[0]!].map(plain).filter((w) => w.length > 3)
  const left = [...own.slice(0, 1), COMMON, ...own.slice(1)].reduce<string>((t, word) => t.replaceAll(word, ''), text)
  const length = [...password].length
  return [
    { ok: length >= PASSWORD_MIN && length <= PASSWORD_MAX, rule: `${PASSWORD_MIN} to ${PASSWORD_MAX} characters`, problem: length > PASSWORD_MAX ? `Use ${PASSWORD_MAX} characters or fewer.` : `Use at least ${PASSWORD_MIN} characters. Spaces count.` },
    { ok: length > 0 && new Set(password).size > 5 && !/^(.{1,8}?)\1+.{0,3}$/u.test(password), rule: 'Not the same bit over and over', problem: 'That repeats itself too much. Mix in some different words.' },
    { ok: length > 0 && left.length > 5, rule: 'Not a common password, your name or your email', problem: "That's one of the first things people would guess. Add some unrelated words." },
  ]
}

// ---- Promises ----
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const MONTH = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*'
const WEEKDAY = '(sun|mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|satu?r?)(?:day)?'
const LEAD = '(?:\\b(by|on|before|for|this|due|until)\\s+)*(?:the\\s+)?'
const DATES: [RegExp, (m: RegExpExecArray, today: string) => string | null][] = [
  [new RegExp(`${LEAD}\\b(today|tonight|this (?:morning|afternoon|evening)|end of (?:the )?day|eod)\\b`, 'i'), (_, today) => today],
  [new RegExp(`${LEAD}\\b(tomorrow|tmrw)\\b(?: (?:morning|afternoon|evening|night))?`, 'i'), (_, today) => shiftDay(today, 1)],
  [new RegExp(`${LEAD}\\bend of (?:the |this )?week\\b|${LEAD}\\bthis week\\b`, 'i'), (_, today) => shiftDay(today, (5 - weekdayIndex(today) + 7) % 7)],
  [new RegExp(`${LEAD}\\bnext week\\b`, 'i'), (_, today) => shiftDay(today, 7)],
  [/\b(?:with)?in (a|one|two|three|four|five|six|\d{1,2}) (day|week)s?\b/i, (m, today) => {
    const n = Number(m[1]) || { a: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 }[m[1]!.toLowerCase()]!
    return shiftDay(today, n * (m[2]!.toLowerCase() === 'week' ? 7 : 1))
  }],
  [new RegExp(`${LEAD}\\b(next )?${WEEKDAY}\\b`, 'i'), (m, today) => {
    const want = DAYS.findIndex((d) => d.startsWith(m[3]!.toLowerCase().slice(0, 3)))
    const soon = (want - weekdayIndex(today) + 7) % 7
    // "Next Friday" is the one in the week after this one, with weeks starting on Monday.
    const toMonday = (8 - weekdayIndex(today)) % 7 || 7
    return shiftDay(today, m[2] ? toMonday + ((want + 6) % 7) : soon)
  }],
  [new RegExp(`${LEAD}\\b(\\d{1,2})(?:st|nd|rd|th)?(?: of)? ${MONTH}\\b`, 'i'), (m, today) => onDate(Number(m[2]), m[3]!, today)],
  [new RegExp(`${LEAD}\\b${MONTH} (\\d{1,2})(?:st|nd|rd|th)?\\b`, 'i'), (m, today) => onDate(Number(m[3]), m[2]!, today)],
]
function onDate(d: number, month: string, today: string) {
  const m = MONTHS.indexOf(month.toLowerCase().slice(0, 3))
  const at = (year: number) => { const date = new Date(Date.UTC(year, m, d)); return date.getUTCMonth() === m && d > 0 ? date.toISOString().slice(0, 10) : null }
  const year = Number(today.slice(0, 4)), day = at(year)
  return day && day < today ? at(year + 1) : day
}
/** Finds a day mentioned in plain words, and where it was said. */
function findDay(text: string, today: string) {
  for (const [pattern, read] of DATES) {
    const m = pattern.exec(text), day = m && read(m, today)
    if (day) return { day: /\bbefore\b/i.test(m[0]) && day > today ? shiftDay(day, -1) : day, said: m[0] }
  }
  return null
}
const PROMISE = /\b(?:i['’]?ll|i will|i['’]?m going to|i am going to|i['’]?m gonna|let me|i can)\s+(?:(?:definitely|just|also|probably|try to|try and|go ahead and)\s+)*(.+)/i
const DOING = /^(do|send|finish|write|call|ring|book|fix|make|get|bring|prepare|order|update|share|buy|review|email|handle|sort|draft|design|build|clean|pay|post|print|upload|submit|collect|contact|confirm|plan|set up|take care of|work on|look into|put)\b/i
const NOT_DOING = /^(be|see|think|let you|never|not|miss|always|have to|say|wait|pass|take that|admit)\b/i
/**
 * "I'll send the menu by Friday" is a promise. These are plain word rules, not AI, and they only
 * ever suggest: the person decides. `vague` means it doesn't say what, as in "I'll do it".
 */
export function findPromise(text: string, today: string): { title: string; dueOn: string | null; vague: boolean } | null {
  for (const sentence of text.slice(0, 1000).split(/(?<=[.!?])\s+|\n+/)) {
    const said = PROMISE.exec(sentence)
    if (!said || /\?\s*$/.test(sentence) || NOT_DOING.test(said[1]!) || /\bif\b/i.test(sentence.slice(0, said.index))) continue
    const when = findDay(said[1]!, today)
    const offer = /\bi can\b/i.test(said[0].slice(0, 6))
    if (!when && (offer || !DOING.test(said[1]!))) continue
    const what = (when ? said[1]!.replace(when.said, ' ') : said[1]!).replace(/\s+/g, ' ').replace(/^[\s,]+|[\s.,!;:]+$/g, '').replace(/\s+(by|on|for|before)$/i, '')
    const vague = /^(do|get|finish|handle|sort|fix|send|have|make|take care of|work on)?\s*(it|this|that|them|one)?( done| out| over)?$/i.test(what)
    return { title: (vague ? sentence.trim() : what[0]!.toUpperCase() + what.slice(1)).slice(0, 200), dueOn: when?.day ?? null, vague }
  }
  return null
}

// ---- Projects to start from ----
export interface TemplateTask { title: string; column?: number; type?: 'task' | 'bug' | 'story' | 'epic'; priority?: 'low' | 'medium' | 'high' | 'urgent'; description?: string; labels?: string[]; estimate?: number | null }
export interface TemplateData {
  columns: { name: string; kind: 'todo' | 'doing' | 'done'; wipLimit?: number | null }[]
  tasks: TemplateTask[]
  fields?: { name: string; kind: 'text' | 'number' | 'date' | 'choice'; options: string[] }[]
}
const PLAIN: TemplateData['columns'] = [{ name: 'To do', kind: 'todo' }, { name: 'In progress', kind: 'doing' }, { name: 'Review', kind: 'doing' }, { name: 'Done', kind: 'done' }]
export const TEMPLATES: { id: string; name: string; about: string; data: TemplateData }[] = [
  { id: 'plain', name: 'Empty board', about: 'Four columns, no tasks.', data: { columns: PLAIN, tasks: [] } },
  {
    id: 'event', name: 'Event', about: 'A fair, a party, a meetup.',
    data: {
      columns: [{ name: 'To do', kind: 'todo' }, { name: 'Waiting on someone', kind: 'doing' }, { name: 'In progress', kind: 'doing' }, { name: 'Done', kind: 'done' }],
      fields: [{ name: 'Cost', kind: 'number', options: [] }, { name: 'Contact', kind: 'text', options: [] }],
      tasks: [
        { title: 'Pick the date and place', priority: 'high' }, { title: 'Agree the budget', priority: 'high' }, { title: 'Book the place' }, { title: 'Sort out food and drink' },
        { title: 'Invite people' }, { title: 'Find helpers for the day' }, { title: 'Make a plan for bad weather', priority: 'low' }, { title: 'Clean up and say thank you', priority: 'low' },
      ],
    },
  },
  {
    id: 'study', name: 'Group assignment', about: 'Research, write, present.',
    data: {
      columns: PLAIN,
      tasks: [
        { title: 'Read the brief together', priority: 'high' }, { title: 'Split the work between us', priority: 'high' }, { title: 'Collect sources' }, { title: 'Write the first draft' },
        { title: 'Check references' }, { title: 'Make the slides' }, { title: 'Practise the presentation' }, { title: 'Hand it in', priority: 'high' },
      ],
    },
  },
  {
    id: 'software', name: 'Software', about: 'Stories, bugs and releases.',
    data: {
      columns: [{ name: 'Ready', kind: 'todo' }, { name: 'Building', kind: 'doing', wipLimit: 4 }, { name: 'In review', kind: 'doing', wipLimit: 3 }, { name: 'Testing', kind: 'doing' }, { name: 'Released', kind: 'done' }],
      fields: [{ name: 'Version', kind: 'text', options: [] }, { name: 'Area', kind: 'choice', options: ['App', 'Server', 'Design'] }],
      tasks: [
        { title: 'Write down who this is for', type: 'story', priority: 'high' }, { title: 'Set up the project so everyone can run it' }, { title: 'Build the first screen', type: 'story' },
        { title: 'Test it with one real person', type: 'story' }, { title: 'Release the first version', type: 'epic' },
      ],
    },
  },
  {
    id: 'content', name: 'Posts and videos', about: 'From idea to published.',
    data: {
      columns: [{ name: 'Ideas', kind: 'todo' }, { name: 'Writing', kind: 'doing' }, { name: 'Editing', kind: 'doing' }, { name: 'Published', kind: 'done' }],
      fields: [{ name: 'Goes on', kind: 'choice', options: ['Website', 'Instagram', 'YouTube', 'Newsletter'] }, { name: 'Goes out', kind: 'date', options: [] }],
      tasks: [{ title: 'List ten ideas' }, { title: 'Agree how often we post', priority: 'high' }, { title: 'Write the first one' }],
    },
  },
]
