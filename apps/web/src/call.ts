import type { CallAction, CallAnswer, CallLook, CallMoment, CallRoom, Seat, Stroke } from '@collabtask/shared'
import type { Socket } from 'socket.io-client'
import { toast } from 'sonner'
import { newId } from './api.ts'
import { store } from './live.ts'

type Show = Seat['showing']
export interface Peer extends Seat { sound: MediaStream | null; stream: MediaStream | null; link: 'joining' | 'on' | 'lost' }
export interface Call {
  channelId: string; teamId: string; name: string; status: 'joining' | 'on'; muted: boolean; showing: Show; mine: MediaStream | null; peers: Peer[]
  you: string; hand: number | null; room: CallRoom | null
  /** How far this device's clock is behind the server's. */
  ahead: number
}

/** The call you're in. It goes on while you look at other pages. */
export const call = store<Call | null>(null)
const change = (patch: Partial<Call>) => { const now = call.get(); if (now) call.set({ ...now, ...patch }) }
const changePeer = (id: string, patch: Partial<Peer>) => change({ peers: call.get()?.peers.map((p) => (p.id === id ? { ...p, ...patch } : p)) ?? [] })

/** Whether the call fills the page, or is only the bar at the top. */
export const roomOpen = store(false)
/** The room itself. Messages go inside it while it is open, because an open window blocks every button behind it. */
export const roomElement = store<HTMLElement | null>(null)
export const board = store<Stroke[]>([])
/** Things that show for a moment and are gone. */
export const moments = store<(CallMoment & { key: string; at: number })[]>([])
/** Who is talking right now, by seat. You are "me". */
export const speaking = store<ReadonlySet<string>>(new Set())

// ---- Your own settings, kept on this device ----
export interface Prefs { mic: string; camera: string; speaker: string; mirror: boolean; look: CallLook; saver: boolean; keys: boolean; floating: boolean }
const KEY = 'collabtask:call'
const saved = (): Partial<Prefs> => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') } catch { return {} } }
export const prefs = store<Prefs>({ mic: '', camera: '', speaker: '', mirror: true, look: 'none', saver: false, keys: true, floating: false, ...saved() })
export function setPrefs(patch: Partial<Prefs>) {
  prefs.set({ ...prefs.get(), ...patch })
  // Private windows can refuse. The choice still counts until the page closes.
  try { localStorage.setItem(KEY, JSON.stringify(prefs.get())) } catch { /* not kept */ }
  if ('look' in patch || 'saver' in patch) { tell(); void tune() }
}

export const canCall = () => isSecureContext && !!navigator.mediaDevices && 'RTCPeerConnection' in window
export const canShareScreen = () => canCall() && 'getDisplayMedia' in navigator.mediaDevices

let socket: Socket | undefined
let mic: MediaStreamTrack | undefined, picture: MediaStreamTrack | undefined
let servers: CallAnswer['servers'] = []
/** One direct connection to each other person. Whoever arrives makes the offer, so two offers never cross. */
interface Line { pc: RTCPeerConnection; offers: boolean; early: RTCIceCandidateInit[]; turn: Promise<unknown>; retried: boolean }
const lines = new Map<string, Line>()

const send = (to: string, data: { sdp?: RTCSessionDescription | null; ice?: RTCIceCandidate }) => socket?.emit('call:signal', to, data)
const tell = () => { const c = call.get(), { look, saver } = prefs.get(); if (c) socket?.emit('call:state', { muted: c.muted, showing: c.showing, look, saver }) }

/** Does something everyone in the call sees. Says why when it can't, and tells you whether it worked. */
export async function together(action: CallAction): Promise<boolean> {
  const answer: { error?: string } = await (socket?.timeout(8000).emitWithAck('call:do', action) ?? Promise.reject(new Error())).catch(() => ({ error: "That didn't reach the call. Check your connection, then try again." }))
  if (answer.error) toast(answer.error, { id: 'call-together' })
  return !answer.error
}

