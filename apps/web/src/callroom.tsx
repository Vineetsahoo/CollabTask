import { CALL_EMOJI, CALL_LOOKS, LOOKS, type CallLook, type CallMoment } from '@collabtask/shared'
import { useQuery } from '@tanstack/react-query'
import { Camera, Check, Dices, Expand, Hand, Hourglass, Link2, MessageCircle, MicOff, Minimize2, MoreHorizontal, PanelRight, PenLine, Pin, PinOff, Play, Plus, Send, Settings2, Share2, Shuffle, SmilePlus, SquareCheckBig, Vote, Wind, X } from 'lucide-react'
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { toast } from 'sonner'
import { auth, teamQuery } from './api.ts'
import { BalloonArt, LOOK_COLORS } from './art.tsx'
import puffChat from './assets/puff/chat.webp'
import { board, canShareScreen, moments, mute, myLevel, prefs, roomElement, roomOpen, setPrefs, show, speaking, switchCamera, switchMic, together, type Call } from './call.ts'
import { Controls, Leave, Media, Round, whoIsHere } from './callbar.tsx'
import { newTask } from './state.ts'
import { Avatar, Button, Dialog, Glide, INPUT, Loading, Menu, MENU_ITEM } from './ui.tsx'

const CallChat = lazy(async () => ({ default: (await import('./pages/chat.tsx')).CallChat }))
const Whiteboard = lazy(async () => ({ default: (await import('./callboard.tsx')).Whiteboard }))
const NewPoll = lazy(async () => ({ default: (await import('./pages/talk.tsx')).NewPoll }))

// ---- How a camera can look ----
const LOOK_NAMES: Record<CallLook, string> = { none: 'As it is', golden: 'Golden hour', cool: 'Cool', bright: 'Bright', grey: 'Black and white', film: 'Old film' }
const LOOK_CSS: Record<CallLook, string> = { none: 'none', golden: 'sepia(.35) saturate(1.35) hue-rotate(-8deg) brightness(1.04)', cool: 'saturate(1.1) hue-rotate(12deg) brightness(1.06)', bright: 'brightness(1.2) contrast(1.04)', grey: 'grayscale(1) contrast(1.08)', film: 'contrast(1.12) saturate(.75) sepia(.22)' }

interface Tile { id: string; userId: string; name: string; /** Their own name, also where it says You. */ full: string; muted: boolean; showing: 'camera' | 'screen' | null; stream: MediaStream | null; note: string; hand: number | null; look: CallLook; mirror: boolean }
const toneOf = (id: string) => LOOKS[[...id].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) >>> 0, 7) % LOOKS.length]!

