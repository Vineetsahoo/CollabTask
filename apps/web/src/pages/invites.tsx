import { formatCode, type CreateInviteInput, type Invite, type InviteStatus } from '@collabtask/shared'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Copy, Download, Maximize2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, Navigate } from 'react-router'
import { toast } from 'sonner'
import { api, channelQuery, configQuery, invitesQuery, queries } from '../api.ts'
import { Button, ConfirmButton, ErrorNote, INPUT, Loading, Page } from '../ui.tsx'
import { ROLE_NAMES } from './people.tsx'
import { useParam, useTeam } from '../state.ts'

const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const STATUS: Record<InviteStatus, string> = { active: 'Open', cancelled: 'Cancelled', expired: 'Expired', full: 'Full' }

function Copyable({ label, value, shown = value, big }: { label: string; value: string; shown?: string; big?: boolean }) {
  const input = useRef<HTMLInputElement>(null)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      toast(`${label} copied.`)
    } catch {
      // Browsers block copying on plain http, so select it ready for Ctrl+C.
      input.current?.select()
      toast('Selected. Press Ctrl+C to copy.')
    }
  }
  return (
    <div>
      <p className="mb-1.5 font-bold">{label}</p>
      <div className="flex gap-2">
        <input ref={input} readOnly value={shown} aria-label={label} onFocus={(e) => e.target.select()} className={`${INPUT} min-w-0 ${big ? 'text-2xl font-bold tracking-wider' : ''}`} />
        <Button look="quiet" onClick={copy} aria-label={`Copy ${label.toLowerCase()}`}><Copy aria-hidden className="size-5" /></Button>
      </div>
    </div>
  )
}

function Share({ invite, teamName, qr }: { invite: Invite; teamName: string; qr: string }) {
  const full = useRef<HTMLDialogElement>(null)
  const { data: config } = useQuery(configQuery)
  const alt = `QR code to join ${teamName}`
  return (
    <section aria-label="Share this invite" className="grid gap-8 rounded-3xl bg-white p-5 sm:p-8 lg:grid-cols-[18rem_1fr]">
      <img src={qr} alt={alt} width={288} height={288} className="aspect-square w-full max-w-72 rounded-2xl" />
      <div className="min-w-0 space-y-5">
        <Copyable label="Link" value={invite.url} />
        <Copyable label="Code" value={formatCode(invite.code)} big />
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => full.current?.showModal()}><Maximize2 aria-hidden className="size-5" />Show full screen</Button>
          <a href={qr} download={`Join ${teamName}.png`} className="press inline-flex min-h-11 items-center gap-2 rounded-2xl px-4 font-bold ring-1 ring-line ring-inset hover:bg-mist"><Download aria-hidden className="size-5" />Download QR</a>
        </div>
        <p className="text-soft">
          Joins as {ROLE_NAMES[invite.role].toLowerCase()}. Works until {day.format(new Date(invite.expiresAt))}.
          {invite.maxUses !== null && ` ${invite.uses} of ${invite.maxUses} places used.`}
          {invite.needsApproval && ' You approve each person.'}
        </p>
        {config?.localOnly && (
          <p className="rounded-2xl bg-lime-soft px-3.5 py-3">This only works on this computer for now, because CollabTask isn't online yet. Phones and other computers can't open it.</p>
        )}
      </div>
      <dialog ref={full} aria-label={alt} className="m-0 h-dvh max-h-none w-screen max-w-none bg-white p-5 text-ink">
        <div className="flex h-full flex-col items-center justify-center gap-6 text-center">
          <h2 className="text-4xl break-words sm:text-6xl">Join {teamName}</h2>
          <img src={qr} alt={alt} className="aspect-square min-h-0 w-[min(80vw,60dvh)]" />
          <p className="text-3xl font-bold tracking-wider">{formatCode(invite.code)}</p>
        </div>
        <form method="dialog" className="absolute top-4 right-4"><Button type="submit" look="bare" aria-label="Close"><X aria-hidden /></Button></form>
      </dialog>
    </section>
  )
}

