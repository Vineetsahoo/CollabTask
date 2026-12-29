import { Maximize2, Mic, MicOff, MonitorUp, PhoneOff, Video, VideoOff } from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, type ComponentProps, type CSSProperties } from 'react'
import { Link } from 'react-router'
import { call, canShareScreen, leaveCall, mute, prefs, roomOpen, show, type Call } from './call.ts'
import { plural } from './format.ts'

// Most visits have no call, so the room waits until there is one.
const CallRoom = lazy(async () => ({ default: (await import('./callroom.tsx')).CallRoom }))

/** Everyone's sound. Kept apart from the pictures, so hiding those never cuts anyone off. */
export function CallSound() {
  const c = call.use(), { speaker } = prefs.use()
  return <>{c?.peers.map((p) => p.sound && <Media key={p.id} stream={p.sound} sound speaker={speaker} />)}</>
}
export function Media({ stream, sound, speaker = '', className, style }: { stream: MediaStream; sound?: boolean; speaker?: string; className?: string; style?: CSSProperties }) {
  const ref = useRef<HTMLVideoElement & HTMLAudioElement>(null)
  useEffect(() => { if (ref.current) ref.current.srcObject = stream }, [stream])
  // Unplugged since it was chosen: the browser's own choice still plays.
  useEffect(() => { if (sound && ref.current && 'setSinkId' in ref.current) ref.current.setSinkId(speaker).catch(() => {}) }, [sound, speaker])
  return sound ? <audio ref={ref} autoPlay /> : <video ref={ref} autoPlay playsInline muted className={className} style={style} />
}

export const Round = ({ on, className = '', ...props }: ComponentProps<'button'> & { on?: boolean }) => (
  <button type="button" title={props['aria-label']} className={`press grid size-11 shrink-0 place-items-center rounded-full ${on ? 'bg-white text-deep hover:bg-lime' : 'bg-white/15 text-white hover:bg-white/25'} ${className}`} {...props} />
)
export const Controls = ({ c }: { c: Call }) => (
  <>
    <Round aria-label={c.muted ? 'Turn microphone on' : 'Turn microphone off'} on={c.muted} onClick={() => mute(!c.muted)}>{c.muted ? <MicOff aria-hidden className="size-5" /> : <Mic aria-hidden className="size-5" />}</Round>
    <Round aria-label={c.showing === 'camera' ? 'Turn camera off' : 'Turn camera on'} on={c.showing === 'camera'} onClick={() => void show(c.showing === 'camera' ? null : 'camera')}>{c.showing === 'camera' ? <Video aria-hidden className="size-5" /> : <VideoOff aria-hidden className="size-5" />}</Round>
    {canShareScreen() && <Round aria-label={c.showing === 'screen' ? 'Stop sharing your screen' : 'Share your screen'} on={c.showing === 'screen'} onClick={() => void show(c.showing === 'screen' ? null : 'screen')}><MonitorUp aria-hidden className="size-5" /></Round>}
  </>
)
export const Leave = () => <button type="button" aria-label="Leave the call" title="Leave the call" onClick={leaveCall} className="press grid h-11 w-12 shrink-0 place-items-center rounded-full bg-coral text-deep hover:bg-white sm:w-14"><PhoneOff aria-hidden className="size-5" /></button>
export const whoIsHere = (c: Call) => (c.status === 'joining' ? 'Joining…' : c.peers.length ? plural(c.peers.length + 1, 'person', 'people') : 'Waiting for someone to join')

/** Shown above every page while you're in a call and doing something else. */
export function CallBar() {
  const c = call.use(), open = roomOpen.use()
  if (!c) return null
  return (
    <section aria-label="Your call" className="settle on-sky sticky top-14 z-20 mb-3 flex h-15 items-center gap-1.5 rounded-full bg-solid pr-2 pl-5 text-white lg:top-3">
      <p className="min-w-0 flex-1 leading-tight" aria-live="polite"><Link to={`/t/${c.teamId}/chat/${c.channelId}`} className="block truncate font-extrabold hover:underline">{c.name}</Link><span className="block truncate text-sm text-white/80">{whoIsHere(c)}</span></p>
      <Round aria-label="Open the call" onClick={() => roomOpen.set(true)}><Maximize2 aria-hidden className="size-5" /></Round>
      <span className="contents max-sm:[&>*:nth-child(n+3)]:hidden"><Controls c={c} /></span>
      <Leave />
      {open && <Suspense><CallRoom c={c} /></Suspense>}
    </section>
  )
}
