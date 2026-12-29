import { useMutation } from '@tanstack/react-query'
import { X } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { api, queries } from './api.ts'
import { connected } from './live.ts'
import { Link, useLocation } from 'react-router'
import { toast } from 'sonner'
import type { Status } from '@collabtask/shared'
import { clock, localDay, when } from './format.ts'
import type { AvatarId, BalloonShape, Look as BalloonLook } from '@collabtask/shared'
import { avatarUrl, BalloonArt, faces } from './art.tsx'
import plane from './assets/plane.webp'
import puffChat from './assets/puff/chat.webp'
import puffSearch from './assets/puff/search.webp'
import puffTasks from './assets/puff/tasks.webp'
import sleepy from './assets/stickers/lift/goodnight.webp'

const BUTTON = 'press inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-5 font-bold whitespace-nowrap disabled:opacity-60'
const LOOKS = {
  main: 'bg-solid text-white hover:bg-solid-soft',
  bright: 'bg-lime text-deep hover:bg-white',
  quiet: 'bg-panel text-ink ring-1 ring-inset ring-line hover:bg-mist',
  bare: 'text-ink hover:bg-haze',
  glass: 'bg-white/15 text-white hover:bg-white/25',
  danger: 'bg-danger text-white hover:bg-solid',
}
type Look = { look?: keyof typeof LOOKS }

export const Button = ({ look = 'main', className = '', ...props }: ComponentProps<'button'> & Look) => (
  <button type="button" className={`${BUTTON} ${LOOKS[look]} ${className}`} {...props} />
)
export const ButtonLink = ({ look = 'main', className = '', ...props }: ComponentProps<typeof Link> & Look) => (
  <Link className={`${BUTTON} ${LOOKS[look]} ${className}`} {...props} />
)

export const INPUT = 'min-h-11 w-full rounded-2xl bg-panel px-4 ring-1 ring-inset ring-field placeholder:text-soft'

export function Field({ label, hint, ...props }: ComponentProps<'input'> & { label: string; hint?: string }) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block font-bold">{label}</label>
      <input id={id} className={INPUT} aria-describedby={hint ? `${id}-hint` : undefined} {...props} />
      {hint && <p id={`${id}-hint`} className="mt-1.5 text-sm text-soft">{hint}</p>}
    </div>
  )
}

export const ErrorNote = ({ children }: { children: ReactNode }) =>
  children ? <p role="alert" className="rounded-2xl bg-coral-soft px-4 py-2.5 text-brick">{children}</p> : null

export const Loading = ({ label = 'Loading' }: { label?: string }) => {
  // A server that has been asleep needs up to a minute. Without a word, that looks broken.
  const [long, setLong] = useState(false)
  useEffect(() => { const t = setTimeout(() => setLong(true), 5000); return () => clearTimeout(t) }, [])
  // The shape of what is coming, instead of a word that jumps out of the way.
  if (!long) return <div role="status" className="waiting p-3"><span className="sr-only">{label}…</span><i /><i /><i /></div>
  return <div role="status" className="settle flex items-center gap-5 p-8"><img src={sleepy} alt="" width={320} height={320} className="size-24 shrink-0" /><p className="max-w-xs text-soft"><strong className="block text-lg text-ink">Waking CollabTask up</strong>After a quiet spell this can take a minute.</p></div>
}

