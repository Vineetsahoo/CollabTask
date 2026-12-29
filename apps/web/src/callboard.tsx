import { BOARD, PENS, type Pen, type Stroke } from '@collabtask/shared'
import { Eraser, ImageDown, MoreHorizontal, Send, Trash2, Undo2, X } from 'lucide-react'
import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { toast } from 'sonner'
import { api, newId, upload } from './api.ts'
import { addToBoard, board, together } from './call.ts'
import { Button, Menu, MENU_ITEM, useAct } from './ui.tsx'

const INK: Record<Pen, string> = { ink: '#0a1230', blue: '#1557ee', red: '#e0401c', green: '#178a45', rubber: '#ffffff' }
const NAMES: Record<Pen, string> = { ink: 'Black pen', blue: 'Blue pen', red: 'Red pen', green: 'Green pen', rubber: 'Rubber' }

function paint(canvas: HTMLCanvasElement, strokes: Stroke[]) {
  const g = canvas.getContext('2d')!
  g.fillStyle = '#fff'
  g.fillRect(0, 0, BOARD.width, BOARD.height)
  g.lineCap = g.lineJoin = 'round'
  for (const { pen, size, points: p } of strokes) {
    g.strokeStyle = g.fillStyle = INK[pen]
    g.lineWidth = size
    g.beginPath()
    if (p.length === 2) { g.arc(p[0]!, p[1]!, size / 2, 0, 7); g.fill(); continue }
    g.moveTo(p[0]!, p[1]!)
    // Curves through the middle of each step look drawn, not plotted.
    for (let i = 2; i < p.length - 2; i += 2) g.quadraticCurveTo(p[i]!, p[i + 1]!, (p[i]! + p[i + 2]!) / 2, (p[i + 1]! + p[i + 3]!) / 2)
    g.lineTo(p.at(-2)!, p.at(-1)!)
    g.stroke()
  }
}

