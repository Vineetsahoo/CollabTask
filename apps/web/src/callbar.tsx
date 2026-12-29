import { Maximize2, Mic, MicOff, Minimize2, MonitorUp, PhoneOff, Video, VideoOff } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from 'react'
import { Link } from 'react-router'
import { call, canShareScreen, leaveCall, mute, show, type Call } from './call.ts'
import { plural } from './format.ts'
import { Avatar } from './ui.tsx'

/** Everyone's sound. Kept apart from the pictures, so hiding those never cuts anyone off. */
export function CallSound() {
  const c = call.use()
  return <>{c?.peers.map((p) => p.sound && <Media key={p.id} stream={p.sound} sound />)}</>
}
function Media({ stream, sound, className }: { stream: MediaStream; sound?: boolean; className?: string }) {
  const ref = useRef<HTMLVideoElement & HTMLAudioElement>(null)
  useEffect(() => { if (ref.current) ref.current.srcObject = stream }, [stream])
  return sound ? <audio ref={ref} autoPlay /> : <video ref={ref} autoPlay playsInline muted className={className} />
}

const Round = ({ on, className = '', ...props }: ComponentProps<'button'> & { on?: boolean }) => (
  <button type="button" title={props['aria-label']} className={`press grid size-11 shrink-0 place-items-center rounded-full ${on ? 'bg-panel text-ink hover:bg-haze' : 'bg-white/15 text-white hover:bg-white/25'} ${className}`} {...props} />
)
const Controls = ({ c }: { c: Call }) => (
  <>
    <Round aria-label={c.muted ? 'Turn microphone on' : 'Turn microphone off'} on={c.muted} onClick={() => mute(!c.muted)}>{c.muted ? <MicOff aria-hidden className="size-5" /> : <Mic aria-hidden className="size-5" />}</Round>
    <Round aria-label={c.showing === 'camera' ? 'Turn camera off' : 'Turn camera on'} on={c.showing === 'camera'} onClick={() => void show(c.showing === 'camera' ? null : 'camera')}>{c.showing === 'camera' ? <VideoOff aria-hidden className="size-5" /> : <Video aria-hidden className="size-5" />}</Round>
    {canShareScreen() && <Round aria-label={c.showing === 'screen' ? 'Stop sharing your screen' : 'Share your screen'} on={c.showing === 'screen'} onClick={() => void show(c.showing === 'screen' ? null : 'screen')}><MonitorUp aria-hidden className="size-5" /></Round>}
    <button type="button" aria-label="Leave the call" title="Leave the call" onClick={leaveCall} className="press grid h-11 w-14 shrink-0 place-items-center rounded-full bg-coral text-deep hover:bg-white"><PhoneOff aria-hidden className="size-5" /></button>
  </>
)
const others = (c: Call) => (c.status === 'joining' ? 'Joining…' : c.peers.length ? plural(c.peers.length + 1, 'person', 'people') : 'Waiting for someone to join')

/** Shown above every page while you're in a call. */
export function CallBar() {
  const c = call.use()
  const [big, setBig] = useState(false)
  const showing = c?.peers.find((p) => p.showing)?.id
  // Someone started showing something, so there is something to look at.
  useEffect(() => { if (showing) setBig(true) }, [showing])
  if (!c) return null
  return (
    <section aria-label="Your call" className="settle on-sky sticky top-14 z-20 mb-3 flex h-15 items-center gap-1.5 rounded-full bg-solid pr-2 pl-5 text-white lg:top-3">
      <p className="min-w-0 flex-1 leading-tight" aria-live="polite"><Link to={`/t/${c.teamId}/chat/${c.channelId}`} className="block truncate font-extrabold hover:underline">{c.name}</Link><span className="block truncate text-sm text-white/80">{others(c)}</span></p>
      <Round aria-label="Open the call" className="max-sm:hidden" onClick={() => setBig(true)}><Maximize2 aria-hidden className="size-5" /></Round>
      <Controls c={c} />
      {big && <CallWindow c={c} onClose={() => setBig(false)} />}
    </section>
  )
}

function CallWindow({ c, onClose }: { c: Call; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => ref.current?.showModal(), [])
  const all = [
    ...c.peers.map((p) => ({ id: p.id, name: p.name, muted: p.muted, showing: p.showing, stream: p.stream, note: p.link === 'lost' ? "Can't connect. One of your networks blocks calls." : p.link === 'joining' ? 'Connecting…' : '' })),
    { id: 'me', name: 'You', muted: c.muted, showing: c.showing, stream: c.mine, note: '' },
  ]
  // A shared screen needs the room. Faces can be small next to it.
  const screen = all.find((p) => p.showing === 'screen' && p.id !== 'me')
  const rest = all.filter((p) => p !== screen)
  const tile = (p: (typeof all)[number], className: string) => (
    <li key={p.id} aria-label={p.name} className={`relative grid min-h-0 place-items-center overflow-hidden rounded-3xl bg-solid-soft ${className}`}>
      {p.showing && p.stream ? <Media stream={p.stream} className={`absolute inset-0 size-full ${p.showing === 'screen' ? 'object-contain' : 'object-cover'} ${p.id === 'me' && p.showing === 'camera' ? '-scale-x-100' : ''}`} /> : <Avatar name={p.name === 'You' ? 'You' : p.name} className="size-20 text-2xl" />}
      <p className="absolute bottom-2 left-2 flex max-w-[calc(100%-1rem)] items-center gap-2 rounded-full bg-ink/85 px-3 py-1 font-semibold">{p.muted && <MicOff aria-label="Microphone off" className="size-4 shrink-0" />}<span className="truncate">{p.name}{p.note && `. ${p.note}`}</span></p>
    </li>
  )
  return (
    <dialog ref={ref} aria-label={`Call in ${c.name}`} onClose={onClose} className="on-sky m-0 h-dvh max-h-none w-screen max-w-none bg-solid text-white">
      <div className="flex h-full flex-col gap-3 p-3 sm:p-4">
        <header className="flex items-center gap-3 pl-2"><div className="min-w-0 flex-1"><h2 className="truncate text-2xl">{c.name}</h2><p className="truncate text-white/80">{others(c)}</p></div><Round aria-label="Make the call small" onClick={() => ref.current?.close()}><Minimize2 aria-hidden className="size-5" /></Round></header>
        {screen && <ul className="grid min-h-0 flex-1">{tile(screen, '')}</ul>}
        <ul className={screen ? 'scroll-thin flex h-32 shrink-0 gap-3 overflow-x-auto' : `grid min-h-0 flex-1 auto-rows-fr gap-3 ${rest.length > 1 ? 'sm:grid-cols-2' : ''} ${rest.length > 4 ? 'max-sm:grid-cols-2 lg:grid-cols-3' : ''}`}>{rest.map((p) => tile(p, screen ? 'aspect-video h-full shrink-0' : ''))}</ul>
        <div className="flex justify-center gap-2 pb-[env(safe-area-inset-bottom)]"><Controls c={c} /></div>
      </div>
    </dialog>
  )
}