const initials = (name: string) => {
  const words = name.trim().split(/\s+/)
  return [words[0], words.length > 1 ? words.at(-1) : ''].map((w) => [...(w ?? '')][0] ?? '').join('').toUpperCase()
}
// The same person always gets the same colour.
const COLORS = ['#a9c7ff', '#c5f82a', '#ffb09e', '#ffd84a', '#cdb8ff', '#8fe6d0']
const colorOf = (name: string) => COLORS[[...name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % COLORS.length]
/** Give the id where you have it, so their own picture shows. */
export const Avatar = ({ name, id, picture, online, className = 'size-10' }: { name: string; id?: string | null; picture?: AvatarId | null; online?: boolean; className?: string }) => {
  const all = faces.use(), face = picture ?? (id ? all[id] : null)
  return (
  <span aria-hidden style={{ backgroundColor: face ? undefined : colorOf(name) }} className={`relative grid shrink-0 place-items-center rounded-full text-sm font-bold text-deep ${className}`}>
    {face ? <img src={avatarUrl(face)} alt="" draggable={false} className="size-full rounded-full object-cover" /> : initials(name)}
    {online && <span className="absolute -right-0.5 -bottom-0.5 size-3 rounded-full bg-[#1fae54] ring-2 ring-panel" />}
  </span>
  )
}
export const TeamBadge = ({ name, color, className = 'size-10 rounded-xl' }: { name: string; color: string; className?: string }) => (
  <span aria-hidden style={{ backgroundColor: color }} className={`grid shrink-0 place-items-center font-extrabold text-deep ${className}`}>{initials(name)}</span>
)

export const Balloon = ({ look, shape }: { look: BalloonLook; shape?: BalloonShape }) => <div className="bal" aria-hidden><BalloonArt look={look} shape={shape} /><div className="str" /></div>
/** The same balloon, small, next to a project's name. */
export const MiniBalloon = ({ look, shape }: { look: BalloonLook; shape?: BalloonShape }) => <span className="mini"><BalloonArt look={look} shape={shape} /></span>

export const Tick = ({ done, label, onChange, disabled }: { done: boolean; label: string; onChange: () => void; disabled?: boolean }) => (
  <button type="button" role="checkbox" aria-checked={done} aria-label={label} disabled={disabled} onClick={onChange} className="tick">
    <svg viewBox="0 0 24 24" aria-hidden><path d="M5 12.5l5 5L19.5 7" /></svg>
  </button>
)

export const Logo = () => (
  <span className="inline-flex items-center gap-2.5 text-xl font-extrabold tracking-[-0.035em] [font-stretch:112%]">
    <svg aria-hidden viewBox="0 0 32 32" className="size-8"><path className="fill-solid" d="M12 2h8a12 12 0 0 1 0 24h-6l-7 5 1-6.700A12 12 0 0 1 12 2z" /><path d="M10 14l4.500 4.500L22 10" fill="none" className="stroke-lime" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" /></svg>CollabTask
  </span>
)

/** A task's box to tick. Shows the new state at once, and goes back if it could not be saved. */
export function TaskTick({ task, disabled, onTicked }: { task: { id: string; title: string; done: boolean }; disabled?: boolean; onTicked?: (done: boolean) => void }) {
  const act = useMutation({
    mutationFn: (done: boolean) => api('POST', `/tasks/${task.id}/done`, { done }),
    onMutate: (done) => onTicked?.(done),
    onSuccess: () => { if (!connected.get()) void queries.invalidateQueries() },
    onError: (error, done) => { onTicked?.(!done); toast(error.message) },
  })
  const done = act.isPending ? act.variables : task.done
  return <Tick done={done} label={`Done: ${task.title}`} disabled={disabled || act.isPending} onChange={() => act.mutate(!done)} />
}

/** A small menu next to the button that opens it. */
export function Menu({ label, button, className = '', wide, children }: { label: string; button: ReactNode; className?: string; /** Room for more than one column. */ wide?: boolean; children: ReactNode }) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  return (
    <>
      <button ref={trigger} type="button" popoverTarget={id} aria-label={label} className={className}>{button}</button>
      <div
        id={id} popover="auto" onClick={(e) => e.currentTarget.hidePopover()}
        onBeforeToggle={(e) => {
          if (e.newState !== 'open') return
          const at = trigger.current!.getBoundingClientRect(), style = e.currentTarget.style
          const below = innerHeight - at.bottom, low = below < 340 && at.top > below, right = at.left > innerWidth / 2
          style.maxHeight = `${(low ? at.top : below) - 18}px`
          style.transformOrigin = `${low ? 'bottom' : 'top'} ${right ? 'right' : 'left'}`
          style.top = low ? 'auto' : `${at.bottom + 6}px`
          style.bottom = low ? `${innerHeight - at.top + 6}px` : 'auto'
          style.left = right ? 'auto' : `${Math.max(8, at.left)}px`
          style.right = right ? `${Math.max(8, innerWidth - at.right)}px` : 'auto'
        }}
        className={`menu scroll-thin ${wide ? 'menu-wide' : ''}`}
      >{children}</div>
    </>
  )
}
export const MENU_ITEM = 'flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left font-semibold hover:bg-mist'