const time = (ms: number) => { const s = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(s / 3600); return `${h ? `${h}:` : ''}${h ? String(Math.floor(s / 60) % 60).padStart(2, '0') : Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }
/** Redraws once a second, for clocks. */
function useSeconds() { const [, tick] = useState(0); useEffect(() => { const every = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(every) }, []) }
/** What is left on the shared timer, by the server's clock. */
const left = (c: Call) => (c.room?.timer ? c.room.timer.endsAt - Date.now() - c.ahead : 0)

function chime() {
  const sound = new AudioContext(), at = sound.currentTime
  ;[523, 659, 784].forEach((note, i) => {
    const voice = sound.createOscillator(), loud = sound.createGain()
    voice.frequency.value = note
    loud.gain.setValueAtTime(0, at + i * 0.18)
    loud.gain.linearRampToValueAtTime(0.12, at + i * 0.18 + 0.02)
    loud.gain.exponentialRampToValueAtTime(0.0001, at + i * 0.18 + 0.7)
    voice.connect(loud).connect(sound.destination)
    voice.start(at + i * 0.18)
    voice.stop(at + i * 0.18 + 0.75)
  })
  setTimeout(() => void sound.close(), 1600)
}
function TimeUp({ c }: { c: Call }) {
  const ends = c.room?.timer?.endsAt
  useEffect(() => {
    if (!ends) return
    const wait = ends - Date.now() - c.ahead
    if (wait <= 0) return
    const done = setTimeout(() => { chime(); toast("Time's up. Take a breath.") }, wait)
    return () => clearTimeout(done)
  }, [ends])
  return null
}

// ---- The room ----
export function CallRoom({ c }: { c: Call }) {
  const ref = useRef<HTMLDialogElement>(null)
  const me = auth.useSession().data!.user
  const my = prefs.use()
  const wide = matchMedia('(min-width: 64rem)').matches
  const [side, setSide] = useState<'chat' | 'together' | null>(wide ? 'chat' : null)
  const [drawing, setDrawing] = useState(false)
  const [pinned, setPinned] = useState<string | null>(null)
  const [settings, setSettings] = useState(false)
  const navigate = useNavigate()
  const holding = useRef(false)
  useLayoutEffect(() => { ref.current?.showModal(); ref.current?.focus(); roomElement.set(ref.current); return () => roomElement.set(null) }, [])

  const tiles: Tile[] = [
    ...c.peers.map((p) => ({ id: p.id, userId: p.userId, name: p.name, full: p.name, muted: p.muted, showing: p.showing, stream: p.stream, hand: p.hand, look: p.look ?? 'none', mirror: false, note: p.link === 'lost' ? "Can't connect. One of your networks blocks calls." : p.link === 'joining' ? 'Connecting…' : '' })),
    { id: 'me', userId: me.id, name: 'You', full: me.name, muted: c.muted, showing: c.showing, stream: c.mine, hand: c.hand, look: my.look, mirror: my.mirror, note: '' },
  ]
  const hands = tiles.filter((t) => t.hand).sort((a, b) => a.hand! - b.hand!)
  const raise = () => void together({ do: 'hand', up: !c.hand })
  const picture = () => void snapshot(ref.current!, tiles).then((ok) => ok && together({ do: 'picture' }), (error) => toast(error.message))
  const toThread = (id: string) => { roomOpen.set(false); navigate(`/t/${c.teamId}/chat/${c.channelId}?thread=${id}`) }
  const openBoard = () => { setDrawing(true); if (!wide) setSide(null); if (!drawing) void together({ do: 'open-board' }) }

  // Held down to talk, like a walkie-talkie. Letting go anywhere turns it off again.
  const letGo = () => { if (holding.current) { holding.current = false; mute(true) } }
  useEffect(() => { addEventListener('blur', letGo); return () => { removeEventListener('blur', letGo); letGo() } }, [])
  const onKey = (e: KeyboardEvent) => {
    const from = e.target as HTMLElement
    if (!my.keys || e.ctrlKey || e.metaKey || e.altKey || from.closest('dialog') !== ref.current || from.closest('input, textarea, select, [contenteditable]')) return
    const key = e.key.toLowerCase()
    if (key === 't') { if (!e.repeat && c.muted) { holding.current = true; mute(false) } return }
    if (e.repeat) return
    const run: Record<string, () => void> = {
      m: () => mute(!c.muted), c: () => void show(c.showing === 'camera' ? null : 'camera'), s: () => { if (canShareScreen()) void show(c.showing === 'screen' ? null : 'screen') },
      h: raise, w: () => (drawing ? setDrawing(false) : openBoard()), f: () => setPrefs({ floating: !my.floating }), p: () => setSide(side ? null : 'chat'), '?': () => setSettings(true),
    }
    if (run[key]) { e.preventDefault(); run[key]() }
  }
  return (
    <dialog
      ref={ref} tabIndex={-1} aria-label={`Call in ${c.name}`} onClose={(e) => { if (e.target === ref.current) roomOpen.set(false) }} onKeyDown={onKey} onKeyUp={(e) => { if (e.key.toLowerCase() === 't') letGo() }}
      className="m-0 h-dvh max-h-none w-screen max-w-none overflow-hidden bg-deep text-white outline-none"
    >
      <div className="sky sky-wide on-sky flex h-full flex-col gap-3 p-2.5 sm:p-4">
        <header className="flex items-center gap-2">
          <div className="room-glass flex min-w-0 items-center gap-3 rounded-full py-2 pr-4 pl-5">
            <h2 className={`truncate text-lg sm:text-xl ${left(c) > 0 ? 'max-sm:hidden' : ''}`}>{c.name}</h2>
            <p aria-live="polite" className="shrink-0 text-sm font-semibold text-white/85"><span className={c.peers.length ? '' : 'max-sm:hidden'}>{whoIsHere(c)}</span><Clock c={c} /></p>
          </div>
          <TimerPill c={c} />
          {hands.length > 0 && <p className="settle flex min-w-0 items-center gap-2 rounded-full bg-lime px-4 py-2 font-bold text-deep max-md:hidden"><Hand aria-hidden className="size-5 shrink-0" /><span className="truncate">{hands.map((t) => t.name).join(', then ')}</span></p>}
          <div className="ml-auto flex gap-1.5">
            <span className="contents max-md:hidden">
              <Round aria-label={my.floating ? 'Show as a grid' : 'Show everyone afloat'} on={my.floating} className="room-glass" onClick={() => setPrefs({ floating: !my.floating })}><Wind aria-hidden className="size-5" /></Round>
              <Round aria-label="Take a picture of the call" className="room-glass" onClick={picture}><Camera aria-hidden className="size-5" /></Round>
              <Round aria-label="Copy the link to this call" className="room-glass" onClick={() => void copyLink(c)}><Link2 aria-hidden className="size-5" /></Round>
            </span>
            <Menu label="More for this call" className="press room-glass grid size-11 shrink-0 place-items-center rounded-full md:hidden" button={<MoreHorizontal aria-hidden className="size-5" />}>
              <button type="button" onClick={() => setPrefs({ floating: !my.floating })} className={MENU_ITEM}><Wind aria-hidden className="size-5" />{my.floating ? 'Show as a grid' : 'Show everyone afloat'}</button>
              <button type="button" onClick={picture} className={MENU_ITEM}><Camera aria-hidden className="size-5" />Take a picture</button>
              <button type="button" onClick={() => void copyLink(c)} className={MENU_ITEM}><Link2 aria-hidden className="size-5" />Copy the link</button>
              <button type="button" onClick={() => setSettings(true)} className={MENU_ITEM}><Settings2 aria-hidden className="size-5" />Call settings</button>
            </Menu>
            <Round aria-label="Make the call small" className="room-glass" onClick={() => ref.current?.close()}><Minimize2 aria-hidden className="size-5" /></Round>
          </div>
        </header>

        <div className="relative flex min-h-0 flex-1 gap-3">
          <Stage c={c} tiles={tiles} floating={my.floating} pinned={pinned} setPinned={setPinned} board={drawing && <Suspense fallback={<div className="flex-1" />}><Whiteboard channelId={c.channelId} me={me.id} onClose={() => setDrawing(false)} /></Suspense>} />
          {side && (
            <aside aria-label="Beside the call" className="room-side off-sky absolute inset-x-0 bottom-0 z-10 flex h-[82%] flex-col overflow-hidden rounded-4xl bg-panel text-ink shadow-(--lift) lg:static lg:h-auto lg:w-[24rem] lg:shrink-0">
              <div className="flex items-center gap-1 p-2">
                <div role="tablist" aria-label="Beside the call" className="relative isolate flex flex-1 gap-1 rounded-full bg-haze p-1"><Glide className="rounded-full bg-panel" on="[aria-selected=true]" />
                  {([['chat', 'Chat', MessageCircle], ['together', 'Together', Shuffle]] as const).map(([id, name, Icon]) => <button key={id} type="button" role="tab" aria-selected={side === id} onClick={() => setSide(id)} className="press flex min-h-10 flex-1 items-center justify-center gap-2 rounded-full font-bold text-ink-soft aria-selected:text-ink"><Icon aria-hidden className="size-4.5" />{name}</button>)}
                </div>
                <button type="button" aria-label="Close the panel" onClick={() => setSide(null)} className="press grid size-11 shrink-0 place-items-center rounded-full hover:bg-mist"><X aria-hidden className="size-5" /></button>
              </div>
              {side === 'chat' ? <Suspense fallback={<Loading />}><CallChat channelId={c.channelId} teamId={c.teamId} onThread={toThread} /></Suspense> : <Together c={c} me={me.id} onBoard={openBoard} />}
            </aside>
          )}
        </div>

        <div role="toolbar" aria-label="Call controls" className="room-glass mx-auto flex max-w-full items-center gap-1 rounded-full p-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))] sm:gap-2 sm:p-2">
          <Controls c={c} />
          <span aria-hidden className="h-7 w-px bg-white/25 max-sm:hidden" />
          <Menu label="React" className="press grid size-11 shrink-0 place-items-center rounded-full bg-white/15 hover:bg-white/25" button={<SmilePlus aria-hidden className="size-5" />}>
            <div className="flex">{CALL_EMOJI.map((emoji) => <button key={emoji} type="button" aria-label={`React with ${emoji}`} onClick={() => void together({ do: 'emoji', emoji })} className="press grid size-11 place-items-center rounded-full text-2xl hover:bg-mist">{emoji}</button>)}</div>
          </Menu>
          <Round aria-label={c.hand ? 'Put your hand down' : 'Raise your hand'} on={!!c.hand} onClick={raise}><Hand aria-hidden className="size-5" /></Round>
          <Round aria-label={drawing ? 'Close the whiteboard' : 'Open the whiteboard'} on={drawing} className="max-sm:hidden" onClick={() => (drawing ? setDrawing(false) : openBoard())}><PenLine aria-hidden className="size-5" /></Round>
          <Round aria-label={side ? 'Hide chat and activities' : 'Show chat and activities'} on={!!side} onClick={() => setSide(side ? null : 'chat')}><PanelRight aria-hidden className="size-5" /></Round>
          <Round aria-label="Call settings" className="max-sm:hidden" onClick={() => setSettings(true)}><Settings2 aria-hidden className="size-5" /></Round>
          <Leave />
        </div>
      </div>
      <Happening c={c} me={me.id} onBoard={() => setDrawing(true)} drawing={drawing} />
      <TimeUp c={c} />
      {settings && <CallSettings c={c} onClose={() => setSettings(false)} />}
    </dialog>
  )
}

const linkTo = (c: Call) => `${location.origin}/t/${c.teamId}/chat/${c.channelId}`
async function copyLink(c: Call) {
  try { await navigator.clipboard.writeText(linkTo(c)); toast('Link copied. It opens for people who are in this group.') } catch { toast(linkTo(c)) }
}
function Clock({ c }: { c: Call }) {
  useSeconds()
  return c.room && <span className="tabular-nums">{c.peers.length ? ', ' : <span className="max-sm:hidden">, </span>}{time(Date.now() + c.ahead - c.room.startedAt)}</span>
}
function TimerPill({ c }: { c: Call }) {
  useSeconds()
  const rest = left(c)
  return rest > 0 && <p className="settle flex shrink-0 items-center gap-2 rounded-full bg-lime px-4 py-2 font-extrabold text-deep tabular-nums"><Hourglass aria-hidden className="size-4" /><span className="sr-only">Time left: </span>{time(rest)}</p>
}

// ---- Who you see ----
const Picture = ({ t, cover }: { t: Tile; cover?: boolean }) => (
  <Media stream={t.stream!} className={`${t.showing === 'screen' && !cover ? 'object-contain' : 'object-cover'} ${t.mirror && t.showing === 'camera' ? '-scale-x-100' : ''}`} style={{ filter: t.showing === 'camera' ? LOOK_CSS[t.look] : undefined }} />
)
const Name = ({ t }: { t: Tile }) => (
  <p className="room-glass absolute bottom-2 left-2 z-1 flex max-w-[calc(100%-1rem)] items-center gap-2 rounded-full px-3 py-1 text-sm font-semibold sm:text-base">
    {t.hand && <Hand aria-label="Hand raised" className="settle size-4 shrink-0 text-lime" />}{t.muted && <MicOff aria-label="Microphone off" className="size-4 shrink-0" />}<span className="truncate">{t.name}{t.note && `. ${t.note}`}</span>
  </p>
)

function Stage({ c, tiles, floating, pinned, setPinned, board }: { c: Call; tiles: Tile[]; floating: boolean; pinned: string | null; setPinned: (id: string | null) => void; board: ReactNode }) {
  const talking = speaking.use()
  // One thing gets the room: the whiteboard, then whoever you pinned, then a shared screen.
  const main = board ? undefined : tiles.find((t) => t.id === pinned) ?? tiles.find((t) => t.showing === 'screen' && t.id !== 'me')
  const rest = tiles.filter((t) => t !== main), strip = !!board || !!main
  const alone = c.status === 'on' && !c.peers.length

  const seat = (t: Tile, className = '') => (
    <li key={t.id} aria-label={t.name} data-seat={t.id} data-talking={talking.has(t.id) || undefined} className={`seat settle group ${className}`}>
      {t.showing && t.stream ? <Picture t={t} /> : <span className="flyer"><BalloonArt look={toneOf(t.userId)} /><Avatar name={t.full} id={t.userId} className="face" /></span>}
      <Name t={t} />
      <span className="absolute top-2 right-2 z-1 flex gap-1.5 transition-opacity pointer-fine:opacity-0 pointer-fine:group-focus-within:opacity-100 pointer-fine:group-hover:opacity-100">
        {document.fullscreenEnabled && t.showing && !className && <Round aria-label={`Show ${t.name} on the full screen`} className="room-glass" onClick={(e) => void e.currentTarget.closest('li')!.requestFullscreen().catch(() => toast("Your browser didn't allow the full screen."))}><Expand aria-hidden className="size-5" /></Round>}
        {(tiles.length > 1 || pinned) && !board && <Round aria-label={pinned === t.id ? `Unpin ${t.name}` : `Pin ${t.name}`} on={pinned === t.id} className={pinned === t.id ? '' : 'room-glass'} onClick={() => setPinned(pinned === t.id ? null : t.id)}>{pinned === t.id ? <PinOff aria-hidden className="size-5" /> : <Pin aria-hidden className="size-5" />}</Round>}
      </span>
    </li>
  )
  if (floating && !strip) return <Afloat tiles={tiles} talking={talking} waiting={alone && <Waiting c={c} />} />
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
      {board}
      {main && <ul className="grid min-h-0 flex-1">{seat(main)}</ul>}
      <ul className={strip ? 'scroll-thin flex h-24 shrink-0 justify-center-safe gap-3 overflow-x-auto sm:h-32' : `grid min-h-0 flex-1 auto-rows-fr gap-3 ${rest.length > 1 || alone ? 'sm:grid-cols-2' : ''} ${rest.length > 4 ? 'max-sm:grid-cols-2 lg:grid-cols-3' : ''}`}>
        {rest.map((t) => seat(t, strip ? 'aspect-video h-full shrink-0' : ''))}
        {alone && !strip && <li className="seat settle"><Waiting c={c} /></li>}
      </ul>
    </div>
  )
}

const Waiting = ({ c }: { c: Call }) => (
  <div className="grid justify-items-center gap-4 p-5 text-center">
    <img src={puffChat} alt="" width={640} height={271} className="float w-52 [@container(height<20rem)]:hidden" />
    <div><p className="text-2xl font-extrabold tracking-tight">Nobody else yet</p><p className="mt-1 max-w-xs text-white/85">Send the link. It works for people who are in {c.name}.</p></div>
    <div className="flex flex-wrap justify-center gap-2">
      <Button look="bright" onClick={() => void copyLink(c)}><Link2 aria-hidden className="size-5" />Copy the link</Button>
      {'share' in navigator && <Button look="glass" onClick={() => void navigator.share({ title: `Call in ${c.name}`, url: linkTo(c) }).catch(() => {})}><Share2 aria-hidden className="size-5" />Share</Button>}
    </div>
  </div>
)

/** Where people hang, by how many there are: across, down, and how near. */
const PLACES: [number, number, number][][] = [
  [[50, 50, 60]], [[31, 52, 20], [69, 46, 40]], [[20, 54, -40], [50, 44, 60], [80, 54, -40]],
  [[17, 34, -60], [40, 60, 40], [62, 36, -20], [84, 60, 20]], [[14, 36, -80], [32, 66, 20], [50, 34, 40], [68, 66, 20], [86, 36, -80]],
  [[14, 30, -90], [31, 66, 0], [47, 30, 20], [62, 68, 20], [77, 30, -30], [90, 66, -90]],
]
function Afloat({ tiles, talking, waiting }: { tiles: Tile[]; talking: ReadonlySet<string>; waiting: ReactNode }) {
  const scene = useRef<HTMLDivElement>(null)
  const small = tiles.length > 3 ? 0.62 : tiles.length > 2 ? 0.8 : 1
  return (
    <div
      ref={scene} className="afloat min-w-0 flex-1"
      onPointerMove={(e) => { const b = e.currentTarget.getBoundingClientRect(); scene.current!.style.setProperty('--rx', String(((e.clientX - b.left) / b.width - 0.5) * 14)); scene.current!.style.setProperty('--ry', String(-((e.clientY - b.top) / b.height - 0.5) * 8)) }}
      onPointerLeave={() => { scene.current!.style.setProperty('--rx', '0'); scene.current!.style.setProperty('--ry', '0') }}
    >
      <ul>
        {tiles.map((t, i) => {
          const [x, y, z] = PLACES[tiles.length - 1]?.[i] ?? [50, 50, 0], tone = LOOK_COLORS[toneOf(t.userId)]
          return (
            <li key={t.id} aria-label={t.name} data-seat={t.id} data-talking={talking.has(t.id) || undefined} style={{ '--x': `${waiting ? 28 : x}%`, '--y': `${y}%`, '--z': `${z}px`, '--tone': tone, width: `min(${34 * small}cqw, ${58 * small}cqh)` } as CSSProperties}>
              <div className="bob">
                <div className="orb">{t.showing && t.stream ? <Picture t={t} cover /> : <Avatar name={t.full} id={t.userId} className="size-[56%]! text-3xl" />}</div>
                <div className="knot" /><div className="string" />
              </div>
              <div className="relative h-9"><p className="room-glass absolute top-0 left-1/2 flex max-w-[16rem] -translate-x-1/2 items-center gap-2 rounded-full px-3 py-1 font-semibold whitespace-nowrap">{t.hand && <Hand aria-label="Hand raised" className="size-4 text-lime" />}{t.muted && <MicOff aria-label="Microphone off" className="size-4" />}{t.name}</p></div>
            </li>
          )
        })}
      </ul>
      {waiting && <div className="absolute inset-y-0 right-0 grid w-1/2 place-items-center">{waiting}</div>}
    </div>
  )
}

/** Everyone who can be seen right now, in one picture, saved on your device only. */
async function snapshot(room: HTMLElement, tiles: Tile[]) {
  const width = 640, height = 360, columns = tiles.length > 4 ? 3 : tiles.length > 1 ? 2 : 1, rows = Math.ceil(tiles.length / columns)
  const canvas = Object.assign(document.createElement('canvas'), { width: columns * (width + 16) + 16, height: rows * (height + 16) + 16 }), g = canvas.getContext('2d')!
  g.fillStyle = '#0a1230'
  g.fillRect(0, 0, canvas.width, canvas.height)
  tiles.forEach((t, i) => {
    const x = 16 + (i % columns) * (width + 16), y = 16 + Math.floor(i / columns) * (height + 16)
    g.save()
    g.beginPath(); g.roundRect(x, y, width, height, 28); g.clip()
    g.fillStyle = LOOK_COLORS[toneOf(t.userId)]
    g.fillRect(x, y, width, height)
    const video = room.querySelector<HTMLVideoElement>(`[data-seat="${t.id}"] video`), face = room.querySelector<HTMLImageElement>(`[data-seat="${t.id}"] .rounded-full img`)
    if (video?.videoWidth) {
      const scale = (t.showing === 'screen' ? Math.min : Math.max)(width / video.videoWidth, height / video.videoHeight), w = video.videoWidth * scale, h = video.videoHeight * scale
      g.filter = t.showing === 'camera' ? LOOK_CSS[t.look] : 'none'
      g.drawImage(video, x + (width - w) / 2, y + (height - h) / 2, w, h)
      g.filter = 'none'
    } else if (face?.complete && face.naturalWidth) g.drawImage(face, x + width / 2 - 100, y + height / 2 - 110, 200, 200)
    const name = t.full
    g.font = '700 24px "Archivo Variable", system-ui, sans-serif'
    g.fillStyle = '#0a1230cc'
    g.beginPath(); g.roundRect(x + 14, y + height - 54, Math.min(width - 28, g.measureText(name).width + 32), 40, 20); g.fill()
    g.fillStyle = '#fff'
    g.fillText(name, x + 30, y + height - 26, width - 60)
    g.restore()
  })
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'))
  if (!blob) throw new Error("The picture couldn't be made. Try again.")
  const link = document.createElement('a'), url = URL.createObjectURL(blob)
  link.href = url
  link.download = 'CollabTask call.png'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
  return true
}

// ---- What just happened ----
const DOTS: Record<number, number[]> = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] }
const Die = ({ value }: { value: number }) => (
  <span aria-hidden className="tumble grid size-24 grid-cols-3 gap-1 rounded-3xl bg-lime p-4">{Array.from({ length: 9 }, (_, i) => <span key={i} className={`rounded-full ${DOTS[value]!.includes(i) ? 'bg-deep' : ''}`} />)}</span>
)
const say = (m: CallMoment) => (m.kind === 'dice' ? `${m.name} rolled ${m.value}` : m.kind === 'pick' ? `It's ${m.picked}` : '')
function Happening({ c, me, onBoard, drawing }: { c: Call; me: string; onBoard: () => void; drawing: boolean }) {
  const all = moments.use(), told = useRef(new Set<string>())
  useEffect(() => {
    for (const m of all) {
      if (told.current.has(m.key)) continue
      told.current.add(m.key)
      if (m.kind === 'picture') toast(`${m.name} took a picture of the call`)
      if (m.kind === 'board' && !drawing) toast(`${m.name} opened the whiteboard`, { duration: 10_000, action: { label: 'Look', onClick: onBoard } })
    }
  }, [all])
  const big = all.findLast((m) => m.kind === 'dice' || m.kind === 'pick')
  return (
    <>
      <div aria-hidden className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
        {all.map((m) => m.kind === 'emoji' && <span key={m.key} className="rise-up grid justify-items-center" style={{ '--x': `${8 + (parseInt(m.key.slice(0, 4), 16) % 50)}%` }}><span className="text-6xl">{m.emoji}</span><span className="room-glass rounded-full px-3 py-0.5 text-sm font-semibold">{m.id === c.you ? 'You' : m.name}</span></span>)}
      </div>
      <div role="status" className="pointer-events-none absolute inset-x-0 top-20 z-20 grid justify-items-center">
        {big && (
          <div key={big.key} className="settle flex max-w-[min(26rem,90vw)] items-center gap-5 rounded-4xl bg-panel p-6 pr-8 text-ink shadow-(--lift)">
            {big.kind === 'dice' ? <Die value={big.value} /> : <Avatar name={big.kind === 'pick' ? big.picked : ''} id={big.kind === 'pick' ? (big.id === c.you ? me : c.peers.find((p) => p.id === big.id)?.userId) : null} className="tumble size-24 text-3xl" />}
            <p><strong className="block text-3xl leading-tight tracking-tight break-words">{say(big)}</strong>{big.kind === 'pick' && <span className="text-soft">Picked at random for {big.name}</span>}</p>
          </div>
        )}
      </div>
    </>
  )
}

// ---- Things to do together ----
const Part = ({ title, about, children }: { title: string; about?: string; children: ReactNode }) => (
  <section aria-label={title} className="border-t border-line px-4 py-5 first:border-0 first:pt-2"><h3 className="text-xl font-extrabold tracking-tight">{title}</h3>{about && <p className="mt-0.5 text-soft">{about}</p>}<div className="mt-3">{children}</div></section>
)
function Together({ c, me, onBoard }: { c: Call; me: string; onBoard: () => void }) {
  const [asking, setAsking] = useState(false)
  const drawn = board.use().length > 0
  const old = c.status === 'on' && !c.room
  if (old) return <p className="p-5 text-soft">CollabTask is being updated. These come back in a few minutes.</p>
  return (
    <div className="scroll-thin min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <div className="steps">
        <div className="px-4 pt-2 pb-5">
          <button type="button" onClick={onBoard} className="press flex w-full items-center gap-4 rounded-3xl bg-lime p-4 text-left text-deep hover:bg-lime-soft hover:text-ink">
            <span aria-hidden className="grid size-12 shrink-0 place-items-center rounded-2xl bg-white/70 text-deep"><PenLine className="size-6" /></span>
            <span><strong className="block text-lg leading-tight">{drawn ? 'Back to the whiteboard' : 'Open the whiteboard'}</strong><span>Everyone draws on the same sheet</span></span>
          </button>
        </div>
        <Notes c={c} />
        <FocusTimer c={c} />
        <Part title="Decide something">
          <div className="grid grid-cols-3 gap-2">
            {([['Roll a dice', Dices, () => void together({ do: 'dice' })], ['Pick someone', Shuffle, () => void together({ do: 'pick' })], ['Ask everyone', Vote, () => setAsking(true)]] as const).map(([name, Icon, run]) => <button key={name} type="button" onClick={run} className="press grid min-h-22 place-items-center content-center gap-2 rounded-3xl bg-mist px-1 text-center font-bold leading-tight hover:bg-haze"><Icon aria-hidden className="size-6" />{name}</button>)}
          </div>
          <p className="mt-2 text-sm text-soft">A question goes in the chat, so people can answer later too.</p>
        </Part>
        <Game c={c} me={me} />
      </div>
      {asking && <Suspense><NewPoll channelId={c.channelId} onClose={() => setAsking(false)} /></Suspense>}
    </div>
  )
}

function Notes({ c }: { c: Call }) {
  const notes = c.room?.notes ?? []
  const inTeam = useLocation().pathname.startsWith(`/t/${c.teamId}`)
  const guest = useQuery(teamQuery(c.teamId)).data?.role === 'guest'
  const [text, setText] = useState('')
  return (
    <Part title="Notes" about="When the call ends, these go to the group as a message.">
      {notes.length > 0 && (
        <ul aria-live="polite" className="mb-3 space-y-1.5">
          {notes.map((n) => (
            <li key={n.id} className="settle flex items-start gap-1 rounded-2xl bg-mist py-1.5 pr-1 pl-3.5">
              <p className="min-w-0 flex-1 py-1 leading-snug break-words">{n.text}<span className="block text-sm text-soft">{n.name}</span></p>
              {inTeam && !guest && <button type="button" aria-label={`Make a task: ${n.text}`} title="Make a task" onClick={() => newTask.set({ title: n.text.slice(0, 200) })} className="press grid size-9 shrink-0 place-items-center rounded-full hover:bg-lime hover:text-deep"><SquareCheckBig aria-hidden className="size-5" /></button>}
              <button type="button" aria-label={`Remove: ${n.text}`} title="Remove" onClick={() => void together({ do: 'unnote', id: n.id })} className="press grid size-9 shrink-0 place-items-center rounded-full hover:bg-haze"><X aria-hidden className="size-4" /></button>
            </li>
          ))}
        </ul>
      )}
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); const said = text; if (!said.trim()) return; setText(''); void together({ do: 'note', text: said }).then((ok) => { if (!ok) setText(said) }) }}>
        <input aria-label="Write a note" placeholder="Something to remember" value={text} maxLength={300} onChange={(e) => setText(e.target.value)} className={INPUT} />
        <Button type="submit" aria-label="Add note" title="Add note" className="px-3.5"><Plus aria-hidden className="size-5" /></Button>
      </form>
      {notes.length > 0 && <Button look="bare" className="mt-1 px-3" onClick={() => void together({ do: 'send-notes' }).then((ok) => ok && toast('Your notes are in the group.'))}><Send aria-hidden className="size-4" />Send them now</Button>}
    </Part>
  )
}

