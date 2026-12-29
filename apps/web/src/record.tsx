import { MAX_FILE } from '@collabtask/shared'
import { Mic, MonitorUp, Square, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { MENU_ITEM } from './ui.tsx'

type Kind = 'voice' | 'screen'
const LIMIT = { voice: 300, screen: 60 }
const TYPES = { voice: ['audio/webm;codecs=opus', 'audio/mp4'], screen: ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'] }
const time = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
const can = () => isSecureContext && !!navigator.mediaDevices && 'MediaRecorder' in window

/** Records your voice or screen in the browser, and hands over a file. Nothing is sent until you send it. */
export function useRecorder(onDone: (file: File) => void) {
  const [on, setOn] = useState<{ kind: Kind; seconds: number } | null>(null)
  const running = useRef<{ stop: (keep: boolean) => void }>(undefined)
  useEffect(() => () => running.current?.stop(false), [])

  async function start(kind: Kind) {
    const tracks: MediaStreamTrack[] = []
    try {
      if (kind === 'screen') tracks.push(...(await navigator.mediaDevices.getDisplayMedia({ video: { width: { max: 1280 }, frameRate: { max: 10 } } })).getVideoTracks())
      // A screen without a voice is still worth sending, so only a voice recording needs the microphone.
      const voice = await navigator.mediaDevices.getUserMedia({ audio: true }).catch((error) => { if (kind === 'voice') throw error; toast('Recording without sound: your microphone is off or blocked.') })
      tracks.push(...(voice?.getAudioTracks() ?? []))
      const mimeType = TYPES[kind].find((t) => MediaRecorder.isTypeSupported(t))
      const recorder = new MediaRecorder(new MediaStream(tracks), { mimeType, audioBitsPerSecond: 32_000, videoBitsPerSecond: 480_000 })
      const parts: Blob[] = []
      let keep = true, size = 0, seconds = 0
      const stop = (keepIt: boolean) => { keep = keepIt; if (recorder.state !== 'inactive') recorder.stop() }
      const every = setInterval(() => { setOn({ kind, seconds: ++seconds }); if (seconds >= LIMIT[kind]) stop(true) }, 1000)
      recorder.ondataavailable = (e) => { parts.push(e.data); size += e.data.size; if (size > MAX_FILE * 0.9) stop(true) }
      recorder.onstop = () => {
        clearInterval(every)
        tracks.forEach((t) => t.stop())
        running.current = undefined
        setOn(null)
        const type = recorder.mimeType.split(';')[0]!
        if (keep && size) onDone(new File(parts, `${kind === 'voice' ? 'Voice' : 'Screen'} recording.${type.endsWith('mp4') ? 'mp4' : 'webm'}`, { type }))
      }
      // The browser has its own "Stop sharing" button.
      tracks[0]!.onended = () => stop(true)
      running.current = { stop }
      recorder.start(1000)
      setOn({ kind, seconds: 0 })
    } catch (error) {
      tracks.forEach((t) => t.stop())
      if (kind === 'voice') toast((error as Error).name === 'NotFoundError' ? 'No microphone was found on this device.' : "CollabTask isn't allowed to use your microphone. Allow it in your browser's site settings, then try again.")
      else if ((error as Error).name !== 'NotAllowedError') toast("Your screen couldn't be recorded. Try again.")
    }
  }

  const items = can() && !on && (
    <>
      <button type="button" onClick={() => void start('voice')} className={MENU_ITEM}><Mic aria-hidden className="size-5" />Record your voice</button>
      {'getDisplayMedia' in navigator.mediaDevices && <button type="button" onClick={() => void start('screen')} className={MENU_ITEM}><MonitorUp aria-hidden className="size-5" />Record your screen</button>}
    </>
  )
  const bar = on && (
    <div role="group" aria-label={`Recording your ${on.kind}`} className="settle on-sky mb-2 flex min-h-14 items-center gap-2 rounded-full bg-solid pr-1.5 pl-5 text-white">
      <span aria-hidden className="size-3 shrink-0 rounded-full bg-coral text-deep" />
      <p className="min-w-0 flex-1 truncate pl-1 font-semibold">Recording your {on.kind} <span className="tabular-nums">{time(on.seconds)}</span><span className="text-white/75 max-sm:hidden"> of {time(LIMIT[on.kind])}</span></p>
      <button type="button" aria-label="Throw the recording away" title="Throw it away" onClick={() => running.current?.stop(false)} className="press grid size-11 place-items-center rounded-full bg-white/15 hover:bg-white/25"><X aria-hidden className="size-5" /></button>
      <button type="button" onClick={() => running.current?.stop(true)} className="press flex min-h-11 items-center gap-2 rounded-full bg-lime px-5 font-bold text-deep hover:bg-white"><Square aria-hidden className="size-4 fill-current" />Stop</button>
    </div>
  )
  return { items, bar }
}

/** Browsers don't write the length into what they record. Jumping to the end makes the player find it. */
export function Player({ src, name, sound }: { src: string; name: string; sound: boolean }) {
  const props = {
    src, controls: true, preload: 'metadata', 'aria-label': name,
    onLoadedMetadata: (e: { currentTarget: HTMLMediaElement }) => {
      const el = e.currentTarget
      if (el.duration !== Infinity) return
      el.addEventListener('durationchange', () => { el.currentTime = 0 }, { once: true })
      el.currentTime = 1e7
    },
  } as const
  return sound ? <audio {...props} className="h-12 w-80 max-w-full" /> : <video {...props} playsInline className="max-h-80 w-md max-w-full rounded-2xl bg-solid" />
}
