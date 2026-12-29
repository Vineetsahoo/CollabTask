import { STICKER_IDS, STICKERS, type FileInfo, type Person, type Sticker, type TaskCard, type TeamDetail } from '@collabtask/shared'
import { Bold, Check, Clock, Code, File as FileIcon, Italic, List as ListIcon, Paperclip, Plus, Quote, SendHorizontal, Sticker as Sticky, UserPlus, X } from 'lucide-react'
import { useRef, useState, type ReactNode, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { api, upload } from './api.ts'
import { StickerArt } from './art.tsx'
import { size } from './format.ts'
import { Player, useRecorder } from './record.tsx'
import { useTaskLink } from './state.ts'
import { Avatar, Menu, MENU_ITEM, useAct } from './ui.tsx'
import { dayAndTime, PickTime } from './when.tsx'

/** What you were writing in each place stays there when you look at something else. */
const drafts = new Map<string, string>()

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const inline = (names: string[], keys: string[]) => new RegExp([
  '`(?<code>[^`\\n]+)`',
  '(?<url>https?:\\/\\/[^\\s<>"]+[^\\s<>".,;:!?)\\]\'*_~])',
  ...(names.length ? [`(?<who>${names.toSorted((a, b) => b.length - a.length).map(escape).join('|')})`] : []),
  ...(keys.length ? [`\\b(?<key>${keys.map(escape).join('|')})\\b`] : []),
  '\\*\\*(?<bold>\\S(?:[^\\n]*?\\S)?)\\*\\*',
  '~~(?<gone>\\S(?:[^\\n]*?\\S)?)~~',
  '(?<![\\w_])_(?<slant>[^\\s_](?:[^_\\n]*[^\\s_])?)_(?![\\w_])',
].join('|'), 'g')

type Kind = 'text' | 'code' | 'quote' | 'list' | 'steps' | 'head'
/** Splits text into its paragraphs, lists, quotes and code. */
function blocks(text: string, page?: boolean) {
  const out: { kind: Kind; lines: string[] }[] = []
  const add = (kind: Kind, line: string) => { const last = out.at(-1); if (last?.kind === kind && kind !== 'head' && kind !== 'code') last.lines.push(line); else out.push({ kind, lines: [line] }) }
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const one = /^```(.+?)```\s*$/.exec(line), end = lines.findIndex((l, j) => j > i && /^```\s*$/.test(l))
    if (one) add('code', one[1]!)
    else if (/^```\w*\s*$/.test(line) && end > 0) { add('code', lines.slice(i + 1, end).join('\n')); i = end }
    else if (/^> ?/.test(line) && line.length > 1) add('quote', line.replace(/^> ?/, ''))
    else if (/^[-*•] \S/.test(line)) add('list', line.slice(2))
    else if (/^\d{1,3}[.)] \S/.test(line)) add('steps', line)
    else if (page && /^#{1,3} \S/.test(line)) add('head', line)
    else add('text', line)
  }
  return out.filter((b, i) => b.kind !== 'text' || out.length === 1 || b.lines.some(Boolean) || !i)
}