/** Goes first inside a menu or a row of tabs. It slides to whichever one is open, so your eye can follow. */
export function Glide({ className, on = '[aria-current]' }: { className: string; on?: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const pill = ref.current!, box = pill.parentElement!
    const place = () => {
      const to = box.querySelector<HTMLElement>(on)
      pill.style.opacity = to ? '1' : '0'
      if (!to) return
      // Where it will rest, not where it is while something is still sliding in.
      let x = 0, y = 0
      for (let at: HTMLElement | null = to; at && at !== box; at = at.offsetParent as HTMLElement | null) { x += at.offsetLeft; y += at.offsetTop }
      pill.style.transform = `translate(${x}px, ${y}px)`
      pill.style.width = `${to.offsetWidth}px`
      pill.style.height = `${to.offsetHeight}px`
      // Only from the second time on: on arrival it is simply there.
      requestAnimationFrame(() => pill.classList.add('glide'))
    }
    place()
    // The list grows as groups and projects load, and that moves everything below them.
    const size = new ResizeObserver(place), changed = new MutationObserver(place)
    size.observe(box)
    changed.observe(box, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-current', 'aria-selected'] })
    return () => { size.disconnect(); changed.disconnect() }
  }, [on])
  return <span ref={ref} aria-hidden className={`pointer-events-none absolute top-0 left-0 -z-1 ${className}`} />
}

export function Tabs({ label, children }: { label: string; children: ReactNode }) {
  const nav = useRef<HTMLElement>(null)
  const { pathname } = useLocation()
  // On a phone the open tab can be off to the side.
  useLayoutEffect(() => {
    const on = nav.current?.querySelector<HTMLElement>('[aria-current]')
    if (on) nav.current!.scrollLeft = on.offsetLeft - nav.current!.offsetLeft - (nav.current!.clientWidth - on.offsetWidth) / 2
  }, [pathname])
  return <nav ref={nav} aria-label={label} className="scroll-thin relative isolate flex gap-1 overflow-x-auto rounded-full bg-haze p-1"><Glide className="rounded-full bg-panel" />{children}</nav>
}
export const TAB = 'press flex min-h-10 shrink-0 items-center rounded-full px-4 font-bold text-ink-soft not-aria-[current]:hover:bg-panel/60 aria-[current]:text-ink'

export const Count = ({ n, label }: { n: number; label: string }) =>
  n ? <span className="ml-auto grid min-w-6 place-items-center rounded-full bg-coral px-1.5 text-sm font-extrabold text-deep"><span className="sr-only">{label} </span>{n > 99 ? '99+' : n}</span> : null

export const Failed = ({ error, retry }: { error: Error; retry: () => void }) => (
  <div className="max-w-xl space-y-4 p-6"><ErrorNote>{error.message}</ErrorNote><Button onClick={retry}>Try again</Button></div>
)

/** Nothing here yet: say what goes here and how to start. */
const EMPTY_ART = { plane, chat: puffChat, tasks: puffTasks, search: puffSearch }
export const Empty = ({ title, art = 'plane', children }: { title: string; art?: keyof typeof EMPTY_ART; children?: ReactNode }) => (
  <div className="grid min-h-[min(36rem,68dvh)] place-content-center justify-items-center rounded-3xl bg-panel px-6 py-12 text-center">
    <img src={EMPTY_ART[art]} alt="" className={`float mb-6 ${art === 'plane' ? 'w-52' : 'w-64'}`} />
    <h2 className="text-2xl">{title}</h2>
    <div className="mt-3 max-w-md space-y-5 text-soft">{children}</div>
  </div>
)