/** One sheet of paper that everyone in the call draws on. */
export function Whiteboard({ channelId, me, onClose }: { channelId: string; me: string; onClose: () => void }) {
  const strokes = board.use()
  const canvas = useRef<HTMLCanvasElement>(null)
  const line = useRef<{ id: string; ready: number[]; last: [number, number] }>(undefined)
  const [pen, setPen] = useState<Pen>('ink')
  const [thick, setThick] = useState(false)
  const [asking, setAsking] = useState(false)
  const act = useAct('The whiteboard is in the group.')
  const size = pen === 'rubber' ? 60 : thick ? 14 : 5
  useEffect(() => { const frame = requestAnimationFrame(() => canvas.current && paint(canvas.current, strokes)); return () => cancelAnimationFrame(frame) }, [strokes])

  const at = (e: { clientX: number; clientY: number }): [number, number] => {
    const box = canvas.current!.getBoundingClientRect()
    return [Math.round(((e.clientX - box.left) / box.width) * BOARD.width), Math.round(((e.clientY - box.top) / box.height) * BOARD.height)].map((n) => Math.max(-200, Math.min(1800, n))) as [number, number]
  }
  const send = () => {
    const now = line.current
    if (!now?.ready.length) return
    void together({ do: 'draw', id: now.id, pen, size, points: now.ready.splice(0) })
  }
  const add = (points: number[]) => {
    addToBoard({ id: line.current!.id, by: me, pen, size, points })
    line.current!.ready.push(...points)
  }
  const start = (e: PointerEvent) => {
    if (!e.isPrimary || e.button) return
    e.currentTarget.setPointerCapture(e.pointerId)
    line.current = { id: newId(), ready: [], last: at(e) }
    add(line.current.last)
  }
  const draw = (e: PointerEvent) => {
    const now = line.current
    if (!now || !e.isPrimary) return
    const steps: number[] = []
    for (const step of e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent]) {
      const [x, y] = at(step)
      // Tiny wobbles cost data and add nothing you can see.
      if (Math.hypot(x - now.last[0], y - now.last[1]) < 4) continue
      steps.push(x, y)
      now.last = [x, y]
    }
    if (steps.length) add(steps)
    if (now.ready.length > 300) send()
  }
  const stop = () => { send(); line.current = undefined }
  // A long line shows up on the other screens while it is still being drawn.
  useEffect(() => { const every = setInterval(send, 90); return () => clearInterval(every) })

  const picture = () => new Promise<Blob>((done, fail) => canvas.current!.toBlob((b) => (b ? done(b) : fail(new Error("The picture couldn't be made. Try again."))), 'image/png'))
  const save = async () => {
    const link = document.createElement('a'), url = URL.createObjectURL(await picture())
    link.href = url
    link.download = 'Whiteboard.png'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 5000)
  }
  const share = () => act.mutate(async () => {
    const { id } = await upload(`/channels/${channelId}/files`, new File([await picture()], 'Whiteboard.png', { type: 'image/png' }))
    await api('POST', `/channels/${channelId}/messages`, { id: newId(), body: 'Our whiteboard', mentions: [], fileIds: [id] })
  })
  const empty = !strokes.length, mine = strokes.some((s) => s.by === me)
  const tool = 'press grid size-10 shrink-0 place-items-center rounded-full text-ink max-sm:size-[2.15rem] hover:bg-mist disabled:opacity-40'
  return (
    <section aria-label="Whiteboard" className="off-sky flex min-h-0 min-w-0 flex-1 flex-col gap-2">
      <div className="board-fit flex-1">
        <canvas
          ref={canvas} width={BOARD.width} height={BOARD.height} role="img" aria-label={empty ? 'Empty whiteboard' : 'What everyone has drawn'} onPointerDown={start} onPointerMove={draw} onPointerUp={stop} onPointerCancel={stop}
          className="settle cursor-crosshair touch-none rounded-3xl bg-[#fff] shadow-(--lift)"
        />
      </div>
      <div role="toolbar" aria-label="Whiteboard tools" className="scroll-thin mx-auto flex max-w-full items-center gap-1 overflow-x-auto rounded-full bg-panel p-1.5 max-sm:gap-0">
        {PENS.map((p) => (
          <button key={p} type="button" aria-label={NAMES[p]} title={NAMES[p]} aria-pressed={pen === p} onClick={() => setPen(p)} className={`${tool} aria-pressed:bg-haze aria-pressed:ring-2 aria-pressed:ring-ink`}>
            {p === 'rubber' ? <Eraser aria-hidden className="size-5" /> : <span aria-hidden className="size-6 rounded-full ring-1 ring-white/60" style={{ background: INK[p] }} />}
          </button>
        ))}
        <button type="button" aria-label="Thick line" title="Thick line" aria-pressed={thick} onClick={() => setThick(!thick)} className={`${tool} aria-pressed:bg-haze aria-pressed:ring-2 aria-pressed:ring-ink`}><span aria-hidden className="h-2 w-6 rounded-full bg-current" /></button>
        <span aria-hidden className="mx-1 h-6 w-px shrink-0 bg-line max-sm:hidden" />
        <button type="button" aria-label="Undo your last line" title="Undo your last line" disabled={!mine} onClick={() => void together({ do: 'undo' })} className={tool}><Undo2 aria-hidden className="size-5" /></button>
        <Menu label="More for the whiteboard" className={tool} button={<MoreHorizontal aria-hidden className="size-5" />}>
          <button type="button" disabled={empty || act.isPending} onClick={share} className={`${MENU_ITEM} disabled:opacity-50`}><Send aria-hidden className="size-5" />Put it in the group</button>
          <button type="button" disabled={empty} onClick={() => void save().catch((error) => toast(error.message))} className={`${MENU_ITEM} disabled:opacity-50`}><ImageDown aria-hidden className="size-5" />Save as a picture</button>
          <button type="button" disabled={empty} onClick={() => setAsking(true)} className={`${MENU_ITEM} text-brick disabled:opacity-50`}><Trash2 aria-hidden className="size-5" />Wipe it clean</button>
        </Menu>
        <button type="button" aria-label="Close the whiteboard" title="Close the whiteboard" onClick={onClose} className={tool}><X aria-hidden className="size-5" /></button>
      </div>
      {asking && (
        <div role="alertdialog" aria-label="Wipe the whiteboard?" className="settle mx-auto flex flex-wrap items-center justify-center gap-2 rounded-3xl bg-panel p-3 text-ink">
          <p className="px-2 font-semibold">This clears everyone's drawing.</p>
          <Button look="quiet" autoFocus onClick={() => setAsking(false)}>Keep it</Button><Button look="danger" onClick={() => { setAsking(false); void together({ do: 'clear' }) }}>Wipe it clean</Button>
        </div>
      )}
    </section>
  )
}
