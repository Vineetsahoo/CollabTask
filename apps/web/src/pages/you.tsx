import { shiftDay, passwordChecks, type Me, type Status } from '@collabtask/shared'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, Download } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'
import { toast } from 'sonner'
import { alertsBlocked, alertsOn, canAlert, turnOffAlerts, turnOnAlerts } from '../alerts.ts'
import { api, type ApiError, auth, configQuery, leaving, meQuery, queries } from '../api.ts'
import { localDay } from '../format.ts'
import { Button, Dialog, ErrorNote, Failed, Field, INPUT, LegalLinks, Loading, Logo, useAct } from '../ui.tsx'
import { EditProfile } from '../profile.tsx'
import { SkyPicker } from '../sky.tsx'
import { dayAndTime, momentHere } from '../when.tsx'
import { NewPassword, useSubmit } from './account.tsx'

export const signOut = async () => {
  // Whoever uses this browser next shouldn't get your alerts.
  await turnOffAlerts().catch(() => {})
  leaving.now = true
  const { error } = await auth.signOut().catch(() => ({ error: true }))
  if (error) {
    leaving.now = false
    return void toast("Can't sign you out right now. Check your connection, then try again.")
  }
  // A fresh page, so nothing you saw stays in this browser's memory.
  location.replace('/')
}
const changed = () => queries.invalidateQueries({ queryKey: ['me'] })

// ---- Status ----
const IDEAS = ['In class', 'In a meeting', 'Focusing', 'On holiday', 'Not well']
export function StatusForm({ status, onDone }: { status: Status | null; onDone?: () => void }) {
  const act = useAct()
  const [text, setText] = useState(status?.text ?? '')
  const [until, setUntil] = useState(status?.until ? 'keep' : 'hour')
  const [time, setTime] = useState('15:00')
  const save = (body: object, said: string) => act.mutate(() => api('PATCH', '/me', body), { onSuccess: () => { toast(said); void changed(); onDone?.() } })
  const ends = () => {
    if (until === 'keep') return status?.until ?? null
    if (until === 'none') return null
    if (until === 'hour') return new Date(Date.now() + 3_600_000).toISOString()
    if (until === 'day') return momentHere(shiftDay(localDay(), 1), '00:00')
    const today = momentHere(localDay(), time)
    return Date.parse(today) > Date.now() ? today : momentHere(shiftDay(localDay(), 1), time)
  }
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); const quiet = new FormData(e.currentTarget).get('quiet') === 'on'; save({ statusText: text, statusUntil: ends(), statusQuiet: quiet }, 'Status set.') }}>
      <div>
        <Field label="What are you up to?" value={text} onChange={(e) => setText(e.target.value)} required maxLength={60} />
        <div className="mt-2 flex flex-wrap gap-1.5">{IDEAS.map((i) => <button key={i} type="button" onClick={() => setText(i)} className="press min-h-9 rounded-full bg-mist px-3.5 text-[0.95rem] font-semibold hover:bg-haze">{i}</button>)}</div>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-40 flex-1 font-bold">Clear it<select value={until} onChange={(e) => setUntil(e.target.value)} className={`${INPUT} mt-1.5 font-medium`}>{status?.until && <option value="keep">{dayAndTime(status.until)}</option>}<option value="hour">In an hour</option><option value="time">At a time</option><option value="day">At the end of today</option><option value="none">When I say so</option></select></label>
        {until === 'time' && <label className="flex-1 font-bold">Time<input type="time" required value={time} onChange={(e) => setTime(e.target.value)} className={`${INPUT} mt-1.5 font-medium`} /></label>}
      </div>
      <label className="flex min-h-11 cursor-pointer items-center justify-between gap-4"><span><strong className="block">Hold my alerts</strong><span className="text-soft">Messages still arrive and still count as unread.</span></span><input type="checkbox" role="switch" name="quiet" defaultChecked={status?.quiet} className="switch" /></label>
      <div className="flex flex-wrap gap-2"><Button type="submit" disabled={act.isPending}>Set status</Button>{status && <Button look="quiet" disabled={act.isPending} onClick={() => { setText(''); save({ statusText: '', statusUntil: null, statusQuiet: false }, 'Status cleared.') }}>Clear status</Button>}</div>
    </form>
  )
}
export function StatusWindow({ onClose }: { onClose: () => void }) {
  const me = useQuery(meQuery)
  return <Dialog title="Your status" onClose={onClose}>{me.data ? <StatusForm status={me.data.status} onDone={onClose} /> : me.isError ? <ErrorNote>{me.error.message}</ErrorNote> : <Loading />}</Dialog>
}

