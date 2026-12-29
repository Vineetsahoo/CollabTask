import { BALLOON_SHAPES, FESTIVE, type AvatarId, type BalloonShape, type Banner, type Look, type Sticker } from '@collabtask/shared'
import { createContext, use, useEffect, useRef, type CSSProperties } from 'react'
import coral from './assets/balloon-coral.webp'
import lime from './assets/balloon-lime.webp'
import white from './assets/balloon-white.webp'
import skyWide from './assets/sky-wide.webp'
import golden from './assets/sky-golden.webp'
import monsoon from './assets/sky-monsoon.webp'
import night from './assets/sky-night.webp'
import { store } from './live.ts'
import { useSky } from './sky.tsx'

// Only the addresses are part of the script. Each picture loads when it is shown.
const files = (all: Record<string, unknown>) => Object.fromEntries(Object.entries(all).map(([path, url]) => [path.replace(/^.*?assets\/[a-z]+\/|\.webp$/g, ''), url as string]))
const balloons = files(import.meta.glob('./assets/balloons/*.webp', { eager: true, query: '?url', import: 'default' }))
const stickers = files(import.meta.glob('./assets/stickers/*/*.webp', { eager: true, query: '?url', import: 'default' }))
const avatars = files(import.meta.glob('./assets/avatars/*.webp', { eager: true, query: '?url', import: 'default' }))
const badges = files(import.meta.glob('./assets/badges/*.webp', { eager: true, query: '?url', import: 'default' }))
const banners: Record<string, string> = { ...files(import.meta.glob('./assets/banners/*.webp', { eager: true, query: '?url', import: 'default' })), day: skyWide, golden, monsoon, night }

export const LOOK_NAMES: Record<Look, string> = { coral: 'Coral', lime: 'Lime', white: 'White', yellow: 'Yellow', mint: 'Mint', lilac: 'Lilac', pink: 'Pink' }
export const LOOK_COLORS: Record<Look, string> = { coral: '#ff5a36', lime: '#b4ea1c', white: '#f3f6ff', yellow: '#ffcf33', mint: '#6fdcc3', lilac: '#b79bff', pink: '#ff7ab4' }
export const SHAPE_NAMES: Record<BalloonShape, string> = {
  round: 'Round', star: 'Star', heart: 'Heart', rocket: 'Rocket', bulb: 'Light bulb', book: 'Book', house: 'House', camera: 'Camera', trophy: 'Trophy', palette: 'Paint palette', note: 'Music', gamepad: 'Game controller', globe: 'Globe', leaf: 'Leaf', ladybird: 'Ladybird', elephant: 'Elephant',
  lamp: 'Oil lamp', lantern: 'Lantern', colours: 'Colours', kite: 'Kite', moon: 'Moon', snowstar: 'Snowflake', marigold: 'Marigold', mango: 'Mango',
}
export const isFestive = (shape: BalloonShape) => (FESTIVE as readonly string[]).includes(shape)
const PHOTO: Partial<Record<Look, string>> = { coral, lime, white }

/** The front page is always in daylight, whatever sky the visitor has. */
export const Daylight = createContext(false)

/** One balloon. A shape is drawn once in grey and coloured here, so 16 shapes in 7 colours need 16 pictures, not 112. */
export function BalloonArt({ look, shape = 'round', className = '', style }: { look: Look; shape?: BalloonShape; className?: string; style?: CSSProperties }) {
  const dark = useSky() === 'night', day = use(Daylight)
  const photo = shape === 'round' && PHOTO[look]
  if (photo || isFestive(shape) || !BALLOON_SHAPES.includes(shape)) {
    const src = photo ? (dark && !day ? balloons[`night-${look}`]! : photo) : balloons[shape] ?? coral
    return <span aria-hidden className={`art ${className}`} style={style}><img src={src} alt="" draggable={false} loading="lazy" /></span>
  }
  const url = `url("${balloons[shape]}")`
  return <span aria-hidden className={`art tint ${className}`} style={{ ...style, '--art': url, '--look': LOOK_COLORS[look] }}><img src={balloons[shape]} alt="" draggable={false} loading="lazy" /></span>
}
export const Special = ({ name, className = '' }: { name: 'goal' | 'gold' | 'airship' | 'bunch' | 'bunch-arch' | 'bunch-corner' | 'bunch-night' | 'bunch-drifting' | 'bunch-big'; className?: string }) => <img src={balloons[name]} alt="" aria-hidden draggable={false} loading="lazy" className={className} />

export const StickerArt = ({ id, className = '' }: { id: Sticker; className?: string }) => <img src={stickers[id]} alt="" draggable={false} width={320} height={320} loading="lazy" className={className} />
export const avatarUrl = (id: AvatarId) => id.startsWith('photo:') ? `/api/photos/${id.slice(6)}` : avatars[id]
export const badgeUrl = (id: string) => badges[id]!
export const bannerUrl = (id: Banner) => banners[id] ?? skyWide

/** Who chose which picture, so every place that shows a person can find it. */
export const faces = store<Record<string, AvatarId | null>>({})

const party = store(0)
/** One big bunch rises behind everything, once, for something worth it. */
export const celebrate = () => { if (!matchMedia('(prefers-reduced-motion: reduce)').matches) party.set(party.get() + 1) }
export function Party() {
  const n = party.use(), at = useRef<HTMLDivElement>(null)
  useEffect(() => { if (n) at.current?.showPopover() }, [n])
  return n ? <div key={n} ref={at} popover="manual" aria-hidden className="party" onAnimationEnd={(e) => e.currentTarget.hidePopover()}><Special name="bunch-big" /></div> : null
}