/** Text with links, mentions and simple formatting. It builds page elements and never reads HTML, so nobody can slip code into a message. */
export function Words({ text, mentions, me, tasks = [], page, tail }: { text: string; mentions: Person[]; me?: string; tasks?: TaskCard[]; /** Allows headings, for shared pages. */ page?: boolean; /** Goes on the last line. */ tail?: ReactNode }) {
  const link = useTaskLink()
  const pattern = inline(mentions.map((m) => `@${m.name}`), tasks.map((t) => t.key))
  const rich = (line: string): ReactNode[] => {
    const out: ReactNode[] = []
    let from = 0
    for (const m of line.matchAll(pattern)) {
      const g = m.groups!, i = m.index
      if (i > from) out.push(line.slice(from, i))
      from = i + m[0].length
      const task = g.key && tasks.find((t) => t.key === g.key)
      out.push(
        g.code ? <code key={i} className="rounded-md bg-haze px-1.5 py-0.5 text-[0.92em]">{g.code}</code>
          : g.url ? <a key={i} href={g.url} target="_blank" rel="noreferrer noopener" className="font-semibold break-all text-sky-deep underline underline-offset-2">{g.url}</a>
          : g.who ? <strong key={i} className={`rounded-md px-1 ${mentions.find((p) => `@${p.name}` === g.who)?.userId === me ? 'bg-lime text-deep' : 'bg-haze'}`}>{g.who}</strong>
          : task ? <Link key={i} to={link(task.id)} title={`${task.column}${task.assignee ? `, ${task.assignee}` : ''}`} className="rounded-lg bg-lime-soft px-1.5 py-0.5 font-bold hover:bg-lime hover:text-deep">{task.done ? '✓ ' : ''}{task.key} <span className={task.done ? 'line-through' : ''}>{task.title}</span></Link>
          : g.bold ? <strong key={i} className="font-extrabold">{rich(g.bold)}</strong>
          : g.gone ? <s key={i}>{rich(g.gone)}</s>
          : <em key={i}>{rich(g.slant!)}</em>,
      )
    }
    if (from < line.length) out.push(line.slice(from))
    return out
  }
  const all = blocks(text, page)
  return (
    <>
      {all.map(({ kind, lines }, i) => {
        const end = i === all.length - 1 && tail
        if (kind === 'code') return <pre key={i} className="scroll-thin my-1.5 max-w-full overflow-x-auto rounded-2xl bg-solid px-4 py-3 text-sm text-white">{lines[0]}</pre>
        if (kind === 'quote') return <blockquote key={i} className="my-1.5 border-l-4 border-line pl-3.5 whitespace-pre-wrap text-ink-soft">{rich(lines.join('\n'))}</blockquote>
        if (kind === 'list') {
          return <ul key={i} className="my-1 list-disc space-y-0.5 pl-6 marker:text-soft">{lines.map((l, j) => {
            const box = page && /^\[([ xX])\] (.*)/.exec(l)
            return box ? <li key={j} className="-ml-6 flex list-none items-start gap-2.5"><span role="img" aria-label={box[1] === ' ' ? 'Not done' : 'Done'} className={`mt-1 grid size-5 shrink-0 place-items-center rounded-md ${box[1] === ' ' ? 'border-2 border-line' : 'bg-lime text-deep'}`}>{box[1] !== ' ' && <Check aria-hidden className="size-3.5" strokeWidth={3.6} />}</span><span className={box[1] === ' ' ? '' : 'text-soft line-through'}>{rich(box[2]!)}</span></li> : <li key={j}>{rich(l)}</li>
          })}</ul>
        }
        if (kind === 'steps') return <ol key={i} start={parseInt(lines[0]!)} className="my-1 list-decimal space-y-0.5 pl-7 marker:font-bold">{lines.map((l, j) => <li key={j}>{rich(l.replace(/^\d+[.)] /, ''))}</li>)}</ol>
        if (kind === 'head') { const size = /^#+/.exec(lines[0]!)![0].length, H = (['h2', 'h3', 'h4'] as const)[size - 1]!; return <H key={i} className={`mt-6 mb-1.5 font-extrabold tracking-tight first:mt-0 ${['text-3xl', 'text-2xl', 'text-xl'][size - 1]}`}>{rich(lines[0]!.slice(size + 1))}</H> }
        return <p key={i} className="whitespace-pre-wrap">{rich(lines.join('\n'))}{end}</p>
      })}
      {tail && all.at(-1)?.kind !== 'text' && <p>{tail}</p>}
    </>
  )
}

/** Puts formatting marks around what is selected in a text box, or in front of its lines. */
export function useMarks(area: RefObject<HTMLTextAreaElement | null>, change: (next: string) => void) {
  const put = (text: string, from: number, to: number) => {
    // Drawn at once. A moment later, fast typing would already have landed in the wrong place.
    flushSync(() => change(text))
    area.current!.focus()
    area.current!.setSelectionRange(from, to)
  }
  return {
    around: (mark: string, end = mark) => {
      const { value, selectionStart: a, selectionEnd: b } = area.current!
      put(`${value.slice(0, a)}${mark}${value.slice(a, b)}${end}${value.slice(b)}`, a + mark.length, b + mark.length)
    },
    lines: (mark: string) => {
      const { value, selectionStart, selectionEnd: b } = area.current!
      const a = value.lastIndexOf('\n', selectionStart - 1) + 1
      const changed = value.slice(a, b).split('\n').map((l) => mark + l).join('\n')
      put(value.slice(0, a) + changed + value.slice(b), a + changed.length, a + changed.length)
    },
  }
}
export const MarkButtons = ({ marks, className }: { marks: ReturnType<typeof useMarks>; className: string }) => (
  <>
    {([['Bold', Bold, () => marks.around('**')], ['Italic', Italic, () => marks.around('_')], ['Code', Code, () => marks.around('`')], ['List', ListIcon, () => marks.lines('- ')], ['Quote', Quote, () => marks.lines('> ')]] as const).map(([name, Icon, run]) => (
      <button key={name} type="button" aria-label={name} title={name} onClick={run} className={className}><Icon aria-hidden className="size-5" /></button>
    ))}
  </>
)

