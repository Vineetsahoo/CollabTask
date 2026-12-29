import type { Later } from '@collabtask/shared'
import { useQuery } from '@tanstack/react-query'
import { AlarmClock } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { api, channelsQuery, laterQuery, savedQuery } from '../api.ts'
import { Files, Words } from '../compose.tsx'
import { channelName, when } from '../format.ts'
import { useTeam } from '../state.ts'
import { Avatar, Button, ButtonLink, ConfirmButton, Empty, Failed, INPUT, Loading, Page, useAct } from '../ui.tsx'
import { dayAndTime, PickTime } from '../when.tsx'
import { authorOf } from './chat.tsx'
import { RemindWindow } from './talk.tsx'

export function SavedPage() {
  const team = useTeam()
  const later = useQuery(laterQuery(team.id)), saved = useQuery(savedQuery(team.id))
  const [reminding, setReminding] = useState<string>()
  const act = useAct('Taken out of Saved.')
  if (later.isPending || saved.isPending) return <Loading />
  if (!later.data || !saved.data) return <Failed error={(later.error ?? saved.error)!} retry={() => { void later.refetch(); void saved.refetch() }} />
  return (
    <Page title="Saved">
      {!later.data.length && !saved.data.length && <Empty art="search" title="Nothing saved yet"><p>Open a message's menu to save it here, with a reminder if you like. Messages you've set to send later wait here too.</p></Empty>}
      <div className="grid grid-cols-1 gap-3">
        {later.data.length > 0 && <section aria-labelledby="later" className="rounded-3xl bg-panel p-4 sm:p-6"><h2 id="later" className="text-2xl">Going out later</h2><ul className="mt-2 divide-y divide-line">{later.data.map((l) => <Scheduled key={l.id} l={l} />)}</ul></section>}
        {saved.data.length > 0 && (
          <section aria-labelledby="kept" className="rounded-3xl bg-panel p-4 sm:p-6"><h2 id="kept" className="text-2xl">Saved for you</h2><p className="mt-1 text-soft">Only you can see this list.</p>
            <ul className="mt-2 divide-y divide-line">
              {saved.data.map(({ message: m, channelName: name, remindAt }) => (
                <li key={m.id} className="settle flex gap-3 py-4">
                  <Avatar name={authorOf(m)} id={m.author?.userId} />
                  <div className="min-w-0 flex-1">
                    <p><strong>{authorOf(m)}</strong> <span className="text-sm text-soft">in {name}, {when(m.createdAt)}</span></p>
                    <div className="mt-0.5 line-clamp-6 max-w-[75ch] break-words">{m.deleted ? <span className="text-soft italic">This message was deleted.</span> : <Words text={m.body || m.forwarded?.body || ''} mentions={m.mentions} />}</div>
                    <Files files={m.files} />
                    {remindAt && <p className="mt-2 flex items-center gap-2 font-semibold"><AlarmClock aria-hidden className="size-5" />{dayAndTime(remindAt)}</p>}
                    <div className="mt-2 flex flex-wrap gap-1">{!m.deleted && <><ButtonLink look="quiet" to={`/t/${team.id}/chat/${m.channelId}?thread=${m.parentId ?? m.id}`}>Open</ButtonLink><Button look="bare" onClick={() => setReminding(m.id)}>{remindAt ? 'Change reminder' : 'Remind me'}</Button></>}<Button look="bare" disabled={act.isPending} onClick={() => act.mutate(() => api('DELETE', `/messages/${m.id}/save`))}>Done with it</Button></div>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
      {reminding && <RemindWindow m={{ id: reminding }} onClose={() => setReminding(undefined)} />}
    </Page>
  )
}

function Scheduled({ l }: { l: Later }) {
  const team = useTeam()
  const channel = useQuery(channelsQuery(team.id)).data?.find((c) => c.id === l.channelId)
  const [open, setOpen] = useState<'words' | 'time' | null>(null)
  const act = useAct()
  const save = (body: object, said: string) => act.mutate(() => api('PATCH', `/later/${l.id}`, body), { onSuccess: () => { toast(said); setOpen(null) } })
  return (
    <li className="settle py-4">
      <p className="font-bold">{l.problem ? <span className="text-brick">Not sent</span> : dayAndTime(l.sendAt)}<span className="font-medium text-soft"> to {channel ? <Link to={`/t/${team.id}/chat/${l.channelId}`} className="font-bold text-sky-deep underline underline-offset-4">{channelName(channel)}</Link> : 'a group you left'}</span></p>
      {l.problem && <p role="alert" className="mt-1 text-brick">{l.problem}</p>}
      {open === 'words' ? (
        <form className="mt-2 space-y-2" onSubmit={(e) => { e.preventDefault(); save({ body: new FormData(e.currentTarget).get('body') }, 'Changed.') }}><textarea name="body" aria-label="Message" required maxLength={8000} defaultValue={l.body} autoFocus className={`${INPUT} field-sizing-content py-2.5`} /><div className="flex gap-2"><Button type="submit" disabled={act.isPending}>Save</Button><Button look="quiet" onClick={() => setOpen(null)}>Cancel</Button></div></form>
      ) : <div className="mt-1 max-w-[75ch] break-words"><Words text={l.body} mentions={l.mentions} /></div>}
      <Files files={l.files} />
      {open !== 'words' && (
        <div className="mt-2 flex flex-wrap gap-1">
          <Button look="quiet" disabled={act.isPending} onClick={() => save({ sendAt: new Date().toISOString() }, 'Sending it now.')}>Send now</Button><Button look="bare" onClick={() => setOpen('words')}>Edit</Button><Button look="bare" onClick={() => setOpen('time')}>Change time</Button>
          <ConfirmButton look="bare" title="Cancel this message?" detail="It's deleted and never goes out." action="Cancel message" onConfirm={() => act.mutate(() => api('DELETE', `/later/${l.id}`))}>Cancel</ConfirmButton>
        </div>
      )}
      {open === 'time' && <PickTime title="Send it when?" action="Change time" start={l.sendAt} onPick={(sendAt) => save({ sendAt }, `Goes out ${dayAndTime(sendAt).replace(/^To/, 'to')}.`)} onClose={() => setOpen(null)} />}
    </li>
  )
}
