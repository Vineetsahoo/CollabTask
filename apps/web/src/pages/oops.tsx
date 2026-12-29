import { useEffect } from 'react'
import { useRouteError } from 'react-router'
import { ApiError } from '../api.ts'
import lost from '../assets/puff/oops.webp'
import { sendProblem } from '../problem.ts'
import { ButtonLink } from '../ui.tsx'

function Message({ title, detail }: { title: string; detail: string }) {
  return (
    <main className="mx-auto max-w-xl px-5 py-16 sm:py-24">
      <img src={lost} alt="" width={640} height={386} className="mb-8 w-72" />
      <h1 className="text-5xl">{title}</h1>
      <p className="mt-4 text-lg text-soft">{detail}</p>
      <ButtonLink to="/app" reloadDocument className="mt-8">Go to your team</ButtonLink>
    </main>
  )
}
export const NotFound = () => <Message title="There's no page here" detail="The address may be mistyped, or the page may have moved." />
export function PageError() {
  const error = useRouteError()
  useEffect(() => { console.error(error); if (!(error instanceof ApiError)) sendProblem(error) }, [error])
  return <Message title="This page stopped working" detail="Your work is saved. Opening your team again usually fixes it." />
}