export const Files = ({ files, onRemove }: { files: FileInfo[]; onRemove?: (file: FileInfo) => void }) => files.length ? (
  <ul className="mt-2 flex flex-wrap gap-2">
    {files.map((f) => (
      <li key={f.id} className="relative max-w-full">
        {f.type.startsWith('image/') ? (
          <a href={`/api/files/${f.id}`} target="_blank" rel="noreferrer" className="block"><img src={`/api/files/${f.id}`} alt={f.name} loading="lazy" className="h-44 w-auto max-w-full rounded-2xl bg-haze object-cover" /></a>
        ) : /^(audio|video)\//.test(f.type) ? <Player src={`/api/files/${f.id}`} name={f.name} sound={f.type.startsWith('audio/')} /> : (
          <a href={`/api/files/${f.id}`} download={f.name} className="press flex min-h-12 items-center gap-3 rounded-2xl bg-mist px-3.5 hover:bg-haze"><FileIcon aria-hidden className="size-5 shrink-0" /><span className="min-w-0 truncate font-semibold">{f.name}</span><span className="shrink-0 text-sm text-soft">{size(f.size)}</span></a>
        )}
        {onRemove && <button type="button" aria-label={`Remove ${f.name}`} onClick={() => onRemove(f)} className="press absolute -top-2 -right-2 grid size-8 place-items-center rounded-full bg-solid text-white"><X aria-hidden className="size-4" /></button>}
      </li>
    ))}
  </ul>
) : null

export interface Draft { body: string; mentions: Person[]; files: FileInfo[]; sticker?: Sticker }

const PACKS = [['Lift-off', 'lift/'], ['Chai break', 'chai/']] as const
/** Pressing one sends it. */
const StickerMenu = ({ onPick }: { onPick: (id: Sticker) => void }) => (
  <Menu label="Stickers" className="press grid size-11 shrink-0 place-items-center rounded-full hover:bg-mist" button={<Sticky aria-hidden className="size-5" />}>
    <div className="w-[min(19rem,calc(100vw-2rem))] p-1">
      {PACKS.map(([name, start]) => (
        <section key={start} aria-label={name}><h3 className="px-1.5 pt-1.5 pb-1 text-sm font-bold text-soft">{name}</h3>
          <div className="grid grid-cols-4 gap-1">{STICKER_IDS.filter((id) => id.startsWith(start)).map((id) => <button key={id} type="button" title={STICKERS[id]} aria-label={STICKERS[id]} onClick={() => onPick(id)} className="press rounded-2xl p-1 hover:bg-mist"><StickerArt id={id} className="w-full" /></button>)}</div>
        </section>
      ))}
    </div>
  </Menu>
)

