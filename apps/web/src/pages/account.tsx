import { PASSWORD_MAX, passwordChecks, safeNextPath, TERMS_VERSION } from '@collabtask/shared'
import { useQuery } from '@tanstack/react-query'
import { Check } from 'lucide-react'
import { useId, useState, type FormEvent, type ReactNode } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { api, type ApiError, auth, configQuery, queries } from '../api.ts'
import { Special } from '../art.tsx'
import plane from '../assets/plane.webp'
import { wasAsleep } from '../wake.ts'
import { Button, ErrorNote, Field, INPUT, Logo } from '../ui.tsx'

export function Split({ title, aside, children }: { title: string; aside: ReactNode; children: ReactNode }) {
  return (
    <div className="grid min-h-dvh grid-rows-[auto_1fr] bg-panel lg:grid-cols-2 lg:grid-rows-1">
      <title>{`${title} | CollabTask`}</title>
      <aside className="sky on-sky m-2.5 mb-0 flex h-40 flex-col justify-center overflow-hidden rounded-4xl max-lg:items-end lg:order-2 lg:m-2.5 lg:h-auto">
        <img src={plane} alt="" width={1100} height={593} className="plane-in mr-6 w-52 lg:hidden" />
        <div className="hidden h-full flex-col justify-center lg:flex">{aside}</div>
      </aside>
      <main className="flex flex-col px-5 py-5 sm:px-10">
        <Link to="/" className="self-start rounded-2xl max-lg:hidden"><Logo /></Link>
        <div className="mx-auto my-auto w-full max-w-md py-6 lg:py-10">
          <h1 className="text-5xl break-words">{title}</h1>
          <div className="mt-8 space-y-5">{children}</div>
        </div>
      </main>
    </div>
  )
}
const aside = (
  <div className="relative flex h-full flex-col justify-between p-12">
    <p className="text-[clamp(3rem,5.6vw,6rem)] leading-[0.88] font-[840] tracking-[-0.045em] [font-stretch:125%]">Get it off the ground.</p>
    <img src={plane} alt="" width={1100} height={593} className="plane-in w-[min(36rem,90%)] self-center" />
  </div>
)

const welcome = (
  <div className="relative h-full p-12">
    <p className="text-[clamp(3rem,5.6vw,6rem)] leading-[0.88] font-[840] tracking-[-0.045em] [font-stretch:125%]">Get it off the ground.</p>
    <Special name="bunch-corner" className="absolute right-0 bottom-0 w-[min(38rem,78%)]" />
  </div>
)

/** A new password, with each rule ticked off as you type. The server checks the same rules again. */
export function NewPassword({ label = 'Password', name = 'password', about }: { label?: string; name?: string; about: { name?: string; email?: string } }) {
  const id = useId()
  const [value, setValue] = useState('')
  const [shown, setShown] = useState(false)
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block font-bold">{label}</label>
      <div className="relative">
        <input id={id} name={name} type={shown ? 'text' : 'password'} value={value} onChange={(e) => setValue(e.target.value)} autoComplete="new-password" maxLength={PASSWORD_MAX * 2} required aria-describedby={`${id}-rules`} className={`${INPUT} pr-20`} />
        <button type="button" aria-pressed={shown} aria-label="Show password" onClick={() => setShown(!shown)} className="press absolute inset-y-1 right-1 rounded-xl px-3 font-bold hover:bg-mist">{shown ? 'Hide' : 'Show'}</button>
      </div>
      <ul id={`${id}-rules`} className="mt-2.5 space-y-1.5">
        {passwordChecks(value, about).map((c) => (
          <li key={c.rule} className={`flex items-center gap-2.5 text-[0.95rem] ${c.ok ? 'font-semibold' : 'text-soft'}`}>
            <span aria-hidden className={`grid size-5 shrink-0 place-items-center rounded-md transition-colors ${c.ok ? 'bg-lime text-deep' : 'border-2 border-line'}`}>{c.ok && <Check className="size-3.5" strokeWidth={3.6} />}</span>{c.rule}<span className="sr-only">{c.ok ? ' (done)' : ' (not yet)'}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-sm text-soft">Spaces are welcome. Four unrelated words are easy to remember and hard to guess.</p>
    </div>
  )
}

/** Runs a form action, showing one plain error and blocking double submits. */
export function useSubmit(action: (values: Record<string, string>) => Promise<{ error: { message?: string; status: number } | null }>) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    const values = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>
    const result = await action(values).catch(() => ({ error: { status: 0 as number, message: "Can't reach CollabTask. Check your connection, then try again." } }))
    if (result.error) {
      setError(result.error.status === 429 ? 'Too many tries from your internet connection. Wait a few minutes, then try again.' : wasAsleep(result.error.status) ? 'CollabTask is taking longer than usual to wake up. Wait a minute, then try again.' : result.error.message ?? 'Something went wrong. Try again.')
    }
    setBusy(false)
  }
  return { error, busy, onSubmit }
}

function useNext() {
  const [params] = useSearchParams()
  return { next: safeNextPath(params.get('next')), query: params.get('next') ? `?next=${encodeURIComponent(params.get('next')!)}` : '' }
}

