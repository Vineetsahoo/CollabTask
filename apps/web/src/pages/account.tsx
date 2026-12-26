import { safeNextPath } from '@collabtask/shared'
import { useQuery } from '@tanstack/react-query'
import { useState, type FormEvent, type ReactNode } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { auth, configQuery, queries } from '../api.ts'
import plane from '../assets/plane.webp'
import { Button, ErrorNote, Field, Loading, Logo } from '../ui.tsx'

export function Split({ title, aside, children }: { title: string; aside: ReactNode; children: ReactNode }) {
  return (
    <div className="grid min-h-dvh grid-rows-[auto_1fr] bg-white lg:grid-cols-2 lg:grid-rows-1">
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

const ERRORS: Record<string, string> = {
  account_not_linked: 'This email already has a password. Sign in with your password instead.',
  access_denied: 'Google sign-in was cancelled.',
}

/** Runs a form action, showing one plain error and blocking double submits. */
function useSubmit(action: (values: Record<string, string>) => Promise<{ error: { message?: string; status: number } | null }>) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    const values = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>
    const result = await action(values).catch(() => ({ error: { status: 0 as number, message: "Can't reach CollabTask. Check your connection, then try again." } }))
    if (result.error) {
      setError(result.error.status === 429 ? 'Too many tries. Wait a minute, then try again.' : result.error.message ?? 'Something went wrong. Try again.')
    }
    setBusy(false)
  }
  return { error, busy, onSubmit }
}

function useNext() {
  const [params] = useSearchParams()
  return { next: safeNextPath(params.get('next')), failure: params.get('error'), query: params.get('next') ? `?next=${encodeURIComponent(params.get('next')!)}` : '' }
}

function Google({ next, page }: { next: string; page: string }) {
  const { data: config } = useQuery(configQuery)
  if (!config?.google) return null
  const start = async () => {
    const { error } = await auth.signIn.social({ provider: 'google', callbackURL: next, errorCallbackURL: `${page}?next=${encodeURIComponent(next)}` })
    if (error) toast("Couldn't open Google. Try again.")
  }
  return (
    <>
      <Button look="quiet" className="w-full" onClick={start}>
        <svg aria-hidden viewBox="0 0 48 48" className="size-5">
          <path fill="#EA4335" d="M24 9.5c3.5 0 6.700 1.200 9.200 3.600l6.900-6.900C35.900 2.400 30.500 0 24 0 14.600 0 6.500 5.400 2.600 13.200l8 6.200C12.400 13.700 17.700 9.500 24 9.500z" />
          <path fill="#4285F4" d="M47 24.500c0-1.600-.2-3.100-.4-4.500H24v9h12.900c-.6 3-2.200 5.500-4.800 7.200l7.700 6C44.400 38 47 31.800 47 24.500z" />
          <path fill="#FBBC05" d="M10.500 28.600a14.500 14.500 0 0 1 0-9.200l-8-6.200a24 24 0 0 0 0 21.600l8-6.200z" />
          <path fill="#34A853" d="M24 48c6.500 0 11.900-2.100 15.900-5.800l-7.700-6c-2.200 1.500-4.900 2.300-8.200 2.300-6.300 0-11.600-4.200-13.500-9.900l-8 6.200C6.500 42.600 14.600 48 24 48z" />
        </svg>
        Continue with Google
      </Button>
      <p className="flex items-center gap-3 text-soft before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">or</p>
    </>
  )
}