/** How big a picture to send each person. Less when there are many of you, or when either of you is saving data. */
async function tune() {
  const { saver } = prefs.get(), c = call.get()
  for (const [id, { pc }] of lines) {
    const sender = pc.getTransceivers()[1]?.sender, settings = sender?.getParameters(), one = settings?.encodings?.[0]
    if (!sender || !settings || !one) continue
    const small = saver || c?.peers.find((p) => p.id === id)?.saver, screen = c?.showing === 'screen'
    one.maxBitrate = small ? (screen ? 300_000 : 120_000) : screen ? 1_500_000 : lines.size > 3 ? 400_000 : 900_000
    one.scaleResolutionDownBy = small ? (screen ? 1.5 : 2) : 1
    one.maxFramerate = small ? (screen ? 5 : 12) : screen ? 12 : 24
    await sender.setParameters(settings).catch(() => {})
  }
}

// ---- Who is talking ----
let ear: { context: AudioContext; read: () => number } | undefined, listening: ReturnType<typeof setInterval> | undefined
/** How loud your microphone is, from 0 to 1. */
export const myLevel = () => ear?.read() ?? 0
function hear() {
  void ear?.context.close()
  ear = undefined
  if (!mic) return
  const context = new AudioContext(), meter = context.createAnalyser(), samples = new Float32Array(512)
  meter.fftSize = 512
  context.createMediaStreamSource(new MediaStream([mic])).connect(meter)
  ear = { context, read: () => { meter.getFloatTimeDomainData(samples); return Math.min(1, Math.sqrt(samples.reduce((n, x) => n + x * x, 0) / samples.length) * 4) } }
}
function startListening() {
  const last = new Map<string, number>()
  clearInterval(listening)
  listening = setInterval(() => {
    const now = Date.now(), c = call.get()
    if (!c) return
    if (!c.muted && myLevel() > 0.06) last.set('me', now)
    for (const [id, { pc }] of lines) if ((pc.getTransceivers()[0]?.receiver.getSynchronizationSources()[0]?.audioLevel ?? 0) > 0.015) last.set(id, now)
    // Kept for a moment, so it doesn't flicker between words.
    const on = [...last].filter(([, at]) => now - at < 700).map(([id]) => id), was = speaking.get()
    if (on.length !== was.size || on.some((id) => !was.has(id))) speaking.set(new Set(on))
  }, 200)
}

async function offer(id: string, line: Line, again = false) {
  await line.pc.setLocalDescription(await line.pc.createOffer({ iceRestart: again }))
  send(id, { sdp: line.pc.localDescription })
}

function connect(seat: Seat, offers: boolean) {
  const pc = new RTCPeerConnection({ iceServers: servers })
  const line: Line = { pc, offers, early: [], turn: Promise.resolve(), retried: false }
  lines.set(seat.id, line)
  change({ peers: [...(call.get()?.peers.filter((p) => p.id !== seat.id) ?? []), { ...seat, sound: null, stream: null, link: 'joining' }] })
  // A stream each, made once there is something in it: a player never starts on one that was empty,
  // or while it waits for the first picture of a camera that is off.
  pc.ontrack = ({ track }) => changePeer(seat.id, { [track.kind === 'audio' ? 'sound' : 'stream']: new MediaStream([track]) })
  pc.onicecandidate = (e) => { if (e.candidate) send(seat.id, { ice: e.candidate }) }
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'connected') { line.retried = false; void tune(); changePeer(seat.id, { link: 'on' }) }
    if (pc.connectionState === 'disconnected') changePeer(seat.id, { link: 'joining' })
    if (pc.connectionState !== 'failed') return
    if (line.retried || !offers) changePeer(seat.id, { link: 'lost' })
    if (offers && !line.retried) { line.retried = true; void offer(seat.id, line, true).catch(() => changePeer(seat.id, { link: 'lost' })) }
  }
  if (offers) {
    // Both are set up from the start, so turning a camera on later needs no new agreement.
    pc.addTransceiver(mic ?? 'audio', { direction: 'sendrecv' })
    void pc.addTransceiver('video', { direction: 'sendrecv' }).sender.replaceTrack(picture ?? null)
    void offer(seat.id, line).catch(() => changePeer(seat.id, { link: 'lost' }))
  }
}

