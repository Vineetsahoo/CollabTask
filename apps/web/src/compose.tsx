import type { FileInfo, Person, TeamDetail } from '@collabtask/shared'
import { File as FileIcon, Paperclip, SendHorizontal, UserPlus, X } from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { api, upload } from './api.ts'
import { size } from './format.ts'
import { Avatar, useAct } from './ui.tsx'

/** What you were writing in each place stays there when you look at something else. */
const drafts = new Map<string, string>()

const URLS = /(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]'])/
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Plain text with links and mentions. Never HTML, so nobody can slip code into a message. */
export function Words({ text, mentions, me }: { text: string; mentions: Person[]; me?: string }) {
  const names = mentions.map((m) => `@${m.name}`)
  const split = new RegExp(`${URLS.source}${names.length ? `|(${names.sort((a, b) => b.length - a.length).map(escape).join('|')})` : ''}`)
  return (
    <>
      {text.split(split).map((part, i) => {
        if (!part) return null
        if (URLS.test(part) && /^https?:/.test(part)) return <a key={i} href={part} target="_blank" rel="noreferrer noopener" className="font-semibold break-all text-sky-deep underline underline-offset-2">{part}</a>
        const who = part.startsWith('@') && mentions.find((m) => `@${m.name}` === part)
        return who ? <strong key={i} className={`rounded-md px-1 ${who.userId === me ? 'bg-lime' : 'bg-haze'}`}>{part}</strong> : part
      })}
    </>
  )
}

export const Files = ({ files, onRemove }: { files: FileInfo[]; onRemove?: (file: FileInfo) => void }) => files.length ? (
  <ul className="mt-2 flex flex-wrap gap-2">
    {files.map((f) => (
      <li key={f.id} className="relative max-w-full">
        {f.type.startsWith('image/') ? (
          <a href={`/api/files/${f.id}`} target="_blank" rel="noreferrer" className="block"><img src={`/api/files/${f.id}`} alt={f.name} loading="lazy" className="h-44 w-auto max-w-full rounded-2xl bg-haze object-cover" /></a>
        ) : (
          <a href={`/api/files/${f.id}`} download={f.name} className="press flex min-h-12 items-center gap-3 rounded-2xl bg-mist px-3.5 hover:bg-haze"><FileIcon aria-hidden className="size-5 shrink-0" /><span className="min-w-0 truncate font-semibold">{f.name}</span><span className="shrink-0 text-sm text-soft">{size(f.size)}</span></a>
        )}
        {onRemove && <button type="button" aria-label={`Remove ${f.name}`} onClick={() => onRemove(f)} className="press absolute -top-2 -right-2 grid size-8 place-items-center rounded-full bg-ink text-white"><X aria-hidden className="size-4" /></button>}
      </li>
    ))}
  </ul>
) : null

export interface Draft { body: string; mentions: Person[]; files: FileInfo[] }