export function SignIn() {
  const { next, query } = useNext()
  const session = auth.useSession()
  const form = useSubmit(async ({ email, password }) => {
    const result = await auth.signIn.email({ email: email!, password: password! })
    queries.removeQueries({ predicate: (q) => q.queryKey[0] !== 'config' })
    return result
  })
  if (session.data) return <Navigate to={next} replace />
  return (
    <Split title="Sign in" aside={aside}>
      <form onSubmit={form.onSubmit} className="space-y-5">
        <Field label="Email" name="email" type="email" autoComplete="email" required />
        <Field label="Password" name="password" type="password" autoComplete="current-password" required />
        <ErrorNote>{form.error}</ErrorNote>
        <Button type="submit" disabled={form.busy} className="w-full">{form.busy ? 'Signing in…' : 'Sign in'}</Button>
      </form>
      <p className="text-soft">Forgot your password? <Link to="/recover" className="font-bold text-ink underline underline-offset-4">Use your recovery code</Link></p>
      <p className="text-soft">New here? <Link to={`/sign-up${query}`} className="font-bold text-ink underline underline-offset-4">Create your account</Link></p>
    </Split>
  )
}

/** The way back in without a password or an email service: the code they saved from their account page. */
export function Recover() {
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const form = useSubmit(async ({ code, password }) => {
    try {
      await api('POST', '/recover', { email, code, password })
      toast('Your password is changed. Sign in with the new one.')
      navigate('/sign-in')
      return { error: null }
    } catch (error) { return { error: { status: (error as ApiError).status, message: (error as Error).message } } }
  })
  return (
    <Split title="Get back in" aside={aside}>
      <p>Use the recovery code you saved from your account page. It works once, and signs you out everywhere else.</p>
      <form onSubmit={form.onSubmit} className="space-y-5">
        <Field label="Email" name="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <Field label="Recovery code" name="code" required autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={60} hint="Five groups of five letters and numbers." />
        <NewPassword label="New password" about={{ email }} />
        <ErrorNote>{form.error}</ErrorNote>
        <Button type="submit" disabled={form.busy} className="w-full">{form.busy ? 'Checking…' : 'Change my password'}</Button>
      </form>
      <p className="text-soft">No code? Without one, nobody can let you back in. You can <Link to="/sign-up" className={LINK}>make a new account</Link> with another email, and ask your team to invite you again.</p>
    </Split>
  )
}

/** This page and the server come from different versions, for example in the minutes after an update. */
const BETWEEN = "CollabTask is being updated, so new accounts can't be made yet. Your details are fine. Wait a few minutes, refresh this page, then try again."

const LINK = 'font-bold text-ink underline underline-offset-4'

export function SignUp() {
  const { next, query } = useNext()
  const session = auth.useSession()
  const [about, setAbout] = useState({ name: '', email: '' })
  // Asked again on every visit, so the notice goes away by itself once both match.
  const config = useQuery({ ...configQuery, staleTime: 0 })
  const between = !!config.data && config.data.termsVersion !== TERMS_VERSION
  const form = useSubmit(async ({ name, email, password, organization }) => {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email!.trim())) return { error: { status: 400, message: 'Check your email. It should look like name@example.com.' } }
    const wrong = passwordChecks(password!, about).find((c) => !c.ok)
    if (wrong) return { error: { status: 400, message: wrong.problem } }
    if (between && (await config.refetch()).data?.termsVersion !== TERMS_VERSION) return { error: { status: 0, message: BETWEEN } }
    const input = { name: name!, email: email!, password: password!, organization: organization!, termsVersion: TERMS_VERSION }
    const result = await auth.signUp.email(input)
    if (result.error?.status === 422) return { error: { status: 422, message: 'There is already an account with this email. Sign in instead, or use another email.' } }
    if (result.error?.message?.startsWith('[body.email]')) return { error: { status: 400, message: 'Check your email. It should look like name@example.com.' } }
    queries.removeQueries({ predicate: (q) => q.queryKey[0] !== 'config' })
    return result
  })
  if (session.data) return <Navigate to={next} replace />
  return (
    <Split title="Create your account" aside={welcome}>
      <form onSubmit={form.onSubmit} className="space-y-5">
        <Field label="Your name" name="name" autoComplete="name" maxLength={80} required hint="Your team will see this." value={about.name} onChange={(e) => setAbout({ ...about, name: e.target.value })} />
        <Field label="Email" name="email" type="email" autoComplete="email" required value={about.email} onChange={(e) => setAbout({ ...about, email: e.target.value })} />
        <Field label="Organisation (optional)" name="organization" autoComplete="organization" maxLength={80} hint="Your company, school or club. Your team will see this too." />
        <NewPassword about={about} />
        <label className="flex min-h-11 cursor-pointer items-start gap-3">
          <input type="checkbox" required className="mt-0.5 size-5 shrink-0" />
          <span>I agree to the <Link to="/terms" target="_blank" className={LINK}>terms</Link> and have read the <Link to="/privacy" target="_blank" className={LINK}>privacy policy</Link>.</span>
        </label>
        <ErrorNote>{form.error || (between ? BETWEEN : '')}</ErrorNote>
        <Button type="submit" disabled={form.busy} className="w-full">{form.busy ? 'Creating your account…' : 'Create account'}</Button>
      </form>
      <p className="text-soft">Already have an account? <Link to={`/sign-in${query}`} className={LINK}>Sign in</Link></p>
    </Split>
  )
}
