import { type CallAnswer, type Seat } from '@collabtask/shared'
import type { Socket } from 'socket.io-client'
import { toast } from 'sonner'
import { store } from './live.ts'

type Show = Seat['showing']
export interface Peer extends Seat { sound: MediaStream | null; stream: MediaStream | null; link: 'joining' | 'on' | 'lost' }
export interface Call { channelId: string; teamId: string; name: string; status: 'joining' | 'on'; muted: boolean; showing: Show; mine: MediaStream | null; peers: Peer[] }

/** The call you're in. It goes on while you look at other pages. */
export const call = store<Call | null>(null)
const change = (patch: Partial<Call>) => { const now = call.get(); if (now) call.set({ ...now, ...patch }) }
const changePeer = (id: string, patch: Partial<Peer>) => change({ peers: call.get()?.peers.map((p) => (p.id === id ? { ...p, ...patch } : p)) ?? [] })

export const canCall = () => isSecureContext && !!navigator.mediaDevices && 'RTCPeerConnection' in window
export const canShareScreen = () => canCall() && 'getDisplayMedia' in navigator.mediaDevices

let socket: Socket | undefined
let mic: MediaStreamTrack | undefined, picture: MediaStreamTrack | undefined
let servers: CallAnswer['servers'] = []
/** One direct connection to each other person. Whoever arrives makes the offer, so two offers never cross. */
interface Line { pc: RTCPeerConnection; offers: boolean; early: RTCIceCandidateInit[]; turn: Promise<unknown>; retried: boolean }
const lines = new Map<string, Line>()

const send = (to: string, data: { sdp?: RTCSessionDescription | null; ice?: RTCIceCandidate }) => socket?.emit('call:signal', to, data)
const tell = () => { const c = call.get(); if (c) socket?.emit('call:state', { muted: c.muted, showing: c.showing }) }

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
    if (pc.connectionState === 'connected') { line.retried = false; changePeer(seat.id, { link: 'on' }) }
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
  call.set(null)
}
export function leaveCall() { socket?.emit('call:leave'); end() }

async function enter(channelId: string) {
  const answer: CallAnswer & { error?: string } = await socket!.timeout(15_000).emitWithAck('call:join', channelId)
  if (answer.error) throw new Error(answer.error)
  if (call.get()?.channelId !== channelId) return void socket?.emit('call:leave')
  servers = answer.servers
  change({ status: 'on', peers: [] })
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
export async function joinCall(channel: { channelId: string; teamId: string; name: string }) {
  if (call.get()?.channelId === channel.channelId) return
  if (!canCall()) return void toast('Calls need a secure address that starts with https, and an up-to-date browser.')
  if (call.get()) leaveCall()
  call.set({ ...channel, status: 'joining', muted: false, showing: null, mine: null, peers: [] })
  try {
    const sound = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
    // You may have hung up while the browser was asking.
    if (call.get()?.channelId !== channel.channelId) return sound.getTracks().forEach((t) => t.stop())
    mic = sound.getAudioTracks()[0]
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
export async function show(what: Show) {
  try {
    const stream = what === 'camera' ? await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { max: 24 } } })
      : what === 'screen' ? await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { max: 12 } } }) : null
    if (!call.get()) return stream?.getTracks().forEach((t) => t.stop())
    picture?.stop()
    picture = stream?.getVideoTracks()[0]
    // Unplugged, taken by another app, or stopped with the browser's own "Stop sharing" button.
    if (picture) picture.onended = () => { void show(null); if (what === 'camera') toast('Your camera stopped. Turn it on again to be seen.') }
    for (const { pc } of lines.values()) await pc.getTransceivers()[1]?.sender.replaceTrack(picture ?? null)
    change({ showing: what, mine: stream })
    tell()
  } catch (error) {
    // Closing the browser's own window for picking a screen isn't a fault.
    if (what === 'screen' && (error as Error).name === 'NotAllowedError') return
    toast(refusal(error, what === 'screen' ? 'screen' : 'camera') ?? (error as Error).message)
  }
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
  s.on('call:state', (seat: Seat) => changePeer(seat.id, seat))
  s.on('call:over', (why: string) => { if (call.get()) { end(); toast(why) } })
  s.on('call:ringing', (from: { channelId: string; teamId: string; name: string }) => { if (call.get()?.channelId !== from.channelId) onRing(from) })
  s.on('call:signal', (id: string, data: Parameters<typeof receive>[2]) => {
    const line = lines.get(id)
    // One at a time and in order: an answer must not overtake the offer before it.
    if (line) line.turn = line.turn.then(() => receive(id, line, data)).catch((error) => console.warn('Call signal ignored:', error.message))
  })
  return () => { end(); socket = undefined }
}