// ---- Account page ----
const Box = ({ title, about, children }: { title: string; about?: ReactNode; children: ReactNode }) => (
  <section aria-label={title} className="rounded-3xl bg-panel p-5 sm:p-7"><h2 className="text-2xl">{title}</h2>{about && <p className="mt-1.5 text-soft">{about}</p>}<div className="mt-5">{children}</div></section>
)

export function Account() {
  const session = auth.useSession()
  const me = useQuery(meQuery)
  return (
    <div className="mx-auto max-w-2xl px-3 pb-16">
      <title>Your account | CollabTask</title>
      <header className="flex items-center justify-between gap-3 py-4"><Link to="/app" className="press flex min-h-11 items-center gap-2 rounded-full pr-4 pl-2 font-bold hover:bg-panel"><ArrowLeft aria-hidden />Back to your team</Link><Logo /></header>
      <h1 className="mt-6 mb-7 px-2 text-5xl">Your account</h1>
      {me.isPending || !session.data ? <Loading /> : !me.data ? <Failed error={me.error!} retry={() => void me.refetch()} /> : (
        <main className="grid grid-cols-1 gap-3">
          <About user={session.data.user} me={me.data} onSaved={() => void session.refetch()} />
          <Box title="Your profile" about="What your teams see when they tap your picture."><EditProfile key={me.data.avatar + me.data.banner} user={session.data.user} me={me.data} /></Box>
          <Box title="Your sky" about="Changes how everything looks, on this device only."><SkyPicker /></Box>
          <Box title="Status" about="Shown next to your name."><StatusForm key={JSON.stringify(me.data.status)} status={me.data.status} /></Box>
          <Alerts me={me.data} />
          <Password user={session.data.user} />
          <Recovery me={me.data} email={session.data.user.email} />
          <Box title="Your data" about="Your messages, tasks, comments, time and details, in one file. Files you uploaded are listed by name. Open them in the app to save them.">
            <a href="/api/me/data" download className="press inline-flex min-h-11 items-center gap-2 rounded-full bg-panel px-5 font-bold ring-1 ring-line ring-inset hover:bg-mist"><Download aria-hidden className="size-5" />Download my data</a>
          </Box>
          <Remove />
        </main>
      )}
      <footer className="mt-6 px-3 font-semibold text-soft"><LegalLinks /></footer>
    </div>
  )
}

function About({ user, me, onSaved }: { user: { name: string; email: string }; me: Me; onSaved: () => void }) {
  const act = useAct('Saved.')
  return (
    <Box title="About you">
      <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); const data = Object.fromEntries(new FormData(e.currentTarget)); act.mutate(() => api('PATCH', '/me', data), { onSuccess: () => { onSaved(); void changed() } }) }}>
        <Field label="Your name" name="name" required maxLength={80} autoComplete="name" defaultValue={user.name} />
        <Field label="Organisation (optional)" name="organization" maxLength={80} autoComplete="organization" defaultValue={me.organization} hint="Your company, school or club. Your team sees this." />
        <div><p className="font-bold">Email</p><p className="mt-1 break-all">{user.email}</p><p className="mt-1 text-sm text-soft">You sign in with this. It can't be changed yet.</p></div>
        <Button type="submit" disabled={act.isPending}>Save changes</Button>
      </form>
    </Box>
  )
}