export function Composer({ id, label, people, team, addTo, uploadTo, laterTo, extras, onSend, onSticker, onType, button, autoFocus }: {
  /** Where this draft belongs. */
  id: string
  label: string
  /** Everyone who can be mentioned here. */
  people: Person[]
  team: TeamDetail
  /** The group to add someone to when they are in the team but not here yet. */
  addTo?: { id: string; name: string }
  uploadTo?: string
  /** The group a message can be scheduled for. */
  laterTo?: string
  /** More things to post from here. */
  extras?: ReactNode
  onSend: (draft: Draft) => void
  onSticker?: (id: Sticker) => void
  onType?: () => void
  button?: ReactNode
  autoFocus?: boolean
}) {
  const [text, setText] = useState(drafts.get(id) ?? '')
  const [files, setFiles] = useState<FileInfo[]>([])
  const [uploading, setUploading] = useState(0)
  const [typed, setTyped] = useState<string | null>(null)
  const [choice, setChoice] = useState(0)
  const [picking, setPicking] = useState(false)
  const area = useRef<HTMLTextAreaElement>(null)
  const add = useAct()
  const schedule = useAct()
  const change = (next: string) => {
    setText(next)
    drafts.set(id, next)
  }

  const marks = useMarks(area, change)

  const look = typed?.toLowerCase()
  const matching = (from: Person[]) => (look === undefined ? [] : from.filter((p) => p.name.toLowerCase().includes(look)))
  const here = matching(people).slice(0, 6)
  const others = addTo && team.role !== 'guest' ? matching(team.members.filter((m) => !people.some((p) => p.userId === m.userId))).slice(0, 3) : []
  const options = [...here.map((person) => ({ person, adding: false })), ...others.map((person) => ({ person, adding: true }))]
  const nobody = !!typed && !/\s/.test(typed) && !options.length
  const picked = Math.min(choice, options.length - 1)

  /** The name being typed after an @, up to the cursor. */
  const readMention = () => {
    const el = area.current!
    const found = /(?:^|\s)@([^@\n]{0,30})$/.exec(el.value.slice(0, el.selectionStart))
    setTyped(found ? found[1]! : null)
    setChoice(0)
  }
  const pick = ({ person, adding }: (typeof options)[number]) => {
    const el = area.current!
    const end = el.selectionStart, start = end - typed!.length
    flushSync(() => { change(`${text.slice(0, start)}${person.name} ${text.slice(end)}`); setTyped(null) })
    el.focus()
    el.setSelectionRange(start + person.name.length + 1, start + person.name.length + 1)
    if (adding) add.mutate(() => api('POST', `/channels/${addTo!.id}/members`, { userIds: [person.userId] }).then(() => void toast(`${person.name} is now in ${addTo!.name}.`)))
  }
  const empty = !!uploading || (!text.trim() && !files.length)
  const draft = (): Draft => {
    const everyone = [...people, ...team.members]
    return { body: text.trim(), files, mentions: everyone.filter((p, i) => text.includes(`@${p.name}`) && everyone.findIndex((x) => x.userId === p.userId) === i) }
  }
  const clear = () => { change(''); setFiles([]); setTyped(null) }
  const send = () => {
    if (empty) return
    onSend(draft())
    clear()
  }
  const sendLater = (sendAt: string) => {
    const d = draft()
    schedule.mutate(() => api('POST', `/channels/${laterTo}/later`, { body: d.body, mentions: d.mentions.map((m) => m.userId), fileIds: d.files.map((f) => f.id), sendAt }), {
      onSuccess: () => { clear(); setPicking(false); toast(`Goes out ${dayAndTime(sendAt).replace(/^To/, 'to')}. You can change it in Saved.`) },
    })
  }
  const attach = (chosen: Iterable<File>) => {
    for (const file of [...chosen].slice(0, 6 - files.length)) {
      setUploading((n) => n + 1)
      upload(uploadTo!, file)
        .then((f) => setFiles((all) => [...all, f]), (error) => void toast(error.message))
        .finally(() => setUploading((n) => n - 1))
    }
  }

  const recorder = useRecorder((file) => attach([file]))

  return (
    <form className="relative" onSubmit={(e) => { e.preventDefault(); send() }}>
      {typed !== null && (options.length > 0 || nobody) && (
        <div className="absolute bottom-full left-0 z-10 mb-2 w-[min(22rem,100%)] rounded-2xl bg-panel p-1.5 shadow-[0_0_0_1px_var(--color-line),0_24px_50px_-18px_#06205e88]">
          {options.length > 0 && (
            <ul role="listbox" id={`${id}-people`} aria-label="People to mention">
              {options.map((o, i) => (
                <li key={o.person.userId} id={`${id}-${i}`} role="option" aria-selected={i === picked} onPointerDown={(e) => { e.preventDefault(); pick(o) }} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-2.5 font-semibold hover:bg-mist aria-selected:bg-lime-soft">
                  <Avatar name={o.person.name} id={o.person.userId} className="size-8 text-xs" /><span className="min-w-0 truncate">{o.person.name}</span>
                  {o.adding && <span className="ml-auto shrink-0 text-sm text-soft">Add to {addTo!.name}</span>}
                </li>
              ))}
            </ul>
          )}
          {nobody && (
            <div className="px-2.5 py-1.5">
              <p className="font-semibold break-words">No one called “{typed}” is here yet.</p>
              {team.canInvite && <Link to={`/t/${team.id}/invites${addTo ? `?group=${addTo.id}` : ''}`} className="mt-1 flex min-h-11 items-center gap-2 font-bold underline underline-offset-4"><UserPlus aria-hidden className="size-5" />Invite them{addTo && ` to ${addTo.name}`}</Link>}
            </div>
          )}
        </div>
      )}
      {recorder.bar}
      <Files files={files} onRemove={(f) => setFiles((all) => all.filter((x) => x.id !== f.id))} />
      {uploading > 0 && <p role="status" className="px-2 py-1 text-soft">Uploading…</p>}
      <div className={`flex items-end gap-1 rounded-3xl bg-panel p-1.5 ring-1 ring-field ring-inset focus-within:ring-2 focus-within:ring-sky ${files.length ? 'mt-3' : ''}`}>
        {uploadTo && (
          <label className="press grid size-11 shrink-0 cursor-pointer place-items-center rounded-full hover:bg-mist has-focus-visible:outline-3 has-focus-visible:outline-sky">
            <Paperclip aria-hidden className="size-5" /><span className="sr-only">Add files</span>
            <input type="file" multiple className="sr-only" onChange={(e) => { attach(e.target.files ?? []); e.target.value = '' }} />
          </label>
        )}
        <Menu label="Formatting and more" className="press grid size-11 shrink-0 place-items-center rounded-full hover:bg-mist" button={<Plus aria-hidden className="size-5" />}>
          <div className="flex justify-between p-1"><MarkButtons marks={marks} className="press grid size-10 place-items-center rounded-full hover:bg-mist" /></div>
          {uploadTo && files.length < 6 && recorder.items}
          {extras}
          {laterTo && <button type="button" disabled={empty} onClick={() => setPicking(true)} className={`${MENU_ITEM} disabled:text-soft`}><Clock aria-hidden className="size-5" />Send later{empty && <span className="ml-auto text-sm">Write it first</span>}</button>}
        </Menu>
        {onSticker && <StickerMenu onPick={onSticker} />}
        <textarea
          ref={area} rows={1} value={text} aria-label={label} placeholder={label.startsWith('Message ') && matchMedia('(max-width: 40rem)').matches ? 'Message' : label} maxLength={8000} autoFocus={autoFocus}
          aria-controls={options.length ? `${id}-people` : undefined} aria-activedescendant={typed !== null && options.length ? `${id}-${picked}` : undefined}
          className="scroll-thin field-sizing-content max-h-48 min-h-11 min-w-0 flex-1 resize-none bg-transparent px-3 py-2.5 outline-none placeholder:text-soft"
          onChange={(e) => { change(e.target.value); readMention(); if (e.target.value) onType?.() }}
          onClick={readMention}
          onBlur={() => setTimeout(() => setTyped(null), 200)}
          onPaste={(e) => { if (uploadTo && e.clipboardData.files.length) { e.preventDefault(); attach(e.clipboardData.files) } }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && 'bi'.includes(e.key.toLowerCase()) && e.key.length === 1) { e.preventDefault(); return marks.around(e.key.toLowerCase() === 'b' ? '**' : '_') }
            if (typed !== null && options.length) {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); return setChoice((picked + (e.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length) }
              if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); return pick(options[picked]!) }
            }
            if (e.key === 'Escape' && typed !== null) { e.preventDefault(); e.stopPropagation(); return setTyped(null) }
            // On a phone, Enter makes a new line, as people expect there.
            if (e.key === 'Enter' && !e.shiftKey && !matchMedia('(pointer: coarse)').matches) { e.preventDefault(); send() }
          }}
        />
        <button type="submit" aria-label="Send" disabled={empty} className="press grid min-h-11 min-w-11 shrink-0 place-items-center rounded-full bg-lime text-deep px-3 font-bold disabled:bg-haze disabled:text-soft">{button ?? <SendHorizontal aria-hidden className="size-5" />}</button>
      </div>
      {picking && <PickTime title="Send later" action="Schedule it" onPick={sendLater} onClose={() => setPicking(false)} />}
    </form>
  )
}