export function SignIn() {
  const { next, failure, query } = useNext()
  const session = auth.useSession()
  const { data: config } = useQuery(configQuery)
  const form = useSubmit(async ({ email, password }) => {
    const result = await auth.signIn.email({ email: email!, password: password! })
    queries.removeQueries({ predicate: (q) => q.queryKey[0] !== 'config' })
    return result
  })
  if (session.data) return <Navigate to={next} replace />
  if (session.isPending) return <Loading />
  return (
    <Split title="Sign in" aside={aside}>
      <Google next={next} page="/sign-in" />
      <form onSubmit={form.onSubmit} className="space-y-5">
        <Field label="Email" name="email" type="email" autoComplete="email" required />
        <Field label="Password" name="password" type="password" autoComplete="current-password" required />
        {config?.email && <Link to="/forgot" className="inline-block font-bold underline underline-offset-4">Forgot your password?</Link>}
        <ErrorNote>{form.error || (failure && (ERRORS[failure] ?? "Google sign-in didn't finish. Try again."))}</ErrorNote>
        <Button type="submit" disabled={form.busy} className="w-full">{form.busy ? 'Signing in…' : 'Sign in'}</Button>
      </form>
      <p className="text-soft">New here? <Link to={`/sign-up${query}`} className="font-bold text-ink underline underline-offset-4">Create your account</Link></p>
    </Split>
  )
}

export function SignUp() {
  const { next, failure, query } = useNext()
  const session = auth.useSession()
  const form = useSubmit(async ({ name, email, password }) => {
    const result = await auth.signUp.email({ name: name!, email: email!, password: password! })
    queries.removeQueries({ predicate: (q) => q.queryKey[0] !== 'config' })
    return result
  })
  if (session.data) return <Navigate to={next} replace />
  if (session.isPending) return <Loading />
  return (
    <Split title="Create your account" aside={aside}>
      <Google next={next} page="/sign-up" />
      <form onSubmit={form.onSubmit} className="space-y-5">
        <Field label="Your name" name="name" autoComplete="name" maxLength={80} required hint="Your team will see this." />
        <Field label="Email" name="email" type="email" autoComplete="email" required />
        <Field label="Password" name="password" type="password" autoComplete="new-password" minLength={10} maxLength={128} required hint="At least 10 characters." />
        <ErrorNote>{form.error || (failure && (ERRORS[failure] ?? "Google sign-in didn't finish. Try again."))}</ErrorNote>
        <Button type="submit" disabled={form.busy} className="w-full">{form.busy ? 'Creating your account…' : 'Create account'}</Button>
      </form>
      <p className="text-soft">Already have an account? <Link to={`/sign-in${query}`} className="font-bold text-ink underline underline-offset-4">Sign in</Link></p>
    </Split>
  )
}

export function ForgotPassword() {
  const [sentTo, setSentTo] = useState('')
  const form = useSubmit(async ({ email }) => {
    const result = await auth.requestPasswordReset({ email: email!, redirectTo: '/reset' })
    if (!result.error) setSentTo(email!)
    return result
  })
  return (
    <Split title="Reset your password" aside={aside}>
      {sentTo ? (
        <p role="status" className="text-lg">If {sentTo} has an account, a reset link is on its way. It works for one hour.</p>
      ) : (
        <form onSubmit={form.onSubmit} className="space-y-5">
          <Field label="Email" name="email" type="email" autoComplete="email" required />
          <ErrorNote>{form.error}</ErrorNote>
          <Button type="submit" disabled={form.busy} className="w-full">Email me a reset link</Button>
        </form>
      )}
      <Link to="/sign-in" className="inline-block font-bold underline underline-offset-4">Back to sign in</Link>
    </Split>
  )
}

export function ResetPassword() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const token = params.get('token')
  const form = useSubmit(async ({ password }) => {
    const result = await auth.resetPassword({ newPassword: password!, token: token! })
    if (!result.error) {
      toast('Password changed. Sign in with your new one.')
      navigate('/sign-in', { replace: true })
    }
    return result
  })
  return (
    <Split title="Choose a new password" aside={aside}>
      {token ? (
        <form onSubmit={form.onSubmit} className="space-y-5">
          <Field label="New password" name="password" type="password" autoComplete="new-password" minLength={10} maxLength={128} required hint="At least 10 characters. You'll be signed out everywhere else." />
          <ErrorNote>{form.error}</ErrorNote>
          <Button type="submit" disabled={form.busy} className="w-full">Change password</Button>
        </form>
      ) : (
        <>
          <ErrorNote>This reset link has expired or was already used.</ErrorNote>
          <Link to="/forgot" className="inline-block font-bold underline underline-offset-4">Get a new link</Link>
        </>
      )}
    </Split>
  )
}
