import type { Notification, NotificationKind, SearchResults, TeamDetail } from '@collabtask/shared'
import { useQuery, keepPreviousData } from '@tanstack/react-query'
import { AtSign, CalendarClock, CheckSquare, Hash, MessageSquare, MessageSquareReply, UserPlus, Workflow, type LucideIcon } from 'lucide-react'
import { useDeferredValue, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'
import { api, noticesQuery } from '../api.ts'
import { when } from '../format.ts'
import { Avatar, Button, Dialog, ErrorNote, INPUT, Loading, useAct } from '../ui.tsx'
import { openDirect } from './chat.tsx'

const KINDS: Record<NotificationKind, [LucideIcon, (from: string) => string]> = {
  mention: [AtSign, (from) => `${from} mentioned you`],
  reply: [MessageSquareReply, (from) => `${from} replied to you`],
  comment: [MessageSquare, (from) => `${from} commented on your task`],
  assigned: [CheckSquare, (from) => `${from} gave you a task`],
  request: [UserPlus, (from) => `${from} wants to join`],
  due: [CalendarClock, () => 'Due soon'],
  workflow: [Workflow, () => 'Workflow'],
}
export const noticeTitle = (n: Notification) => KINDS[n.kind][1](n.from ?? 'Someone')
export const noticeLink = (teamId: string, n: Notification) =>
  n.kind === 'request' ? `/t/${teamId}/people` : n.taskId ? `/t/${teamId}/my-tasks?task=${n.taskId}` : n.channelId ? `/t/${teamId}/chat/${n.channelId}?thread=${n.messageId}` : `/t/${teamId}`

export function Notices({ team, onClose }: { team: TeamDetail; onClose: () => void }) {
  const notices = useQuery(noticesQuery(team.id))
  const act = useAct()
  const read = (ids?: string[]) => act.mutate(() => api('POST', `/teams/${team.id}/notifications/read`, { ids }))
  return (
    <Dialog title="Notifications" onClose={onClose} side>
      {notices.isPending ? <Loading /> : notices.isError ? <ErrorNote>{notices.error.message}</ErrorNote> : notices.data.length === 0 ? <p className="text-soft">Nothing yet. Mentions, replies and tasks you're given show up here.</p> : (
        <>
          {notices.data.some((n) => !n.read) && <Button look="quiet" onClick={() => read()} className="mb-4">Mark all as read</Button>}
          <ul className="space-y-1">
            {notices.data.map((n) => {
              const Icon = KINDS[n.kind][0]
              return (
                <li key={n.id}>
                  <Link to={noticeLink(team.id, n)} onClick={() => { if (!n.read) read([n.id]); onClose() }} className={`flex gap-3 rounded-2xl p-3 hover:bg-mist ${n.read ? '' : 'bg-lime-soft'}`}>
                    <Icon aria-hidden className="mt-0.5 size-5 shrink-0" /><span className="min-w-0 flex-1"><strong className="block">{noticeTitle(n)}{!n.read && <span className="sr-only"> (new)</span>}</strong><span className="line-clamp-2 break-words text-ink-soft">{n.text}</span></span><time dateTime={n.at} className="shrink-0 text-sm text-soft">{when(n.at)}</time>
                  </Link>
                </li>
              )
            })}
          </ul>
        </>
      )}
    </Dialog>
  )
}

export function SearchWindow({ team, onClose }: { team: TeamDetail; onClose: () => void }) {
  const [text, setText] = useState('')
  const q = useDeferredValue(text.trim())
  const navigate = useNavigate()
  const act = useAct<string>()
  const found = useQuery({
    queryKey: ['search', team.id, q],
    queryFn: async ({ signal }) => {
      // Wait for a pause in typing. A newer search cancels this one.
      await new Promise((go) => setTimeout(go, 180))
      signal.throwIfAborted()
      return api<SearchResults>('GET', `/teams/${team.id}/search?q=${encodeURIComponent(q)}`)
    },
    enabled: q.length > 1, placeholderData: keepPreviousData,
  })
  const r = q.length > 1 ? found.data : undefined
  const row = 'flex min-h-12 w-full items-center gap-3 rounded-2xl px-3 py-2 text-left hover:bg-mist focus-visible:bg-mist'
  const base = `/t/${team.id}`
  const section = (title: string, rows: ReactNode[]) => rows.length > 0 && <section aria-label={title}><h3 className="px-3 pt-4 pb-1 font-bold text-soft">{title}</h3><ul>{rows}</ul></section>
  return (
    <Dialog title="Search" onClose={onClose}>
      <div onKeyDown={(e) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
        e.preventDefault()
        const all = [...e.currentTarget.querySelectorAll<HTMLElement>('input, a, li button')]
        all[(all.indexOf(document.activeElement as HTMLElement) + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length]?.focus()
      }}>
        <input type="search" value={text} onChange={(e) => setText(e.target.value)} aria-label="Search messages, tasks, people and groups" placeholder="Messages, tasks, people, groups" className={INPUT} />
        <div aria-live="polite">
          <ErrorNote>{found.error?.message}</ErrorNote>
          {r && !r.tasks.length && !r.messages.length && !r.people.length && !r.channels.length && !found.isPlaceholderData && <p className="px-3 pt-5 text-soft">Nothing matches “{q}”. Check the spelling, or try fewer words.</p>}
        </div>
        {r && (
          <>
            {section('Tasks', r.tasks.map((t) => <li key={t.id}><Link to={`?task=${t.id}`} onClick={onClose} className={row}><CheckSquare aria-hidden className="size-5 shrink-0" /><span className="min-w-0 flex-1"><strong className={`block break-words ${t.done ? 'text-soft line-through' : ''}`}>{t.title}</strong><span className="text-sm text-soft">{t.key}, {t.projectName}</span></span></Link></li>))}
            {section('Messages', r.messages.map((m, i) => <li key={`${m.id}-${i}`}><Link to={`${base}/chat/${m.channelId}?thread=${m.id}`} onClick={onClose} className={row}><MessageSquare aria-hidden className="size-5 shrink-0" /><span className="min-w-0 flex-1"><span className="line-clamp-2 break-words">{m.body}</span><span className="text-sm text-soft">{m.author ?? 'Workflow'} in {m.channelName}, {when(m.at)}</span></span></Link></li>))}
            {section('People', r.people.map((p) => <li key={p.userId}><button type="button" onClick={() => act.mutate(() => openDirect(team.id, [p.userId]), { onSuccess: (to) => { onClose(); navigate(to) } })} className={row}><Avatar name={p.name} className="size-8 text-xs" /><strong>{p.name}</strong></button></li>))}
            {section('Groups', r.channels.map((c) => <li key={c.id}><Link to={c.joined ? `${base}/chat/${c.id}` : `${base}/chat`} onClick={onClose} className={row}><Hash aria-hidden className="size-5 shrink-0" /><strong className="flex-1">{c.name}</strong>{!c.joined && <span className="text-sm text-soft">Not joined</span>}</Link></li>))}
          </>
        )}
      </div>
    </Dialog>
  )
}
