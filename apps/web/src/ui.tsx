import { useId, useRef, type ComponentProps, type ReactNode } from 'react'
import { Link } from 'react-router'

const BUTTON = 'press inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 font-semibold disabled:opacity-60'
const LOOKS = {
  main: 'bg-pine text-white hover:bg-pine-soft',
  bright: 'bg-marigold text-pine hover:bg-honey',
  quiet: 'bg-white text-pine ring-1 ring-inset ring-line hover:bg-mist',
  bare: 'text-pine hover:bg-haze',
  danger: 'bg-brick text-white hover:bg-pine',
}
type Look = { look?: keyof typeof LOOKS }

export const Button = ({ look = 'main', className = '', ...props }: ComponentProps<'button'> & Look) => (
  <button type="button" className={`${BUTTON} ${LOOKS[look]} ${className}`} {...props} />
)
export const ButtonLink = ({ look = 'main', className = '', ...props }: ComponentProps<typeof Link> & Look) => (
  <Link className={`${BUTTON} ${LOOKS[look]} ${className}`} {...props} />
)

export const INPUT = 'min-h-11 w-full rounded-xl bg-white px-3.5 ring-1 ring-inset ring-line placeholder:text-moss'

export function Field({ label, hint, ...props }: ComponentProps<'input'> & { label: string; hint?: string }) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block font-semibold">{label}</label>
      <input id={id} className={INPUT} aria-describedby={hint ? `${id}-hint` : undefined} {...props} />
      {hint && <p id={`${id}-hint`} className="mt-1.5 text-sm text-moss">{hint}</p>}
    </div>
  )
}

export const ErrorNote = ({ children }: { children: ReactNode }) =>
  children ? <p role="alert" className="rounded-xl bg-blush px-3.5 py-2.5 text-brick">{children}</p> : null

export const Loading = ({ label = 'Loading' }: { label?: string }) => (
  <p role="status" className="p-8 text-moss">{label}…</p>
)

const initials = (name: string) => {
  const words = name.trim().split(/\s+/)
  return [words[0], words.length > 1 ? words.at(-1) : ''].map((w) => [...(w ?? '')][0] ?? '').join('').toUpperCase()
}
export const Avatar = ({ name, className = 'size-11' }: { name: string; className?: string }) => (
  <span aria-hidden className={`grid shrink-0 place-items-center rounded-full bg-pine font-semibold text-white ${className}`}>{initials(name)}</span>
)
export const TeamBadge = ({ name, color, className = 'size-11 rounded-xl text-lg' }: { name: string; color: string; className?: string }) => (
  <span aria-hidden style={{ backgroundColor: color }} className={`grid shrink-0 place-items-center font-bold text-white ${className}`}>{initials(name)}</span>
)

/** The marigold line that ties one thing to another. */
export const Thread = ({ className = '' }: { className?: string }) => (
  <svg aria-hidden viewBox="0 0 240 40" preserveAspectRatio="none" fill="none" className={`thread ${className}`}>
    <path vectorEffect="non-scaling-stroke" d="M0 20C40 20 40 4 80 4s40 32 80 32 40-16 80-16" stroke="var(--color-marigold)" strokeWidth={4} strokeLinecap="round" />
  </svg>
)

export const Logo = () => (
  <span className="inline-flex items-center gap-2.5 text-lg font-bold tracking-tight">
    <img src="/icon.svg" alt="" className="size-8" />CollabTask
  </span>
)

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
      <dialog ref={dialog} aria-labelledby={id} className="m-auto w-[min(26rem,calc(100vw-2rem))] rounded-2xl bg-white p-6 text-pine">
        <h2 id={id} className="text-2xl">{title}</h2>
        <p className="mt-3 text-moss">{detail}</p>
        <form method="dialog" className="mt-6 flex justify-end gap-2">
          <Button type="submit" look="quiet">Keep</Button>
          <Button type="submit" look="danger" onClick={onConfirm}>{action}</Button>
        </form>
      </dialog>
    </>
  )
}