function FocusTimer({ c }: { c: Call }) {
  useSeconds()
  const rest = left(c), timer = c.room?.timer
  return (
    <Part title="Timer" about={rest > 0 ? undefined : 'Work quietly side by side, or keep a talk short.'}>
      {rest > 0 && timer ? (
        <div className="settle rounded-3xl bg-mist p-4">
          <div className="flex items-center justify-between gap-3"><p className="text-4xl font-extrabold tracking-tight tabular-nums">{time(rest)}</p><Button look="quiet" onClick={() => void together({ do: 'timer', minutes: null })}>Stop</Button></div>
          <div aria-hidden className="mt-3 h-2.5 overflow-clip rounded-full bg-haze"><span className="block h-full origin-left rounded-full bg-sky transition-transform duration-1000 ease-linear" style={{ transform: `scaleX(${rest / (timer.minutes * 60_000)})` }} /></div>
          <p className="mt-2 text-sm text-soft">{timer.minutes} minutes, started by {timer.name}</p>
        </div>
      ) : <div className="grid grid-cols-4 gap-2">{[5, 15, 25, 45].map((minutes) => <button key={minutes} type="button" aria-label={`Start ${minutes} minutes`} onClick={() => void together({ do: 'timer', minutes })} className="press min-h-14 rounded-2xl bg-mist leading-tight font-extrabold hover:bg-haze"><span className="block text-xl">{minutes}</span><span className="block text-sm font-semibold text-soft">min</span></button>)}</div>}
    </Part>
  )
}

