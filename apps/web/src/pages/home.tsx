import { Link, useRouteError } from 'react-router'
import { auth } from '../api.ts'
import { ButtonLink, Logo, Thread } from '../ui.tsx'

// Phase 1 front door. The full landing page, with the live demo, comes in phase 5.
export function Home() {
  const signedIn = !!auth.useSession().data
  return (
    <div className="on-pine flex min-h-dvh flex-col bg-pine text-white">
      <header className="mx-auto flex w-full max-w-6xl items-center justify-between px-5 py-5">
        <Logo />
        {!signedIn && <Link to="/sign-in" className="rounded-lg px-3 py-2 font-semibold hover:bg-pine-soft">Sign in</Link>}
      </header>
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col justify-center px-5 pb-20">
        <h1 className="text-[clamp(3.25rem,11vw,8.5rem)] leading-[0.9]">
          Say it once.
          <Thread className="my-4 h-10 w-full sm:my-6 sm:h-16" />
          <span className="block text-right">Watch it get done.</span>
        </h1>
        <div className="mt-12 flex flex-wrap items-center gap-3">
          {signedIn ? (
            <ButtonLink look="bright" to="/app">Open CollabTask</ButtonLink>
          ) : (
            <>
              <ButtonLink look="bright" to="/sign-up">Create your account</ButtonLink>
              <ButtonLink look="bare" to="/join" className="text-white hover:bg-pine-soft">I have an invite code</ButtonLink>
            </>
          )}
        </div>
      </main>
    </div>
  )
}

function Message({ title, detail }: { title: string; detail: string }) {
  return (
    <main className="mx-auto max-w-xl px-5 py-24">
      <h1 className="text-5xl">{title}</h1>
      <p className="mt-4 text-lg text-moss">{detail}</p>
      <ButtonLink to="/app" reloadDocument className="mt-8">Go to your team</ButtonLink>
    </main>
  )
}
export const NotFound = () => <Message title="There's no page here" detail="The address may be mistyped, or the page may have moved." />
export function PageError() {
  console.error(useRouteError())
  return <Message title="This page stopped working" detail="Your work is saved. Opening your team again usually fixes it." />
}
