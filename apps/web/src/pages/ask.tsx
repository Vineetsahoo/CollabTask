import type { PublicForm } from '@collabtask/shared'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useParams } from 'react-router'
import { Link } from 'react-router'
import { api } from '../api.ts'
import plane from '../assets/plane.webp'
import { localDay } from '../format.ts'
import { Button, ErrorNote, Field, INPUT, LegalLinks, Loading } from '../ui.tsx'

/** A project's request form, for people without an account. It says nothing about the team behind it. */
export function Ask() {
  const { token = '' } = useParams()
  const form = useQuery({ queryKey: ['ask', token], queryFn: () => api<PublicForm>('GET', `/forms/${encodeURIComponent(token)}`), staleTime: Infinity })
  const send = useMutation({ mutationFn: (values: object) => api('POST', `/forms/${encodeURIComponent(token)}`, values) })
  if (form.isPending) return <Loading label="Opening the form" />
  const title = form.data?.title ?? "This form isn't open"
  return (
    <div className="sky on-sky min-h-dvh px-3 py-8 sm:py-14">
      <title>{`${title} | CollabTask`}</title>
      <main className="mx-auto max-w-xl rounded-4xl bg-panel p-6 text-ink shadow-[0_40px_90px_-30px_#06205e] sm:p-10">
        {send.isSuccess ? (
          <div role="status" className="py-6 text-center">
            <img src={plane} alt="" width={1100} height={593} className="plane-in mx-auto mb-8 w-64" />
            <h1 className="text-5xl">On its way</h1>
            <p className="mx-auto mt-5 max-w-sm text-lg text-soft">The team has your request and will take it from here.</p>
            <Button look="quiet" className="mt-7" onClick={() => send.reset()}>Send another</Button>
          </div>
        ) : (
          <>
            <h1 className="text-4xl break-words sm:text-5xl">{title}</h1>
            {!form.data ? <div className="mt-6"><ErrorNote>{form.error?.message}</ErrorNote></div> : (
              <form className="mt-7 space-y-5" onSubmit={(e) => { e.preventDefault(); send.mutate(Object.fromEntries(new FormData(e.currentTarget))) }}>
                {form.data.intro && <p className="text-lg break-words whitespace-pre-wrap">{form.data.intro}</p>}
                <Field label="What do you need?" name="title" required maxLength={200} />
                <label className="block font-bold">Details (optional)<textarea name="details" maxLength={4000} className={`${INPUT} mt-1.5 field-sizing-content max-h-80 min-h-28 py-2.5 font-medium`} /></label>
                <Field label="When do you need it? (optional)" name="wantedOn" type="date" min={localDay()} />
                <div className="grid gap-5 sm:grid-cols-2">
                  <Field label="Your name" name="name" required maxLength={80} autoComplete="name" />
                  <Field label="Email or phone (optional)" name="contact" maxLength={120} hint="So they can answer you." />
                </div>
                {/* People never see this box. Programs that fill in everything do. */}
                <div aria-hidden className="absolute -left-[999rem]"><label>Leave this empty<input name="website" tabIndex={-1} autoComplete="off" /></label></div>
                <ErrorNote>{send.error?.message}</ErrorNote>
                <Button type="submit" look="bright" className="w-full" disabled={send.isPending}>{send.isPending ? 'Sending…' : 'Send request'}</Button>
                <p className="text-sm text-soft">This goes to the team that gave you the form, and only they can read it. See the <Link to="/privacy" target="_blank" className="font-bold underline underline-offset-4">privacy policy</Link>.</p>
              </form>
            )}
          </>
        )}
      </main>
      <footer className="mx-auto mt-6 flex max-w-xl justify-center font-semibold"><LegalLinks /></footer>
    </div>
  )
}