const Mark = ({ is }: { is: 'x' | 'o' }) => (is === 'x'
  ? <svg aria-hidden viewBox="0 0 24 24" className="settle size-1/2 text-sky"><path d="M4 4l16 16M20 4L4 20" stroke="currentColor" strokeWidth="4.5" strokeLinecap="round" /></svg>
  : <svg aria-hidden viewBox="0 0 24 24" className="settle size-1/2 text-coral"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" strokeWidth="4.5" /></svg>)
function Game({ c, me }: { c: Call; me: string }) {
  const g = c.room?.game
  const start = () => void together({ do: 'game' })
  if (!g) return <Part title="Take a break"><Button look="quiet" onClick={start}><Play aria-hidden className="size-5" />Play noughts and crosses</Button></Part>
  const mine = me === g.cross.userId ? 'x' : me === g.nought?.userId ? 'o' : null
  const turn = g.next === 'x' ? g.cross : g.nought
  const can = !g.over && (mine ? mine === g.next : g.next === 'o' && !g.nought)
  const said = g.over ? (g.over.winner ? (g.over.winner.userId === me ? 'You won!' : `${g.over.winner.name} won`) : 'A draw') : can ? 'Your turn' : turn ? `${turn.name} is thinking` : 'Waiting for someone to answer'
  return (
    <Part title="Noughts and crosses">
      <p role="status" className="mb-3 font-bold">{said}</p>
      <div className="mx-auto grid max-w-60 grid-cols-3 gap-2">
        {g.cells.map((cell, i) => <button key={i} type="button" disabled={!!cell || !can} aria-label={`Row ${Math.floor(i / 3) + 1}, column ${(i % 3) + 1}: ${cell === 'x' ? 'cross' : cell === 'o' ? 'nought' : 'empty'}`} onClick={() => void together({ do: 'move', cell: i })} className={`press grid aspect-square place-items-center rounded-2xl ${g.over?.line.includes(i) ? 'bg-lime' : 'bg-mist enabled:hover:bg-haze'}`}>{cell && <Mark is={cell} />}</button>)}
      </div>
      <p className="mt-3 text-center text-sm text-soft">{g.cross.name} is crosses. {g.nought ? `${g.nought.name} is noughts.` : 'Whoever answers is noughts.'}</p>
      <div className="mt-2 flex justify-center gap-2">{(g.over || mine) && <Button look="quiet" onClick={start}>{g.over ? 'Play again' : 'Start over'}</Button>}{(g.over || mine) && <Button look="bare" onClick={() => void together({ do: 'end-game' })}>Put it away</Button>}</div>
    </Part>
  )
}

// ---- Settings ----
function Meter() {
  const bar = useRef<HTMLSpanElement>(null)
  useEffect(() => { const every = setInterval(() => { if (bar.current) bar.current.style.transform = `scaleX(${Math.min(1, myLevel() * 1.6)})` }, 80); return () => clearInterval(every) }, [])
  return <div aria-hidden className="mt-2 h-2.5 overflow-clip rounded-full bg-haze"><span ref={bar} className="block h-full origin-left scale-x-0 rounded-full bg-[#1fae54] transition-transform duration-100" /></div>
}
const KEYS = [['M', 'Microphone on or off'], ['T', 'Hold to talk while muted'], ['C', 'Camera on or off'], ['S', 'Share your screen'], ['H', 'Raise or lower your hand'], ['W', 'Whiteboard'], ['F', 'Grid or afloat'], ['P', 'Chat and activities'], ['?', 'These settings'], ['Esc', 'Make the call small']]
const Switch = ({ name, about, on, onChange }: { name: string; about: string; on: boolean; onChange: (on: boolean) => void }) => (
  <label className="flex cursor-pointer items-start gap-4"><span className="min-w-0 flex-1"><strong className="block">{name}</strong><span className="text-soft">{about}</span></span><input type="checkbox" role="switch" checked={on} onChange={(e) => onChange(e.target.checked)} className="switch mt-0.5" /></label>
)
function CallSettings({ c, onClose }: { c: Call; onClose: () => void }) {
  const my = prefs.use()
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  useEffect(() => {
    const look = () => void navigator.mediaDevices.enumerateDevices().then(setDevices)
    look()
    navigator.mediaDevices.addEventListener('devicechange', look)
    return () => navigator.mediaDevices.removeEventListener('devicechange', look)
  }, [c.showing])
  const pick = (kind: MediaDeviceKind, label: string, value: string, choose: (id: string) => void) => {
    const all = devices.filter((d) => d.kind === kind && d.deviceId && d.deviceId !== 'default')
    return <label className="block font-bold">{label}<select value={all.some((d) => d.deviceId === value) ? value : ''} onChange={(e) => choose(e.target.value)} className={`${INPUT} mt-1.5 font-medium`}><option value="">Chosen by your device</option>{all.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `${label} ${i + 1}`}</option>)}</select></label>
  }
  return (
    <Dialog title="Call settings" onClose={onClose} side>
      <div className="space-y-9">
        <section aria-label="Sound and camera" className="space-y-5">
          <div>{pick('audioinput', 'Microphone', my.mic, (id) => void switchMic(id))}<Meter /><p className="mt-1.5 text-sm text-soft">Say something. The bar should move.</p></div>
          {pick('videoinput', 'Camera', my.camera, switchCamera)}
          {'setSinkId' in HTMLMediaElement.prototype && pick('audiooutput', 'Speaker', my.speaker, (speaker) => setPrefs({ speaker }))}
        </section>
        <section aria-labelledby="my-look"><h3 id="my-look" className="text-xl font-extrabold tracking-tight">How you look</h3><p className="mt-0.5 text-soft">Everyone in the call sees your camera this way.</p>
          <div role="radiogroup" aria-labelledby="my-look" className="mt-3 grid grid-cols-3 gap-2">
            {CALL_LOOKS.map((look) => (
              <label key={look} className="press cursor-pointer rounded-2xl p-1.5 text-center text-sm font-bold ring-ink has-checked:bg-lime-soft has-checked:ring-2 has-focus-visible:outline-3 has-focus-visible:outline-focus">
                <input type="radio" name="look" checked={my.look === look} onChange={() => setPrefs({ look })} className="sr-only" />
                <span aria-hidden className="relative mb-1.5 block aspect-video overflow-hidden rounded-xl">{c.showing === 'camera' && c.mine ? <Media stream={c.mine} className={`size-full object-cover ${my.mirror ? '-scale-x-100' : ''}`} style={{ filter: LOOK_CSS[look] }} /> : <span className="sky sky-wide block size-full" style={{ filter: LOOK_CSS[look] }} />}{my.look === look && <Check className="absolute top-1 right-1 size-5 rounded-full bg-lime p-0.5 text-deep" strokeWidth={3} />}</span>{LOOK_NAMES[look]}
              </label>
            ))}
          </div>
        </section>
        <section aria-label="Your view" className="space-y-5">
          <Switch name="Mirror my camera" about="Only changes what you see. Others always see you the right way round." on={my.mirror} onChange={(mirror) => setPrefs({ mirror })} />
          <Switch name="Save data" about="Smaller pictures, both ways. Good on mobile data or slow Wi-Fi." on={my.saver} onChange={(saver) => setPrefs({ saver })} />
          <Switch name="Keyboard shortcuts" about="One key each, while the call fills the page." on={my.keys} onChange={(keys) => setPrefs({ keys })} />
        </section>
        <section aria-label="Shortcuts" className={my.keys ? '' : 'opacity-60'}><dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">{KEYS.map(([key, what]) => <div key={key} className="flex items-center gap-3"><dt><kbd className="grid h-9 min-w-9 place-items-center rounded-xl bg-mist px-2 font-sans font-extrabold ring-1 ring-line ring-inset">{key}</kbd></dt><dd>{what}</dd></div>)}</dl></section>
      </div>
    </Dialog>
  )
}