export function Composer({ id, label, people, team, addTo, uploadTo, onSend, onType, button, autoFocus }: {
  /** Where this draft belongs. */
  id: string
  label: string
  /** Everyone who can be mentioned here. */
  people: Person[]
  team: TeamDetail
  /** The group to add someone to when they are in the team but not here yet. */
  addTo?: { id: string; name: string }
  uploadTo?: string
  onSend: (draft: Draft) => void
  onType?: () => void
  button?: ReactNode
  autoFocus?: boolean
}) {
  const [text, setText] = useState(drafts.get(id) ?? '')
  const [files, setFiles] = useState<FileInfo[]>([])
  const [uploading, setUploading] = useState(0)
  const [typed, setTyped] = useState<string | null>(null)
  const [choice, setChoice] = useState(0)
  const area = useRef<HTMLTextAreaElement>(null)
  const add = useAct()
  const change = (next: string) => {
    setText(next)
    drafts.set(id, next)
  }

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
    change(`${text.slice(0, start)}${person.name} ${text.slice(end)}`)
    setTyped(null)
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(start + person.name.length + 1, start + person.name.length + 1) })
    if (adding) add.mutate(() => api('POST', `/channels/${addTo!.id}/members`, { userIds: [person.userId] }).then(() => void toast(`${person.name} is now in ${addTo!.name}.`)))
  }
  const send = () => {
    if (uploading || (!text.trim() && !files.length)) return
    const everyone = [...people, ...team.members]
    const mentions = everyone.filter((p, i) => text.includes(`@${p.name}`) && everyone.findIndex((x) => x.userId === p.userId) === i)
    onSend({ body: text.trim(), mentions, files })
    change('')
    setFiles([])
    setTyped(null)
  }
  const attach = (chosen: Iterable<File>) => {
    for (const file of [...chosen].slice(0, 6 - files.length)) {
      setUploading((n) => n + 1)
      upload(uploadTo!, file)
        .then((f) => setFiles((all) => [...all, f]), (error) => void toast(error.message))
        .finally(() => setUploading((n) => n - 1))
    }
  }

  return (
    <form className="relative" onSubmit={(e) => { e.preventDefault(); send() }}>
      {typed !== null && (options.length > 0 || nobody) && (
        <div className="absolute bottom-full left-0 z-10 mb-2 w-[min(22rem,100%)] rounded-2xl bg-white p-1.5 shadow-[0_0_0_1px_var(--color-line),0_24px_50px_-18px_#06205e88]">
          {options.length > 0 && (
            <ul role="listbox" id={`${id}-people`} aria-label="People to mention">
              {options.map((o, i) => (
                <li key={o.person.userId} id={`${id}-${i}`} role="option" aria-selected={i === picked} onPointerDown={(e) => { e.preventDefault(); pick(o) }} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-2.5 font-semibold hover:bg-mist aria-selected:bg-lime-soft">
                  <Avatar name={o.person.name} className="size-8 text-xs" /><span className="min-w-0 truncate">{o.person.name}</span>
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
      <Files files={files} onRemove={(f) => setFiles((all) => all.filter((x) => x.id !== f.id))} />
      {uploading > 0 && <p role="status" className="px-2 py-1 text-soft">Uploading…</p>}
      <div className={`flex items-end gap-1 rounded-3xl bg-white p-1.5 ring-1 ring-line ring-inset focus-within:ring-2 focus-within:ring-sky ${files.length ? 'mt-3' : ''}`}>
        {uploadTo && (
          <label className="press grid size-11 shrink-0 cursor-pointer place-items-center rounded-full hover:bg-mist has-focus-visible:outline-3 has-focus-visible:outline-sky">
            <Paperclip aria-hidden className="size-5" /><span className="sr-only">Add files</span>
            <input type="file" multiple className="sr-only" onChange={(e) => { attach(e.target.files ?? []); e.target.value = '' }} />
          </label>
        )}
        <textarea
          ref={area} rows={1} value={text} aria-label={label} placeholder={label} maxLength={8000} autoFocus={autoFocus}
          aria-controls={options.length ? `${id}-people` : undefined} aria-activedescendant={typed !== null && options.length ? `${id}-${picked}` : undefined}
          className="scroll-thin field-sizing-content max-h-48 min-h-11 min-w-0 flex-1 resize-none bg-transparent px-3 py-2.5 outline-none placeholder:text-soft"
          onChange={(e) => { change(e.target.value); readMention(); if (e.target.value) onType?.() }}
          onClick={readMention}
          onBlur={() => setTimeout(() => setTyped(null), 200)}
          onPaste={(e) => { if (uploadTo && e.clipboardData.files.length) { e.preventDefault(); attach(e.clipboardData.files) } }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (typed !== null && options.length) {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); return setChoice((picked + (e.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length) }
              if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); return pick(options[picked]!) }
            }
            if (e.key === 'Escape' && typed !== null) { e.preventDefault(); e.stopPropagation(); return setTyped(null) }
            // On a phone, Enter makes a new line, as people expect there.
            if (e.key === 'Enter' && !e.shiftKey && !matchMedia('(pointer: coarse)').matches) { e.preventDefault(); send() }
          }}
        />
        <button type="submit" aria-label="Send" disabled={!!uploading || (!text.trim() && !files.length)} className="press grid min-h-11 min-w-11 shrink-0 place-items-center rounded-full bg-lime px-3 font-bold disabled:bg-haze disabled:text-soft">{button ?? <SendHorizontal aria-hidden className="size-5" />}</button>
      </div>
    </form>
  )
}