async function receive(id: string, line: Line, { sdp, ice }: { sdp?: RTCSessionDescriptionInit; ice?: RTCIceCandidateInit }) {
  const { pc } = line
  if (ice) return pc.remoteDescription ? pc.addIceCandidate(ice) : void line.early.push(ice)
  if (!sdp) return
  await pc.setRemoteDescription(sdp)
  for (const c of line.early.splice(0)) await pc.addIceCandidate(c)
  if (sdp.type !== 'offer') return
  const [sound, video] = pc.getTransceivers()
  for (const [t, track] of [[sound, mic], [video, picture]] as const) if (t) { t.direction = 'sendrecv'; await t.sender.replaceTrack(track ?? null) }
  await pc.setLocalDescription(await pc.createAnswer())
  send(id, { sdp: pc.localDescription })
}

const drop = (id: string) => { lines.get(id)?.pc.close(); lines.delete(id); change({ peers: call.get()?.peers.filter((p) => p.id !== id) ?? [] }) }
function end() {
  for (const { pc } of lines.values()) pc.close()
  lines.clear()
  for (const track of [mic, picture]) track?.stop()
  mic = picture = undefined
  clearInterval(listening)
  hear()
  speaking.set(new Set())
  board.set([])
  moments.set([])
  roomOpen.set(false)
  call.set(null)
}
export function leaveCall() { socket?.emit('call:leave'); end() }

async function enter(channelId: string) {
  const answer: CallAnswer & { error?: string } = await socket!.timeout(15_000).emitWithAck('call:join', channelId)
  if (answer.error) throw new Error(answer.error)
  if (call.get()?.channelId !== channelId) return void socket?.emit('call:leave')
  servers = answer.servers
  board.set(answer.board ?? [])
  change({ status: 'on', peers: [], you: answer.you, hand: null, room: answer.room ?? null, ahead: (answer.room?.now ?? Date.now()) - Date.now() })
  answer.seats.forEach((seat) => connect(seat, true))
  tell()
}
const refusal = (error: unknown, what: string) => {
  const name = (error as Error).name
  if (name === 'NotAllowedError') return `CollabTask isn't allowed to use your ${what}. Allow it in your browser's site settings, then try again.`
  if (name === 'NotFoundError') return `No ${what} was found on this device.`
  if (name === 'NotReadableError') return `Another app is using your ${what}. Close it, then try again.`
  return undefined
}
const sound = (id: string) => ({ echoCancellation: true, noiseSuppression: true, autoGainControl: true, ...(id && { deviceId: { ideal: id } }) })
export async function joinCall(channel: { channelId: string; teamId: string; name: string }) {
  if (call.get()?.channelId === channel.channelId) return
  if (!canCall()) return void toast('Calls need a secure address that starts with https, and an up-to-date browser.')
  if (call.get()) leaveCall()
  call.set({ ...channel, status: 'joining', muted: false, showing: null, mine: null, peers: [], you: '', hand: null, room: null, ahead: 0 })
  roomOpen.set(true)
  try {
    const heard = await navigator.mediaDevices.getUserMedia({ audio: sound(prefs.get().mic) })
    // You may have hung up while the browser was asking.
    if (call.get()?.channelId !== channel.channelId) return heard.getTracks().forEach((t) => t.stop())
    mic = heard.getAudioTracks()[0]
    hear()
    startListening()
    if (socket?.connected) return await enter(channel.channelId)
    // The page has only just opened, or lost its connection. wireCalls joins as soon as it is there.
    const waiting = mic
    setTimeout(() => { if (mic === waiting && !socket?.connected) { leaveCall(); toast("You're offline. Try again in a moment.") } }, 15_000)
  } catch (error) {
    leaveCall()
    toast(refusal(error, 'microphone') ?? ((error as Error).message.includes('timed out') ? "The call didn't start. Check your connection, then try again." : (error as Error).message))
  }
}