function Alerts({ me }: { me: Me }) {
  const config = useQuery(configQuery).data
  const [on, setOn] = useState<boolean>()
  const act = useAct()
  const test = useAct('Sent. It should appear in a moment.')
  const quiet = useAct('Saved.')
  useEffect(() => void alertsOn().then(setOn, () => setOn(false)), [])
  const [hours, setHours] = useState(!!me.quietFrom)
  const setQuiet = (body: object) => quiet.mutate(() => api('PATCH', '/me', body), { onSuccess: () => void changed() })
  return (
    <Box title="Alerts" about="A banner on this device for mentions, direct messages, tasks and reminders, even when CollabTask is closed. Each group has its own setting too, in the group's details.">
      {!canAlert ? <p className="rounded-2xl bg-mist px-4 py-3">{isSecureContext ? "This browser can't show alerts. On an iPhone, add CollabTask to your Home Screen first, then open it from there." : 'Alerts need a secure address that starts with https. This copy is open on a plain one.'}</p> : (
        <div className="flex flex-wrap items-center gap-2">
          {on ? <><Button look="quiet" disabled={act.isPending} onClick={() => act.mutate(turnOffAlerts, { onSuccess: () => { setOn(false); toast('Alerts are off on this device.') } })}>Turn off on this device</Button><Button look="bare" disabled={test.isPending} onClick={() => test.mutate(() => api('POST', '/me/devices/test'))}>Send a test</Button></>
            : <Button look="bright" disabled={act.isPending || !config || on === undefined} onClick={() => act.mutate(() => turnOnAlerts(config!.pushKey), { onSuccess: () => { setOn(true); toast('Alerts are on for this device.') } })}>{act.isPending ? 'Turning on…' : 'Turn on alerts here'}</Button>}
          {alertsBlocked() && <p className="basis-full text-soft">Alerts from this site are blocked. Allow them in your browser's site settings first.</p>}
        </div>
      )}
      <div className="mt-6 border-t border-line pt-5">
        <label className="flex min-h-11 cursor-pointer items-center justify-between gap-4"><span><strong className="block">Quiet hours</strong><span className="text-soft">No banners between these times, every day. Nothing is lost: it all waits for you as unread.</span></span><input type="checkbox" role="switch" className="switch" checked={hours} onChange={(e) => { setHours(e.target.checked); setQuiet(e.target.checked ? { quietFrom: '22:00', quietTo: '07:00' } : { quietFrom: null, quietTo: null }) }} /></label>
        {hours && (
          <div className="mt-3 flex flex-wrap gap-3">
            <label className="flex-1 font-bold">From<input type="time" key={me.quietFrom} defaultValue={me.quietFrom ?? '22:00'} onBlur={(e) => { if (e.target.value && e.target.value !== me.quietFrom) setQuiet({ quietFrom: e.target.value }) }} className={`${INPUT} mt-1.5 font-medium`} /></label>
            <label className="flex-1 font-bold">To<input type="time" key={me.quietTo} defaultValue={me.quietTo ?? '07:00'} onBlur={(e) => { if (e.target.value && e.target.value !== me.quietTo) setQuiet({ quietTo: e.target.value }) }} className={`${INPUT} mt-1.5 font-medium`} /></label>
          </div>
        )}
      </div>
    </Box>
  )
}

function Password({ user }: { user: { name: string; email: string } }) {
  const [round, setRound] = useState(0)
  const form = useSubmit(async ({ currentPassword, newPassword }) => {
    const wrong = passwordChecks(newPassword!, user).find((c) => !c.ok)
    if (wrong) return { error: { status: 400, message: wrong.problem } }
    const result = await auth.changePassword({ currentPassword: currentPassword!, newPassword: newPassword!, revokeOtherSessions: true })
    if (!result.error) { toast('Password changed. Every other device was signed out.'); setRound(round + 1) }
    return result
  })
  return (
    <Box title="Password" about="Changing it signs you out everywhere else.">
      <form key={round} onSubmit={form.onSubmit} className="space-y-5">
        <Field label="Current password" name="currentPassword" type="password" autoComplete="current-password" required />
        <NewPassword label="New password" name="newPassword" about={user} />
        <ErrorNote>{form.error}</ErrorNote>
        <Button type="submit" disabled={form.busy}>Change password</Button>
      </form>
    </Box>
  )
}

function Recovery({ me, email }: { me: Me; email: string }) {
  const [code, setCode] = useState('')
  const form = useSubmit(async ({ password }) => {
    try {
      setCode((await api<{ code: string }>('POST', '/me/recovery', { password })).code)
      void changed()
      return { error: null }
    } catch (error) { return { error: { status: (error as ApiError).status, message: (error as Error).message } } }
  })
  const saveFile = () => {
    const url = URL.createObjectURL(new Blob([`CollabTask recovery code\n\nAddress: ${location.origin}/recover\nEmail: ${email}\nCode: ${code}\n\nIt works once. Keep it somewhere only you can reach.\n`], { type: 'text/plain' }))
    Object.assign(document.createElement('a'), { href: url, download: 'collabtask-recovery-code.txt' }).click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return (
    <Box title="Recovery code" about="The only way back in if you forget your password. Keep it on paper or in a password manager, not in CollabTask.">
      {code ? (
        <div className="space-y-4">
          <p className="rounded-2xl bg-lime-soft px-5 py-4 text-center text-xl font-extrabold tracking-wide break-words select-all sm:text-2xl">{code}</p>
          <p className="font-semibold">Save it now. It isn't shown again.</p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => void navigator.clipboard?.writeText(code).then(() => toast('Copied.'), () => toast('Select the code and copy it yourself.'))}>Copy</Button>
            <Button look="quiet" onClick={saveFile}><Download aria-hidden className="size-5" />Save as a file</Button>
            <Button look="bare" onClick={() => setCode('')}>I've saved it</Button>
          </div>
        </div>
      ) : (
        <form onSubmit={form.onSubmit} className="space-y-5">
          <p>{me.recoveryMadeAt ? `You made one on ${new Date(me.recoveryMadeAt).toLocaleDateString('en-GB', { dateStyle: 'long' })}. A new one replaces it.` : "You don't have one yet."}</p>
          <Field label="Confirm your password" name="password" type="password" autoComplete="current-password" required />
          <ErrorNote>{form.error}</ErrorNote>
          <Button type="submit" disabled={form.busy}>{me.recoveryMadeAt ? 'Make a new code' : 'Make my code'}</Button>
        </form>
      )}
    </Box>
  )
}

function Remove() {
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const form = useSubmit(async ({ password }) => {
    const result = await auth.deleteUser({ password: password! })
    if (!result.error) { await turnOffAlerts().catch(() => {}); queries.clear(); toast('Your account is deleted.'); navigate('/', { replace: true }) }
    return result
  })
  return (
    <Box title="Delete account" about="This can't be undone. Your details, files and sign-ins go. Messages you wrote stay for your team, without your name.">
      <Button look="danger" onClick={() => setOpen(true)}>Delete my account</Button>
      {open && (
        <Dialog title="Delete your account?" onClose={() => setOpen(false)}>
          <form onSubmit={form.onSubmit} className="space-y-5">
            <p>You leave every team at once. Download your data first if you want to keep it.</p>
            <Field label="Your password" name="password" type="password" autoComplete="current-password" required />
            <ErrorNote>{form.error}</ErrorNote>
            <div className="flex justify-end gap-2"><Button look="quiet" onClick={() => setOpen(false)}>Keep it</Button><Button type="submit" look="danger" disabled={form.busy}>Delete for good</Button></div>
          </form>
        </Dialog>
      )}
    </Box>
  )
}