/** Every page uses all the room there is. Its cards then sit side by side where they fit: see "fit" in the styles. */
export const Page = ({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) => (
  <div className="sheet">
    <title>{`${title} | CollabTask`}</title>
    <header className="mb-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-1 pt-3">
      <h1 className="text-4xl sm:text-5xl">{title}</h1>
      {action}
    </header>
    {children}
  </div>
)

/** Runs a change, says what happened, and shows the reason if it didn't work. */
export function useAct<T = void>(done?: string) {
  return useMutation({
    mutationFn: (run: () => Promise<T>) => run(),
    onSuccess: () => {
      if (done) toast(done)
      // Normally the live update refreshes the page. Without a connection, do it here.
      if (!connected.get()) void queries.invalidateQueries()
    },
    onError: (error) => void toast(error.message),
  })
}

export const Dialog = ({ title, hideTitle, onClose, side, children }: { title: string; /** For a window that shows its name in its own way. */ hideTitle?: boolean; onClose: () => void; side?: boolean; children: ReactNode }) => {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useLayoutEffect(() => {
    ref.current?.showModal()
    // Browsers would pick the Close button. A window with something to fill in starts there.
    if (!side) ref.current?.querySelector<HTMLElement>('input, textarea, select')?.focus()
  }, [])
  return (
    <dialog
      ref={ref} aria-labelledby={id} onClose={onClose}
      onClick={(e) => e.target === ref.current && ref.current?.close()}
      className={side
        ? 'side scroll-thin m-0 ml-auto h-dvh max-h-none w-[min(46rem,100vw)] max-w-none overflow-y-auto bg-panel text-ink sm:rounded-l-4xl'
        : 'scroll-thin m-auto max-h-[90dvh] w-[min(34rem,calc(100vw-1.5rem))] overflow-y-auto rounded-4xl bg-panel text-ink'}
    >
      <div className="p-5 sm:p-7">
        <header className={`mb-5 flex items-start justify-between gap-4 ${hideTitle ? 'relative z-10 h-11' : ''}`}>
          <h2 id={id} className={hideTitle ? 'sr-only' : 'text-2xl break-words sm:text-3xl'}>{title}</h2>
          <form method="dialog" className="ml-auto"><button aria-label="Close" className={`press -mt-1 -mr-2 grid size-11 place-items-center rounded-full hover:bg-mist ${hideTitle ? 'bg-panel' : ''}`}><X aria-hidden /></button></form>
        </header>
        {children}
      </div>
    </dialog>
  )
}

/** A button that asks first, for anything that can't be undone. */
export function ConfirmButton({ title, detail, action, onConfirm, children, ...props }: Omit<ComponentProps<typeof Button>, 'onClick' | 'action'> & {
  title: string
  detail: string
  action: string
  onConfirm: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const id = useId()
  return (
    <>
      <Button {...props} onClick={() => dialog.current?.showModal()}>{children}</Button>
      <dialog ref={dialog} aria-labelledby={id} className="m-auto w-[min(26rem,calc(100vw-2rem))] rounded-4xl bg-panel p-7 text-ink">
        <h2 id={id} className="text-2xl">{title}</h2>
        <p className="mt-3 text-soft">{detail}</p>
        <form method="dialog" className="mt-6 flex justify-end gap-2">
          <Button type="submit" look="quiet">Keep</Button>
          <Button type="submit" look="danger" onClick={onConfirm}>{action}</Button>
        </form>
      </dialog>
    </>
  )
}

export const LegalLinks = () => (
  <nav aria-label="Policies" className="flex flex-wrap gap-x-5 gap-y-1">
    {[['/privacy', 'Privacy'], ['/cookies', 'Cookies'], ['/terms', 'Terms']].map(([to, name]) => <Link key={to} to={to!} className="py-2 underline-offset-4 hover:underline">{name}</Link>)}
  </nav>
)

export const StatusText = ({ status: s }: { status: Status }) => (
  <>{s.text}{s.until && ` until ${localDay(new Date(s.until)) === localDay() ? clock(s.until) : when(s.until).replace(/^To/, 'to')}`}{s.quiet && '. Alerts are off'}</>
)
