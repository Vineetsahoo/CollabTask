import { EMOJI, STICKERS, type ChannelDetail, type FileInfo, type Message, type Person, type Sticker, type TaskCard, type TeamDetail } from '@collabtask/shared'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { AlarmClock, ArrowLeft, Bookmark, BookmarkCheck, Check, Forward, Gavel, Hash, Lock, MessageSquareReply, NotebookText, MoreHorizontal, Pencil, Phone, Pin, PinOff, Plus, SquareCheckBig, Trash2, Users, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { toast } from 'sonner'
import { api, ApiError, auth, channelQuery, channelsQuery, messagesQuery, newId, pagesQuery, pinsQuery, queries, teamQuery, threadQuery } from '../api.ts'
import { call, joinCall } from '../call.ts'
import { Composer, Files, Words, type Draft } from '../compose.tsx'
import { channelName, clock, list, localDay, longDayName, plural, when } from '../format.ts'
import { connected, sayTyping, stoppedTyping, store, useTyping } from '../live.ts'
import { StickerArt } from '../art.tsx'
import puffChat from '../assets/puff/chat.webp'
import { fly } from '../motion.ts'
import { profileOf } from '../profile.tsx'
import { madeTask, newTask, useParam, useTaskLink, useTeam } from '../state.ts'
import { Avatar, Button, ButtonLink, ConfirmButton, Count, Dialog, Empty, ErrorNote, Failed, Field, INPUT, Loading, Menu, MENU_ITEM, Page, StatusText, useAct } from '../ui.tsx'
import { DecideWindow, DecisionNote, EventCard, ExtraButtons, ForwardedNote, ForwardWindow, MyGroup, NewEvent, NewPoll, PollCard, PromiseOffer, readPromise, RemindWindow, type Offer } from './talk.tsx'
import { ChannelIcon } from './team.tsx'
import { NewPage } from './pages.tsx'

// ---- Messages on their way ----
interface Waiting { id: string; channelId: string; parentId: string | null; body: string; mentions: Person[]; files: FileInfo[]; sticker?: Sticker; at: string; failed?: string; sent?: boolean }
const outbox = store<Waiting[]>([])
const patch = (id: string, change: Partial<Waiting>) => outbox.set(outbox.get().map((w) => (w.id === id ? { ...w, ...change } : w)))
async function deliver(w: Waiting) {
  patch(w.id, { failed: undefined })
  try {
    await api('POST', `/channels/${w.channelId}/messages`, { id: w.id, body: w.body, parentId: w.parentId, mentions: w.mentions.map((m) => m.userId), fileIds: w.files.map((f) => f.id), sticker: w.sticker })
    // Fetch it before letting go of our copy, so it never blinks out.
    await Promise.all([queries.invalidateQueries({ queryKey: ['messages', w.channelId] }), queries.invalidateQueries({ queryKey: ['thread'] })])
    outbox.set(outbox.get().filter((x) => x.id !== w.id))
    return true
  } catch (error) {
    patch(w.id, { failed: (error as Error).message })
    return false
  }
}
/** Sends it, and then says if it sounded like a promise. */
async function post(channelId: string, parentId: string | null, draft: Draft): Promise<Offer | null> {
  const w: Waiting = { id: newId(), channelId, parentId, ...draft, at: new Date().toISOString() }
  outbox.set([...outbox.get(), w])
  return await deliver(w) ? readPromise(w.id, w.body) : null
}
const postSticker = (channelId: string, parentId: string | null, sticker: Sticker) => void post(channelId, parentId, { body: '', mentions: [], files: [], sticker })
const StickerSent = ({ id }: { id: Sticker }) => <p className="mt-1 w-fit"><span className="sr-only">Sticker: {STICKERS[id]}</span><StickerArt id={id} className="sticker" /></p>
export const authorOf = (m: Pick<Message, 'author' | 'kind'>) => m.author?.name ?? (m.kind === 'text' ? 'Someone who left' : 'CollabTask')

// ---- One message ----
function MadeTask({ task }: { task: TaskCard }) {
  const link = useTaskLink()
  const ref = useRef<HTMLAnchorElement>(null)
  // The task travels from the window it was made in to the message it came from.
  useLayoutEffect(() => {
    if (madeTask.id !== task.id || !madeTask.from || !ref.current) return
    fly(ref.current, madeTask.from)
    madeTask.id = ''
  }, [task.id])
  return (
    <Link ref={ref} to={link(task.id)} className="press relative mt-2 flex w-fit max-w-full items-center gap-3 rounded-2xl bg-lime-soft py-2 pr-4 pl-3 hover:bg-lime hover:text-deep">
      <span aria-hidden className={`grid size-6 shrink-0 place-items-center rounded-lg border-2 ${task.done ? 'border-lime bg-lime text-deep' : 'border-soft bg-panel'}`}>{task.done && <Check className="size-4" strokeWidth={3.4} />}</span>
      <span className="min-w-0"><span className="block font-bold break-words">{task.title}</span><span className="block text-sm text-ink-soft">{task.key}, {task.column}{task.assignee && `, ${task.assignee}`}</span></span>
    </Link>
  )
}

function Bubble({ m, channel, joined, team, me, inThread, onThread }: {
  m: Message; channel: ChannelDetail; joined?: boolean; team: TeamDetail; me: string; inThread?: boolean; onThread: (id: string) => void
}) {
  const [editing, setEditing] = useState(false)
  const [open, setOpen] = useState<'forward' | 'remind' | 'decide' | null>(null)
  const [decided, setDecided] = useState('')
  const act = useAct()
  const mine = m.author?.userId === me
  const maker = team.role !== 'guest'
  const react = (emoji: string) => act.mutate(() => api('POST', `/messages/${m.id}/react`, { emoji }))
  const makeTask = () => newTask.set({ title: text.split('\n')[0]!.slice(0, 200), sourceMessageId: m.id })
  const decide = (text: string) => { setDecided(text); setOpen('decide') }
  const text = m.body || m.forwarded?.body || ''
  const close = () => setOpen(null)
  const names = (ids: string[]) => list.format(ids.map((id) => (id === me ? 'You' : channel.members.find((p) => p.userId === id)?.name ?? 'Someone who left')))

  if (m.deleted) {
    return <li className="px-3 py-1 pl-16 text-soft italic">This message was deleted.{m.replies > 0 && !inThread && <button type="button" onClick={() => onThread(m.id)} className="ml-2 font-bold not-italic underline">{plural(m.replies, 'reply', 'replies')}</button>}</li>
  }
  return (
    <li id={`m-${m.id}`} className={`settle group relative flex gap-3 rounded-2xl px-3 hover:bg-mist focus-within:bg-mist ${joined ? 'py-0.5' : 'mt-2 py-1.5'}`}>
      {joined
        ? <time dateTime={m.createdAt} className="w-10 shrink-0 pt-1 text-right text-xs text-soft opacity-0 group-hover:opacity-100">{clock(m.createdAt)}</time>
        : m.author ? <button type="button" aria-label={`Open ${m.author.name}'s profile`} onClick={() => profileOf.set(m.author!.userId)} className="press size-10 shrink-0 rounded-full"><Avatar name={m.author.name} id={m.author.userId} online={team.members.some((p) => p.userId === m.author!.userId && p.online)} /></button> : <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-solid"><img src="/icon.svg" alt="" className="size-6 invert" /></span>}
      <div className="min-w-0 flex-1">
        {!joined && <p className="flex flex-wrap items-baseline gap-x-2 pr-12"><strong className="font-extrabold">{authorOf(m)}</strong><time dateTime={m.createdAt} className="text-sm text-soft">{clock(m.createdAt)}</time>{m.pinned && <span className="flex items-center gap-1 text-sm text-soft"><Pin aria-hidden className="size-3.5" />Pinned</span>}{m.saved && <span className="flex items-center gap-1 text-sm text-soft"><BookmarkCheck aria-hidden className="size-3.5" />Saved</span>}</p>}
        {editing ? (
          <form
            className="mt-1 space-y-2" onSubmit={(e) => {
              e.preventDefault()
              const body = String(new FormData(e.currentTarget).get('body'))
              act.mutate(() => api('PATCH', `/messages/${m.id}`, { body }), { onSuccess: () => setEditing(false) })
            }}
          >
            <textarea name="body" aria-label="Edit message" defaultValue={m.body} autoFocus required maxLength={8000} onKeyDown={(e) => { if (e.key === 'Escape') setEditing(false); if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.form!.requestSubmit() } }} className={`${INPUT} field-sizing-content py-2.5`} />
            <div className="flex gap-2"><Button type="submit" disabled={act.isPending}>Save</Button><Button look="quiet" onClick={() => setEditing(false)}>Cancel</Button></div>
          </form>
        ) : m.poll ? <PollCard m={m} me={me} canClose={mine || channel.canManage} onDecide={maker ? decide : undefined} /> : m.event ? <EventCard m={m} me={me} />
          : m.body && <div className="max-w-[75ch] leading-relaxed break-words"><Words text={m.body} mentions={m.mentions} me={me} tail={m.edited && <span className="text-sm text-soft"> (edited)</span>} /></div>}
        {m.sticker && <StickerSent id={m.sticker} />}
        <ForwardedNote m={m} />
        <Files files={m.files} />
        {m.tasks.map((t) => <MadeTask key={t.id} task={t} />)}
        <DecisionNote m={m} team={team} />
        {m.kind === 'checkin' && !inThread && <Button look="bright" className="mt-2" onClick={() => onThread(m.id)}>Answer</Button>}
        {m.reactions.length > 0 && (
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {m.reactions.map((r) => (
              <button key={r.emoji} type="button" aria-pressed={r.userIds.includes(me)} title={names(r.userIds)} aria-label={`${r.emoji} ${names(r.userIds)}`} onClick={() => react(r.emoji)} className="press settle flex min-h-8 items-center gap-1.5 rounded-full bg-panel px-2.5 text-sm font-bold ring-1 ring-line ring-inset aria-pressed:bg-lime-soft aria-pressed:ring-ink">{r.emoji}<span>{r.userIds.length}</span></button>
            ))}
          </div>
        )}
        {!inThread && m.replies > 0 && <button type="button" onClick={() => onThread(m.id)} className="press mt-1 flex min-h-9 items-center gap-2 rounded-full pr-3 font-bold text-sky-deep hover:underline"><MessageSquareReply aria-hidden className="size-4" />{plural(m.replies, 'reply', 'replies')}</button>}
      </div>
      <div className="absolute -top-3 right-2 flex rounded-full bg-panel p-0.5 ring-1 ring-line pointer-fine:opacity-0 pointer-fine:group-focus-within:opacity-100 pointer-fine:group-hover:opacity-100 pointer-coarse:top-1 pointer-coarse:ring-0 pointer-coarse:bg-transparent">
        {maker && text && <button type="button" aria-label="Make a task" title="Make a task" onClick={makeTask} className="press grid size-9 place-items-center rounded-full hover:bg-lime hover:text-deep pointer-coarse:hidden"><SquareCheckBig aria-hidden className="size-5" /></button>}
        {!inThread && <button type="button" aria-label="Reply" title="Reply" onClick={() => onThread(m.id)} className="press grid size-9 place-items-center rounded-full hover:bg-mist pointer-coarse:hidden"><MessageSquareReply aria-hidden className="size-5" /></button>}
        <Menu label="More for this message" className="press grid size-9 place-items-center rounded-full hover:bg-mist" button={<MoreHorizontal aria-hidden className="size-5" />}>
          <div className="flex justify-between p-1">{EMOJI.map((e) => <button key={e} type="button" aria-label={`React with ${e}`} onClick={() => react(e)} className="press grid size-10 place-items-center rounded-full text-xl hover:bg-mist">{e}</button>)}</div>
          {!inThread && <button type="button" onClick={() => onThread(m.id)} className={MENU_ITEM}><MessageSquareReply aria-hidden className="size-5" />Reply</button>}
          {maker && text && <button type="button" onClick={makeTask} className={MENU_ITEM}><SquareCheckBig aria-hidden className="size-5" />Make a task</button>}
          {maker && text && !m.decision && <button type="button" onClick={() => decide(text)} className={MENU_ITEM}><Gavel aria-hidden className="size-5" />We decided this</button>}
          <button type="button" onClick={() => act.mutate(() => (m.saved ? api('DELETE', `/messages/${m.id}/save`) : api('PUT', `/messages/${m.id}/save`, {})), { onSuccess: () => void toast(m.saved ? 'Taken out of Saved.' : 'Saved. Find it under Saved.') })} className={MENU_ITEM}>{m.saved ? <BookmarkCheck aria-hidden className="size-5" /> : <Bookmark aria-hidden className="size-5" />}{m.saved ? 'Take out of Saved' : 'Save for later'}</button>
          <button type="button" onClick={() => setOpen('remind')} className={MENU_ITEM}><AlarmClock aria-hidden className="size-5" />Remind me</button>
          {(text || m.files.length > 0) && !m.poll && !m.event && <button type="button" onClick={() => setOpen('forward')} className={MENU_ITEM}><Forward aria-hidden className="size-5" />Forward</button>}
          <button type="button" onClick={() => act.mutate(() => api('POST', `/messages/${m.id}/pin`, { pinned: !m.pinned }))} className={MENU_ITEM}>{m.pinned ? <PinOff aria-hidden className="size-5" /> : <Pin aria-hidden className="size-5" />}{m.pinned ? 'Unpin' : 'Pin'}</button>
          {mine && m.body && m.kind === 'text' && <button type="button" onClick={() => setEditing(true)} className={MENU_ITEM}><Pencil aria-hidden className="size-5" />Edit</button>}
          {(mine || channel.canManage) && <button type="button" onClick={() => act.mutate(() => api('DELETE', `/messages/${m.id}`))} className={`${MENU_ITEM} text-brick`}><Trash2 aria-hidden className="size-5" />Delete</button>}
        </Menu>
      </div>
      {open === 'forward' && <ForwardWindow m={m} from={channel} team={team} onClose={close} />}
      {open === 'remind' && <RemindWindow m={m} onClose={close} />}
      {open === 'decide' && <DecideWindow team={team} text={decided} from={{ id: m.id, hidden: channel.kind !== 'public' }} onClose={close} />}
    </li>
  )
}

const OnTheWay = ({ w, name, id }: { w: Waiting; name: string; id: string }) => (
  <li className="settle mt-2 flex gap-3 px-3 py-1.5">
    <Avatar name={name} id={id} />
    <div className="min-w-0 flex-1">
      <p className="flex items-baseline gap-2"><strong className="font-extrabold">{name}</strong><span className="text-sm text-soft">{w.failed ? '' : 'Sending…'}</span></p>
      <div className={`leading-relaxed break-words ${w.failed ? '' : 'text-soft'}`}><Words text={w.body} mentions={w.mentions} /></div>
      {w.sticker && <StickerSent id={w.sticker} />}
      <Files files={w.files} />
      {w.failed && <p role="alert" className="mt-1 flex flex-wrap items-center gap-2 text-brick">Not sent. {w.failed}<Button look="quiet" onClick={() => void deliver(w)}>Try again</Button><Button look="bare" onClick={() => outbox.set(outbox.get().filter((x) => x.id !== w.id))}>Discard</Button></p>}
    </div>
  </li>
)

/** Messages that failed because the connection dropped go out by themselves once it is back. */
const useResend = () => {
  const online = connected.use()
  useEffect(() => { if (online) outbox.get().filter((w) => w.failed).forEach((w) => void deliver(w)) }, [online])
}

/** What you look at counts as read. */
function useReading(channelId: string, teamId: string, last: Message | undefined, unread: number) {
  useEffect(() => {
    if (last?.author) stoppedTyping(channelId, last.author.userId)
    const read = () => {
      if (last && document.visibilityState === 'visible') {
        void api('POST', `/channels/${channelId}/read`, { seq: last.seq }).catch(() => {})
        void api('POST', `/teams/${teamId}/notifications/read`, { channelId }).catch(() => {})
      }
    }
    read()
    document.addEventListener('visibilitychange', read)
    return () => document.removeEventListener('visibilitychange', read)
  }, [last?.id, unread, channelId, teamId])
}

function Feed({ c, team, me, pages, messages, firstNew, onThread }: {
  c: ChannelDetail; team: TeamDetail; me: { id: string; name: string }; pages: Pages; messages: Message[]; firstNew?: string; onThread: (id: string) => void
}) {
  const name = channelName(c), last = messages.at(-1)
  const waiting = outbox.use().filter((w) => w.channelId === c.id && !w.parentId && !messages.some((m) => m.id === w.id))
  const seenBy = c.kind === 'dm' && last?.author?.userId === me.id ? c.members.filter((m) => m.userId !== me.id && m.lastReadSeq >= last.seq) : []
  return (
    <>
        {/* Reversed, so the newest message stays in view and older ones load above without a jump. */}
        <div
          className="scroll-thin flex min-h-0 flex-1 flex-col-reverse overflow-y-auto overscroll-contain px-1 py-3 sm:px-3" tabIndex={0} role="group" aria-label="Messages"
          onScroll={(e) => {
            const el = e.currentTarget
            if (el.scrollHeight + el.scrollTop - el.clientHeight < 300 && pages.hasNextPage && !pages.isFetching) void pages.fetchNextPage()
          }}
        >
          <ol aria-live="polite" aria-relevant="additions">
            {pages.hasNextPage ? <li className="text-center"><Button look="bare" disabled={pages.isFetchingNextPage} onClick={() => void pages.fetchNextPage()}>{pages.isFetchingNextPage ? 'Loading…' : 'Show earlier messages'}</Button></li> : (
              <li className="px-3 pt-6 pb-4">{messages.length === 0 && <img src={puffChat} alt="" width={640} height={271} className="mb-5 w-64" />}<p className="text-3xl leading-none font-extrabold tracking-tight">{c.kind === 'dm' ? `You and ${name}` : `This is ${name}`}</p><p className="mt-2 text-soft">{c.kind === 'dm' ? 'Only the people here can read this.' : c.kind === 'private' ? 'Only people in this group can find it or read it.' : 'Everyone in the team can join and read this.'} {messages.length === 0 && 'Say hello to start it off.'}</p></li>
            )}
            {messages.map((m, i) => {
              const before = messages[i - 1]
              const newDay = !before || localDay(new Date(before.createdAt)) !== localDay(new Date(m.createdAt))
              const isNew = m.id === firstNew
              const joined = !newDay && !isNew && !before.deleted && !!m.author && before.author?.userId === m.author.userId && !m.pinned && Date.parse(m.createdAt) - Date.parse(before.createdAt) < 300_000
              return [
                newDay && <li key={`${m.id}-day`} className="mt-5 mb-1 px-3 text-center font-bold text-soft">{longDayName(localDay(new Date(m.createdAt)))}</li>,
                isNew && <li key={`${m.id}-new`} className="mt-3 flex items-center gap-3 px-3 font-extrabold text-brick"><span aria-hidden className="h-0.5 flex-1 rounded bg-coral text-deep" />New</li>,
                <Bubble key={m.id} m={m} joined={joined} channel={c} team={team} me={me.id} onThread={onThread} />,
              ]
            })}
            {waiting.map((w) => <OnTheWay key={w.id} w={w} name={me.name} id={me.id} />)}
            {seenBy.length > 0 && !waiting.length && <li className="settle px-3 pr-4 text-right text-sm text-soft">Seen{c.members.length > 2 && ` by ${list.format(seenBy.map((s) => s.name))}`}</li>}
          </ol>
        </div>
    </>
  )
}
const usePages = (channelId: string) => useInfiniteQuery(messagesQuery(channelId))
type Pages = ReturnType<typeof usePages>
const allOf = (pages: Pages) => pages.data?.pages.toReversed().flatMap((p) => p.messages) ?? []

/** The group's own conversation, next to a call in it. Nothing said here is lost when the call ends. */
export function CallChat({ channelId, teamId, onThread }: { channelId: string; teamId: string; onThread: (id: string) => void }) {
  const me = auth.useSession().data!.user
  const channel = useQuery(channelQuery(channelId)), team = useQuery(teamQuery(teamId))
  const channels = useQuery(channelsQuery(teamId))
  const pages = usePages(channelId)
  const messages = useMemo(() => allOf(pages), [pages.data])
  const [asking, setAsking] = useState(false)
  useResend()
  useReading(channelId, teamId, messages.at(-1), channels.data?.find((c) => c.id === channelId)?.unread ?? 0)
  const error = channel.error ?? pages.error ?? team.error
  if (error) return <Failed error={error} retry={() => { void channel.refetch(); void pages.refetch(); void team.refetch() }} />
  if (!channel.data || !pages.data || !team.data) return <Loading />
  const c = channel.data
  return (
    <>
      <Feed c={c} team={team.data} me={me} pages={pages} messages={messages} onThread={onThread} />
      <div className="px-2 pb-2">
        <Composer id={channelId} label={`Message ${channelName(c)}`} people={c.members.filter((m) => m.userId !== me.id)} team={team.data} uploadTo={`/channels/${channelId}/files`} extras={<button type="button" onClick={() => setAsking(true)} className={MENU_ITEM}>Ask everyone</button>} onType={() => sayTyping(channelId)} onSticker={(s) => postSticker(channelId, null, s)} onSend={(draft) => void post(channelId, null, draft)} />
      </div>
      {asking && <NewPoll channelId={channelId} onClose={() => setAsking(false)} />}
    </>
  )
}

// ---- A conversation ----
export function Conversation() {
  const { channelId = '' } = useParams()
  return <Room key={channelId} channelId={channelId} />
}

function Room({ channelId }: { channelId: string }) {
  const team = useTeam()
  const me = auth.useSession().data!.user
  const navigate = useNavigate()
  const channel = useQuery(channelQuery(channelId))
  const pages = usePages(channelId)
  const channels = useQuery(channelsQuery(team.id))
  const [thread, setThread] = useParam('thread')
  const [details, setDetails] = useState(false)
  const [making, setMaking] = useState<'poll' | 'event' | null>(null)
  const [offer, setOffer] = useState<Offer | null>(null)
  const typing = useTyping(channelId)
  useResend()

  const messages = useMemo(() => allOf(pages), [pages.data])
  const last = messages.at(-1)
  // Where the new ones started when you opened this, and it stays there while you read.
  const [unreadAtOpen] = useState(() => channels.data?.find((c) => c.id === channelId)?.unread ?? 0)
  const [firstNew, setFirstNew] = useState<string>()
  useEffect(() => {
    if (firstNew === undefined && messages.length) setFirstNew(unreadAtOpen ? messages.filter((m) => m.author?.userId !== me.id).at(-unreadAtOpen)?.id ?? '' : '')
  }, [messages, firstNew, unreadAtOpen, me.id])

  useReading(channelId, team.id, last, channels.data?.find((c) => c.id === channelId)?.unread ?? 0)

  if (channel.isPending || pages.isPending) return <Loading />
  if (!channel.data || !pages.data) {
    const error = (channel.error ?? pages.error)!
    if (error instanceof ApiError && error.status === 404) return <div className="pt-3"><Empty title="You can't open this conversation"><p>It was deleted, or you're not in it.</p><ButtonLink to={`/t/${team.id}/chat`}>See your groups</ButtonLink></Empty></div>
    return <Failed error={error} retry={() => { void channel.refetch(); void pages.refetch() }} />
  }
  const c = channel.data
  const name = channelName(c)
  const maker = team.role !== 'guest'
  const typers = c.members.filter((m) => typing.includes(m.userId)).map((m) => m.name)
  const other = c.kind === 'dm' && c.people.length === 1 ? team.members.find((m) => m.userId === c.people[0]!.userId)?.status : null
  const online = team.members.filter((m) => m.online && c.members.some((p) => p.userId === m.userId)).length

  return (
    <div className="flex h-[calc(100dvh-8.6rem-env(safe-area-inset-bottom)-var(--call,0px))] gap-3 lg:h-[calc(100dvh-1.5rem-var(--call,0px))]">
      <title>{`${name} | CollabTask`}</title>
      <section aria-label={name} className={`min-w-0 flex-1 flex-col rounded-3xl bg-panel ${thread ? 'hidden xl:flex' : 'flex'}`}>
        <header className="flex items-center gap-2 border-b border-line p-3 sm:px-5">
          <Link to={`/t/${team.id}/chat`} aria-label="All conversations" className="press grid size-11 shrink-0 place-items-center rounded-full hover:bg-mist lg:hidden"><ArrowLeft aria-hidden /></Link>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-2xl leading-tight">{c.kind === 'private' && <Lock aria-label="Private group" className="mr-1.5 inline size-5 align-[-2px]" />}{name}</h1>
            {(c.topic || other) && <p className="truncate text-soft">{c.topic || <StatusText status={other!} />}</p>}
          </div>
          <CallButton c={c} name={name} />
          <button type="button" onClick={() => setDetails(true)} aria-label={`${name} details, ${plural(c.members.length, 'person', 'people')}, ${online} online`} className="press flex min-h-11 shrink-0 items-center gap-2 rounded-full px-3 font-bold hover:bg-mist"><Users aria-hidden className="size-5" />{c.members.length}<span aria-hidden className="ml-1 flex items-center gap-1.5 font-semibold text-soft max-sm:hidden"><span className="size-2.5 rounded-full bg-[#1fae54]" />{online} online</span></button>
        </header>
        <Feed c={c} team={team} me={me} pages={pages} messages={messages} firstNew={firstNew} onThread={setThread} />
        <div className="px-2 pb-2 sm:px-4 sm:pb-4">
          <p role="status" className="h-6 truncate px-3 text-sm text-soft">{typers.length ? `${list.format(typers)} ${typers.length === 1 ? 'is' : 'are'} typing…` : ''}</p>
          {offer && maker && <PromiseOffer key={offer.messageId} offer={offer} team={team} onDone={() => setOffer(null)} />}
          <Composer
            laterTo={channelId} extras={<ExtraButtons item={MENU_ITEM} onPoll={() => setMaking('poll')} onEvent={() => setMaking('event')} />}
            id={channelId} label={`Message ${name}`} people={c.members.filter((m) => m.userId !== me.id)} team={team} addTo={c.kind === 'dm' ? undefined : c} uploadTo={`/channels/${channelId}/files`}
            onType={() => sayTyping(channelId)} onSticker={(s) => postSticker(channelId, null, s)} onSend={(draft) => void post(channelId, null, draft).then((found) => found && setOffer(found))} autoFocus={matchMedia('(pointer: fine)').matches}
          />
        </div>
      </section>
      {thread && <Thread key={thread} id={thread} channel={c} team={team} me={me} onClose={() => setThread(null)} />}
      {making === 'poll' && <NewPoll channelId={channelId} onClose={() => setMaking(null)} />}
      {making === 'event' && <NewEvent channelId={channelId} onClose={() => setMaking(null)} />}
      {details && <Details channel={c} team={team} me={me.id} onClose={() => setDetails(false)} onGone={() => navigate(`/t/${team.id}/chat`)} />}
    </div>
  )
}

function CallButton({ c, name }: { c: ChannelDetail; name: string }) {
  const mine = call.use()?.channelId === c.id
  if (mine) return null
  const start = () => void joinCall({ channelId: c.id, teamId: c.teamId, name })
  return c.inCall.length
    ? <Button look="bright" onClick={start} aria-label={`Join the call with ${list.format(c.inCall.map((p) => p.name))}`} className="shrink-0 px-4 hover:bg-lime-soft"><Phone aria-hidden className="size-5" />Join<span aria-hidden className="max-sm:hidden"> {c.inCall.length === 1 ? c.inCall[0]!.name.split(' ')[0] : `${c.inCall.length} people`}</span></Button>
    : <button type="button" aria-label={`Call ${name}`} title="Start a call" onClick={start} className="press grid size-11 shrink-0 place-items-center rounded-full hover:bg-mist"><Phone aria-hidden className="size-5" /></button>
}

function Thread({ id, channel, team, me, onClose }: { id: string; channel: ChannelDetail; team: TeamDetail; me: { id: string; name: string }; onClose: () => void }) {
  const thread = useQuery(threadQuery(id))
  const top = thread.data?.[0]
  const [offer, setOffer] = useState<Offer | null>(null)
  const waiting = outbox.use().filter((w) => w.parentId === (top?.id ?? id) && !thread.data?.some((m) => m.id === w.id))
  return (
    <section aria-label="Replies" className="flex min-w-0 flex-1 flex-col rounded-3xl bg-panel xl:max-w-md">
      <header className="flex items-center justify-between border-b border-line p-3 pl-5"><h2 className="text-2xl">Replies</h2><button type="button" aria-label="Close replies" onClick={onClose} className="press grid size-11 place-items-center rounded-full hover:bg-mist"><X aria-hidden /></button></header>
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-1 py-3 sm:px-2">
        {thread.isPending ? <Loading /> : thread.isError ? <div className="p-3"><ErrorNote>{thread.error.message}</ErrorNote></div> : (
          <ol aria-live="polite">
            {thread.data.map((m, i) => [
              <Bubble key={m.id} m={m} inThread channel={channel} team={team} me={me.id} onThread={() => {}} />,
              i === 0 && <li key="count" className="mx-3 my-2 border-b border-line pb-2 font-bold text-soft">{plural(m.replies, 'reply', 'replies')}</li>,
            ])}
            {waiting.map((w) => <OnTheWay key={w.id} w={w} name={me.name} id={me.id} />)}
          </ol>
        )}
      </div>
      {top && !top.deleted && (
        <div className="p-2 sm:p-3">
          {offer && team.role !== 'guest' && <PromiseOffer key={offer.messageId} offer={offer} team={team} onDone={() => setOffer(null)} />}
          <Composer id={`${top.id}-replies`} label="Reply" onSticker={(s) => postSticker(channel.id, top.id, s)} people={channel.members.filter((m) => m.userId !== me.id)} team={team} addTo={channel.kind === 'dm' ? undefined : channel} uploadTo={`/channels/${channel.id}/files`} onSend={(draft) => void post(channel.id, top.id, draft).then((found) => found && setOffer(found))} autoFocus={matchMedia('(pointer: fine)').matches} />
        </div>
      )}
    </section>
  )
}

function Details({ channel: c, team, me, onClose, onGone }: { channel: ChannelDetail; team: TeamDetail; me: string; onClose: () => void; onGone: () => void }) {
  const pins = useQuery(pinsQuery(c.id))
  const act = useAct()
  const maker = team.role !== 'guest'
  const group = c.kind !== 'dm'
  const outside = team.members.filter((m) => !c.members.some((p) => p.userId === m.userId))
  return (
    <Dialog title={channelName(c)} onClose={onClose} side>
      <div className="space-y-8">
        {group && team.canInvite && <ButtonLink look="bright" className="w-full" to={`/t/${team.id}/invites?group=${c.id}`}>Share this group's QR code</ButtonLink>}
        {c.canManage && (
          <form
            className="grid gap-4" onSubmit={(e) => {
              e.preventDefault()
              const data = new FormData(e.currentTarget)
              act.mutate(() => api('PATCH', `/channels/${c.id}`, { name: data.get('name'), topic: data.get('topic') }).then(() => void toast('Saved.')))
            }}
          >
            <Field label="Group name" name="name" defaultValue={c.name} required maxLength={50} />
            <Field label="What it's for" name="topic" defaultValue={c.topic} maxLength={200} />
            <Button type="submit" look="quiet" disabled={act.isPending} className="justify-self-start">Save changes</Button>
          </form>
        )}
        <MyGroup channel={c} team={team} />
        {group && <GroupPages channel={c} team={team} />}
        <section aria-labelledby="pins">
          <h3 id="pins" className="text-xl font-extrabold">Pinned messages</h3>
          {pins.data?.length ? (
            <ul className="mt-3 space-y-2">{pins.data.map((m) => <li key={m.id} className="rounded-2xl bg-mist px-4 py-3"><p className="text-sm text-soft">{authorOf(m)}, {when(m.createdAt)}</p><div className="break-words"><Words text={m.body} mentions={m.mentions} me={me} /></div><Files files={m.files} /></li>)}</ul>
          ) : <p className="mt-1 text-soft">Pin a message to keep it easy to find.</p>}
        </section>
        <section aria-labelledby="members">
          <h3 id="members" className="text-xl font-extrabold">{plural(c.members.length, 'person', 'people')}</h3>
          {group && maker && outside.length > 0 && (
            <select aria-label="Add someone" value="" onChange={(e) => { const userIds = [e.target.value]; act.mutate(() => api('POST', `/channels/${c.id}/members`, { userIds })) }} className={`${INPUT} mt-3`}>
              <option value="" disabled>Add someone from the team</option>
              {outside.map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}
            </select>
          )}
          <ul className="mt-3">
            {c.members.map((m) => {
              const online = team.members.find((p) => p.userId === m.userId)?.online
              return (
                <li key={m.userId} className="settle flex min-h-14 items-center gap-3">
                  <Avatar name={m.name} id={m.userId} online={online} /><span className="min-w-0 flex-1 font-semibold break-words">{m.name}{m.userId === me && ' (you)'}</span><span className="text-sm text-soft">{online ? 'Online' : ''}</span>
                  {group && !c.isDefault && c.canManage && m.userId !== me && <Button look="bare" aria-label={`Remove ${m.name} from ${c.name}`} onClick={() => act.mutate(() => api('DELETE', `/channels/${c.id}/members/${m.userId}`))}><X aria-hidden className="size-5" /></Button>}
                </li>
              )
            })}
          </ul>
        </section>
        {group && !c.isDefault && (
          <div className="flex flex-wrap gap-2 border-t border-line pt-6">
            <Button look="quiet" onClick={() => act.mutate(() => api('DELETE', `/channels/${c.id}/members/${me}`), { onSuccess: onGone })}>Leave group</Button>
            {c.canManage && <ConfirmButton look="danger" title={`Delete ${c.name}?`} detail="Every message and file in it goes, for everyone. It can't be undone." action="Delete group" onConfirm={() => act.mutate(() => api('DELETE', `/channels/${c.id}`), { onSuccess: onGone })}>Delete group</ConfirmButton>}
          </div>
        )}
      </div>
    </Dialog>
  )
}

function GroupPages({ channel: c, team }: { channel: ChannelDetail; team: TeamDetail }) {
  const pages = useQuery(pagesQuery(team.id)).data?.filter((p) => p.place.id === c.id) ?? []
  const [making, setMaking] = useState(false)
  if (!pages.length && team.role === 'guest') return null
  return (
    <section aria-label="Pages">
      <div className="flex items-center justify-between gap-3"><h3 className="text-xl font-extrabold">Pages</h3>{team.role !== 'guest' && <Button look="bare" onClick={() => setMaking(true)}><Plus aria-hidden className="size-5" />New page</Button>}</div>
      {pages.length ? <ul className="mt-1">{pages.map((p) => <li key={p.id}><Link to={`/t/${team.id}/pages/${p.id}`} className="flex min-h-12 items-center gap-3 rounded-2xl px-2 font-semibold hover:bg-mist"><NotebookText aria-hidden className="size-5 shrink-0" /><span className="min-w-0 flex-1 truncate">{p.title}</span><span className="text-sm text-soft">{when(p.editedAt)}</span></Link></li>)}</ul> : <p className="mt-1 text-soft">Notes the whole group can write in.</p>}
      {making && <NewPage team={team} place={`g:${c.id}`} onClose={() => setMaking(false)} />}
    </section>
  )
}

// ---- All conversations ----
export function Chats() {
  const team = useTeam()
  const channels = useQuery(channelsQuery(team.id))
  const act = useAct()
  const navigate = useNavigate()
  const [open, setOpen] = useState<'group' | 'message' | null>(null)
  const maker = team.role !== 'guest'
  if (channels.isPending) return <Loading />
  if (!channels.data) return <Failed error={channels.error} retry={() => void channels.refetch()} />
  const mine = channels.data.filter((c) => c.joined), others = channels.data.filter((c) => !c.joined)
  const section = (title: string, rows: typeof mine) => rows.length > 0 && (
    <section className="rounded-3xl bg-panel p-3 sm:p-4">
      <h2 className="px-3 pt-2 pb-1 text-2xl">{title}</h2>
      <ul>
        {rows.map((c) => (
          <li key={c.id}>
            {c.joined ? (
              <Link to={`/t/${team.id}/chat/${c.id}`} className="flex min-h-14 items-center gap-3 rounded-2xl px-3 hover:bg-mist"><ChannelIcon channel={c} team={team} /><span className={`min-w-0 flex-1 truncate ${c.unread ? 'font-extrabold' : 'font-semibold'}`}>{channelName(c)}{c.topic && <span className="ml-2 font-medium text-soft">{c.topic}</span>}</span>{c.lastAt && <time dateTime={c.lastAt} className="shrink-0 text-sm text-soft">{when(c.lastAt)}</time>}<Count n={c.unread} label="Unread:" /></Link>
            ) : (
              <div className="flex min-h-14 items-center gap-3 rounded-2xl px-3"><Hash aria-hidden className="size-5 shrink-0" /><span className="min-w-0 flex-1 truncate font-semibold">{c.name}{c.topic && <span className="ml-2 font-medium text-soft">{c.topic}</span>}</span><Button look="quiet" aria-label={`Join ${c.name}`} disabled={act.isPending} onClick={() => act.mutate(() => api('POST', `/channels/${c.id}/join`), { onSuccess: () => navigate(`/t/${team.id}/chat/${c.id}`) })}>Join</Button></div>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
  return (
    <Page title="Chat" action={<div className="flex flex-wrap gap-2"><Button look="quiet" onClick={() => setOpen('message')}>New message</Button>{maker && <Button onClick={() => setOpen('group')}><Plus aria-hidden className="size-5" />New group</Button>}</div>}>
      <div className="grid grid-cols-1 gap-3">
        {section('Your groups', mine.filter((c) => c.kind !== 'dm'))}
        {section('Direct messages', mine.filter((c) => c.kind === 'dm'))}
        {section('Groups you can join', others)}
        {!channels.data.length && <Empty art="chat" title="No conversations yet"><p>Someone in the team can add you to a group, or you can message them.</p></Empty>}
      </div>
      {open === 'group' && <NewGroup team={team} onClose={() => setOpen(null)} />}
      {open === 'message' && <NewMessage team={team} onClose={() => setOpen(null)} />}
    </Page>
  )
}

export function NewGroup({ team, onClose }: { team: TeamDetail; onClose: () => void }) {
  const navigate = useNavigate()
  const me = auth.useSession().data?.user.id
  const [error, setError] = useState('')
  const act = useAct<{ id: string }>()
  return (
    <Dialog title="New group" onClose={onClose}>
      <form
        className="space-y-5" onSubmit={(e) => {
          e.preventDefault()
          const data = new FormData(e.currentTarget)
          api<{ id: string }>('POST', `/teams/${team.id}/channels`, { name: data.get('name'), topic: data.get('topic'), private: data.get('private') === 'on', userIds: data.getAll('people') })
            .then(({ id }) => { onClose(); navigate(`/t/${team.id}/chat/${id}`) }, (problem) => setError(problem.message))
        }}
      >
        <Field label="Group name" name="name" required maxLength={50} hint="A project, a topic, or a trip." />
        <Field label="What it's for (optional)" name="topic" maxLength={200} />
        {team.members.length > 1 && (
          <fieldset><legend className="mb-1.5 font-bold">Add people</legend>
            <div className="scroll-thin max-h-56 overflow-y-auto rounded-2xl ring-1 ring-line">
              {team.members.filter((m) => m.userId !== me).map((m) => <label key={m.userId} className="flex min-h-12 cursor-pointer items-center gap-3 px-3 font-semibold hover:bg-mist"><input type="checkbox" name="people" value={m.userId} className="size-5" /><Avatar name={m.name} id={m.userId} className="size-8 text-xs" />{m.name}</label>)}
            </div>
          </fieldset>
        )}
        <label className="flex min-h-11 cursor-pointer items-start gap-3"><input type="checkbox" name="private" className="mt-0.5 size-5 shrink-0" /><span><strong>Private</strong><br /><span className="text-soft">Only people you add, or who scan its QR code, can find it.</span></span></label>
        <ErrorNote>{error}</ErrorNote>
        <Button type="submit" disabled={act.isPending} className="w-full">Create group</Button>
      </form>
    </Dialog>
  )
}

export const openDirect = async (teamId: string, userIds: string[]) => `/t/${teamId}/chat/${(await api<{ id: string }>('POST', `/teams/${teamId}/direct`, { userIds })).id}`

export function NewMessage({ team, onClose }: { team: TeamDetail; onClose: () => void }) {
  const navigate = useNavigate()
  const me = auth.useSession().data?.user.id
  const act = useAct<string>()
  const [picked, setPicked] = useState<string[]>([])
  const others = team.members.filter((m) => m.userId !== me)
  return (
    <Dialog title="New message" onClose={onClose}>
      {others.length ? (
        <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); act.mutate(() => openDirect(team.id, picked), { onSuccess: (to) => { onClose(); navigate(to) } }) }}>
          <fieldset><legend className="mb-2 text-soft">Pick one person, or up to 8.</legend>
            {others.map((m) => <label key={m.userId} className="flex min-h-14 cursor-pointer items-center gap-3 rounded-2xl px-2 font-semibold hover:bg-mist"><input type="checkbox" checked={picked.includes(m.userId)} disabled={picked.length >= 8 && !picked.includes(m.userId)} onChange={(e) => setPicked(e.target.checked ? [...picked, m.userId] : picked.filter((p) => p !== m.userId))} className="size-5" /><Avatar name={m.name} id={m.userId} online={m.online} />{m.name}</label>)}
          </fieldset>
          <Button type="submit" disabled={!picked.length || act.isPending} className="w-full">Start talking</Button>
        </form>
      ) : <div className="space-y-4"><p>It's just you in {team.name} so far.</p>{team.canInvite && <ButtonLink to={`/t/${team.id}/invites`} onClick={onClose}>Invite people</ButtonLink>}</div>}
    </Dialog>
  )
}
