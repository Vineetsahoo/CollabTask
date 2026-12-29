import { PHOTO_SIDE } from '@collabtask/shared'
import { Camera, ImagePlus } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { toast } from 'sonner'
import { Button, Dialog, ErrorNote } from './ui.tsx'

const FRAME = 272
const clamp = (n: number, most: number) => Math.min(most, Math.max(-most, n))

/** Move and zoom until it looks right. The result is a small square JPEG, drawn again, so nothing hidden in the original is sent. */
function Place({ source, onUse, onBack }: { source: ImageBitmap; onUse: (photo: Blob) => void; onBack: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [{ x, y, zoom }, setView] = useState({ x: 0, y: 0, zoom: 1 })
  const drag = useRef<{ x: number; y: number } | null>(null)
  // At zoom 1 the short side just fills the frame.
  const scale = (FRAME / Math.min(source.width, source.height)) * zoom
  const width = source.width * scale, height = source.height * scale
  const move = (dx: number, dy: number) => setView((v) => ({ ...v, x: clamp(v.x + dx, (width - FRAME) / 2), y: clamp(v.y + dy, (height - FRAME) / 2) }))
  const zoomTo = (to: number) => setView((v) => {
    const s = (FRAME / Math.min(source.width, source.height)) * to
    return { zoom: to, x: clamp((v.x * to) / v.zoom, (source.width * s - FRAME) / 2), y: clamp((v.y * to) / v.zoom, (source.height * s - FRAME) / 2) }
  })
  const draw = (to: HTMLCanvasElement) => {
    const pen = to.getContext('2d')!, k = PHOTO_SIDE / FRAME
    // A see-through picture would turn black.
    pen.fillStyle = '#fff'
    pen.fillRect(0, 0, PHOTO_SIDE, PHOTO_SIDE)
    pen.imageSmoothingQuality = 'high'
    pen.drawImage(source, ((FRAME - width) / 2 + x) * k, ((FRAME - height) / 2 + y) * k, width * k, height * k)
  }
  useEffect(() => { draw(canvas.current!) })
  const onKey = (e: KeyboardEvent) => {
    const step = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10] }[e.key]
    if (!step) return
    e.preventDefault()
    move(step[0]!, step[1]!)
  }
  return (
    <div className="space-y-5">
      <canvas
        ref={canvas} width={PHOTO_SIDE} height={PHOTO_SIDE} tabIndex={0} role="img" aria-label="Your picture. Drag it, or use the arrow keys, to move it."
        className="mx-auto block cursor-grab touch-none rounded-full bg-mist active:cursor-grabbing" style={{ width: FRAME, height: FRAME }} onKeyDown={onKey}
        onPointerDown={(e: PointerEvent<HTMLCanvasElement>) => { if (!e.isPrimary) return; e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY } }}
        onPointerMove={(e) => { if (!drag.current || !e.isPrimary) return; move(e.clientX - drag.current.x, e.clientY - drag.current.y); drag.current = { x: e.clientX, y: e.clientY } }}
        onPointerUp={() => { drag.current = null }} onPointerCancel={() => { drag.current = null }}
      />
      <label className="block font-bold">Zoom<input type="range" min={1} max={4} step={0.02} value={zoom} onChange={(e) => zoomTo(Number(e.target.value))} className="mt-1 block h-11 w-full accent-solid" /></label>
      <div className="flex flex-wrap gap-3">
        <Button onClick={() => canvas.current!.toBlob((photo) => photo ? onUse(photo) : toast("That picture can't be used. Try another one."), 'image/jpeg', 0.86)}>Use this picture</Button>
        <Button look="quiet" onClick={onBack}>Try another</Button>
      </div>
    </div>
  )
}

function why(error: unknown) {
  const name = (error as Error)?.name
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'Your camera is blocked. Allow it in the browser, next to the web address, or choose a photo instead.'
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return "We can't find a camera here. Choose a photo instead."
  if (name === 'NotReadableError') return 'Another app is using your camera. Close it, or choose a photo instead.'
  return "Your camera didn't open. Choose a photo instead."
}

function Shoot({ onTaken }: { onTaken: (picture: ImageBitmap) => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const [ready, setReady] = useState(false), [error, setError] = useState('')
  useEffect(() => {
    let stream: MediaStream | undefined, gone = false
    const open = async () => {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('No camera')
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false })
      // Closed while the browser was still asking: the camera light must go out.
      if (gone) return stream.getTracks().forEach((t) => t.stop())
      video.current!.srcObject = stream
      await video.current!.play()
      setReady(true)
    }
    open().catch((e) => { if (!gone) setError(why(e)) })
    return () => { gone = true; stream?.getTracks().forEach((t) => t.stop()) }
  }, [])
  const take = async () => {
    const v = video.current!, still = document.createElement('canvas')
    still.width = v.videoWidth
    still.height = v.videoHeight
    const pen = still.getContext('2d')!
    // The way they saw themselves, like a mirror.
    pen.translate(still.width, 0)
    pen.scale(-1, 1)
    pen.drawImage(v, 0, 0)
    onTaken(await createImageBitmap(still))
  }
  if (error) return <ErrorNote>{error}</ErrorNote>
  return (
    <div className="space-y-5">
      <video ref={video} muted playsInline aria-label="What your camera sees" className="mx-auto block -scale-x-100 rounded-full bg-mist object-cover" style={{ width: FRAME, height: FRAME }} />
      <p role="status" className="text-center text-soft">{ready ? 'Only you can see this. Nothing is saved until you choose to.' : 'Opening your camera. Your browser may ask first.'}</p>
      <Button className="w-full" disabled={!ready} onClick={() => void take()}><Camera aria-hidden className="size-5" />Take the picture</Button>
    </div>
  )
}

export function PhotoButtons({ onPhoto }: { onPhoto: (photo: Blob) => void }) {
  const file = useRef<HTMLInputElement>(null)
  const [camera, setCamera] = useState(false), [picture, setPicture] = useState<{ image: ImageBitmap; from: 'camera' | 'file' } | null>(null)
  const close = () => { setPicture(null); setCamera(false) }
  return (
    <>
      <div className="flex flex-wrap gap-2.5">
        <Button look="quiet" onClick={() => file.current!.click()}><ImagePlus aria-hidden className="size-5" />Choose a photo</Button>
        <Button look="quiet" onClick={() => setCamera(true)}><Camera aria-hidden className="size-5" />Take a photo</Button>
      </div>
      {/* Named one by one, so an iPhone turns its own format into one that every browser can open. */}
      <input
        ref={file} type="file" accept="image/jpeg,image/png,image/webp" hidden aria-label="Photo from your device" onChange={async (e) => {
          const chosen = e.target.files?.[0]
          // So the same file can be picked again.
          e.target.value = ''
          if (!chosen) return
          const image = await createImageBitmap(chosen).catch(() => null)
          if (image) setPicture({ image, from: 'file' })
          else toast("We can't open that picture. Try a JPG or PNG.")
        }}
      />
      {/* Drawn outside the form it is used in, and its own buttons don't send that form. */}
      {(camera || picture) && createPortal(
        <div onSubmit={(e) => e.stopPropagation()}><Dialog title={picture ? 'Place your picture' : 'Take a photo'} onClose={close}>
          {picture
            ? <Place source={picture.image} onBack={() => { setPicture(null); if (picture.from === 'file') { close(); file.current!.click() } }} onUse={(photo) => { onPhoto(photo); close() }} />
            : <Shoot onTaken={(image) => setPicture({ image, from: 'camera' })} />}
        </Dialog></div>, document.body,
      )}
    </>
  )
}