export function mute(muted: boolean) {
  if (mic) mic.enabled = !muted
  change({ muted })
  tell()
}
/** Changes microphone in the middle of a call. Nobody has to do anything at the other end. */
export async function switchMic(id: string) {
  try {
    const next = (await navigator.mediaDevices.getUserMedia({ audio: sound(id) })).getAudioTracks()[0]
    if (!call.get()) return next?.stop()
    mic?.stop()
    mic = next
    if (mic) mic.enabled = !call.get()!.muted
    for (const { pc } of lines.values()) await pc.getTransceivers()[0]?.sender.replaceTrack(mic ?? null)
    hear()
    setPrefs({ mic: id })
  } catch (error) { toast(refusal(error, 'microphone') ?? (error as Error).message) }
}
export function switchCamera(id: string) {
  setPrefs({ camera: id })
  if (call.get()?.showing === 'camera') void show('camera')
}
export async function show(what: Show) {
  try {
    const stream = what === 'camera' ? await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { max: 24 }, ...(prefs.get().camera && { deviceId: { ideal: prefs.get().camera } }) } })
      : what === 'screen' ? await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { max: 12 } } }) : null
    // Its own end is not a fault when you are the one changing it.
    if (picture) picture.onended = null
    if (!call.get()) return stream?.getTracks().forEach((t) => t.stop())
    picture?.stop()
    picture = stream?.getVideoTracks()[0]
    // Unplugged, taken by another app, or stopped with the browser's own "Stop sharing" button.
    if (picture) picture.onended = () => { void show(null); if (what === 'camera') toast('Your camera stopped. Turn it on again to be seen.') }
    for (const { pc } of lines.values()) await pc.getTransceivers()[1]?.sender.replaceTrack(picture ?? null)
    change({ showing: what, mine: stream })
    tell()
    void tune()
  } catch (error) {
    // Closing the browser's own window for picking a screen isn't a fault.
    if (what === 'screen' && (error as Error).name === 'NotAllowedError') return
    toast(refusal(error, what === 'screen' ? 'screen' : 'camera') ?? (error as Error).message)
  }
}

/** A line can arrive in pieces, while it is still being drawn. */
export function addToBoard(piece: Stroke) {
  const all = board.get()
  board.set(all.some((s) => s.id === piece.id) ? all.map((s) => (s.id === piece.id ? { ...s, points: [...s.points, ...piece.points] } : s)) : [...all, piece])
}

/** Follows the live connection. Returns what to do when it closes for good. */
export function wireCalls(s: Socket, onRing: (from: { channelId: string; teamId: string; name: string }) => void) {
  socket = s
  s.on('connect', () => {
    const c = call.get()
    // Without a microphone yet, joinCall is still asking for it, and joins by itself.
    if (!c || !mic) return
    // A new connection is a new seat, so everyone is met again.
    for (const id of [...lines.keys()]) drop(id)
    change({ status: 'joining' })
    enter(c.channelId).catch((error) => { leaveCall(); toast(error.message) })
  })
  s.on('call:joined', (seat: Seat) => connect(seat, false))
  s.on('call:left', drop)
  s.on('call:state', (seat: Seat) => {
    const c = call.get(), peer = c?.peers.find((p) => p.id === seat.id)
    if (seat.id === c?.you) return change({ hand: seat.hand })
    if (seat.hand && peer && !peer.hand) toast(`${seat.name} raised a hand`, { id: `hand-${seat.id}` })
    changePeer(seat.id, seat)
    if (peer && peer.saver !== seat.saver) void tune()
  })
  s.on('call:room', (room: CallRoom) => change({ room, ahead: room.now - Date.now() }))
  s.on('call:board', (all: Stroke[]) => board.set(all))
  s.on('call:draw', addToBoard)
  s.on('call:moment', (moment: CallMoment) => {
    const key = newId()
    moments.set([...moments.get().slice(-30), { ...moment, key, at: Date.now() }])
    setTimeout(() => moments.set(moments.get().filter((m) => m.key !== key)), 4500)
  })
  s.on('call:over', (why: string) => { if (call.get()) { end(); toast(why) } })
  s.on('call:ringing', (from: { channelId: string; teamId: string; name: string }) => { if (call.get()?.channelId !== from.channelId) onRing(from) })
  s.on('call:signal', (id: string, data: Parameters<typeof receive>[2]) => {
    const line = lines.get(id)
    // One at a time and in order: an answer must not overtake the offer before it.
    if (line) line.turn = line.turn.then(() => receive(id, line, data)).catch((error) => console.warn('Call signal ignored:', error.message))
  })
  return () => { end(); socket = undefined }
}