function NewInvite({ onCreate, busy }: { onCreate: (input: Partial<CreateInviteInput>) => void; busy: boolean }) {
  const select = `${INPUT} mt-1.5 font-normal`
  return (
    <details className="group mt-3 rounded-3xl bg-white">
      <summary className="rounded-2xl px-5 py-4 font-bold">Make an invite with different rules</summary>
      <form
        className="grid gap-5 px-5 pb-5 sm:grid-cols-3"
        onSubmit={(event) => {
          event.preventDefault()
          const data = new FormData(event.currentTarget)
          onCreate({
            role: data.get('role') as 'member' | 'guest',
            expiresInDays: Number(data.get('expires')) as 1 | 7 | 30,
            maxUses: data.get('max') ? Number(data.get('max')) : null,
            needsApproval: data.get('approval') === 'on',
          })
          event.currentTarget.closest('details')!.open = false
        }}
      >
        <label className="font-bold">Joins as<select name="role" className={select}><option value="member">Member</option><option value="guest">Guest</option></select></label>
        <label className="font-bold">Works for<select name="expires" defaultValue="7" className={select}><option value="1">1 day</option><option value="7">7 days</option><option value="30">30 days</option></select></label>
        <label className="font-bold">People allowed<input name="max" type="number" min={1} max={1000} placeholder="No limit" className={select} /></label>
        <label className="flex min-h-11 items-center gap-3 sm:col-span-2"><input name="approval" type="checkbox" className="size-5 accent-sky" />An admin approves each person</label>
        <Button type="submit" disabled={busy}>Create invite</Button>
      </form>
    </details>
  )
}

export function Invites() {
  const team = useTeam()
  // The same page shares the whole team, or just one group.
  const [group] = useParam('group')
  const channel = useQuery({ ...channelQuery(group ?? ''), enabled: !!group })
  const invites = useQuery({ ...invitesQuery(team.id, group ?? undefined), enabled: team.canInvite })
  const [chosen, setChosen] = useState<string>()
  const refresh = () => queries.invalidateQueries({ queryKey: ['invites', team.id] })
  const create = useMutation({
    mutationFn: (input: Partial<CreateInviteInput>) => api<Invite>('POST', `/teams/${team.id}/invites`, { ...input, channelId: group }),
    onSuccess: async (invite) => {
      await refresh()
      setChosen(invite.id)
    },
  })
  const cancel = useMutation({
    mutationFn: (id: string) => api('DELETE', `/teams/${team.id}/invites/${id}`),
    onSuccess: () => { toast('Invite cancelled. Its link, QR and code no longer work.'); return refresh() },
    onError: (error) => void toast(error.message),
  })
  useEffect(() => setChosen(undefined), [team.id, group])

  if (!team.canInvite) return <Navigate to=".." relative="path" replace />
  if (invites.isPending || (group && channel.isPending)) return <Loading />
  const name = group ? channel.data?.name ?? 'this group' : team.name
  const all = invites.data ?? []
  const open = all.filter((i) => i.status === 'active')
  const current = open.find((i) => i.id === chosen) ?? open[0]
  const qr = (i: Invite) => `/api/teams/${team.id}/invites/${i.id}/qr.png`

  return (
    <Page title={group ? `Share ${name}` : 'Bring your people in'}>
      <p className="mb-5 max-w-2xl text-lg text-soft">{group ? `Whoever scans this lands in ${name}. If they're new to ${team.name}, they join it on the way. ` : ''}Let them scan the QR code, send them the link, or read them the code. All three open the same invite.</p>
      <ErrorNote>{invites.error?.message ?? create.error?.message}</ErrorNote>
      {current ? (
        <Share key={current.id} invite={current} teamName={name} qr={qr(current)} />
      ) : (
        !invites.isError && (
          <div className="rounded-3xl bg-white p-8">
            <p className="text-lg">You have no open invites.</p>
            <Button className="mt-4" disabled={create.isPending} onClick={() => create.mutate({})}>Create a QR code and link</Button>
          </div>
        )
      )}
      <NewInvite busy={create.isPending} onCreate={(input) => create.mutate(input)} />

      {all.length > 0 && (
        <section aria-labelledby="all-invites" className="mt-3 rounded-3xl bg-white p-5 sm:p-7">
          <h2 id="all-invites" className="text-2xl">All invites</h2>
          <ul className="mt-2 divide-y divide-line">
            {all.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                <span className={`w-28 font-bold tracking-wide ${i.status === 'active' ? '' : 'text-soft line-through'}`}>{formatCode(i.code)}</span>
                <span className="min-w-0 flex-1 basis-56 text-soft">{STATUS[i.status]}. {i.uses} joined. {ROLE_NAMES[i.role]}{i.needsApproval && ', with approval'}. Made by {i.createdBy}.</span>
                {i.status === 'active' && (
                  <span className="flex gap-1">
                    {i.id !== current?.id && <Button look="quiet" onClick={() => { setChosen(i.id); scrollTo({ top: 0 }) }}>Show QR</Button>}
                    <ConfirmButton look="bare" aria-label={`Cancel invite ${formatCode(i.code)}`} title="Cancel this invite?" detail="Its link, QR code and code stop working straight away. People who already joined stay." action="Cancel invite" onConfirm={() => cancel.mutate(i.id)}>Cancel</ConfirmButton>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {group && <Link to={`/t/${team.id}/chat/${group}`} className="mt-4 inline-block rounded-lg px-2 py-2 font-bold underline underline-offset-4">Back to {name}</Link>}
    </Page>
  )
}
