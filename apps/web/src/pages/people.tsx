import type { Role } from '@collabtask/shared'
import { useMutation } from '@tanstack/react-query'
import { UserMinus } from 'lucide-react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { api, auth, queries } from '../api.ts'
import { Avatar, Button, ButtonLink, ConfirmButton } from '../ui.tsx'
import { useTeam } from './team.tsx'

export const ROLE_NAMES: Record<Role, string> = { owner: 'Owner', admin: 'Admin', member: 'Member', guest: 'Guest' }
const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })

export function People() {
  const team = useTeam()
  const me = auth.useSession().data?.user.id
  const admin = team.role === 'owner' || team.role === 'admin'
  const act = useMutation({
    mutationFn: ({ method, path, body }: { method: 'POST' | 'PATCH' | 'DELETE'; path: string; body?: unknown; done: string }) => api(method, `/teams/${team.id}${path}`, body),
    onSuccess: (_, { done }) => {
      toast(done)
      return queries.invalidateQueries({ queryKey: ['team', team.id] })
    },
    onError: (error) => {
      toast(error.message)
      void queries.invalidateQueries({ queryKey: ['team', team.id] })
    },
  })

  return (
    <div className="max-w-3xl">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-5xl">People</h1>
        {team.canInvite && <ButtonLink to="invites">Invite people</ButtonLink>}
      </div>

      {team.requests.length > 0 && (
        <section aria-labelledby="waiting" className="mt-8 rounded-2xl bg-honey p-5">
          <h2 id="waiting" className="text-2xl">Waiting to join</h2>
          <ul className="mt-4 space-y-4">
            {team.requests.map((r) => (
              <li key={r.userId} className="flex flex-wrap items-center gap-3">
                <Avatar name={r.name} />
                <div className="min-w-0 flex-1"><p className="font-semibold break-words">{r.name}</p><p className="text-sm break-all text-moss">{r.email}</p></div>
                <Button look="quiet" disabled={act.isPending} onClick={() => act.mutate({ method: 'DELETE', path: `/requests/${r.userId}`, done: `Declined ${r.name}.` })}>Decline</Button>
                <Button disabled={act.isPending} onClick={() => act.mutate({ method: 'POST', path: `/requests/${r.userId}/approve`, done: `${r.name} is in.` })}>Approve</Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Everyone sits on one thread. Its open end is the next person you invite. */}
      <ul className="mt-10">
        {team.members.map((m) => {
          const canEdit = admin && m.role !== 'owner' && m.userId !== me
          return (
            <li key={m.userId} className={`settle relative flex flex-wrap items-center gap-x-4 gap-y-2 pb-7 before:absolute before:top-11 before:bottom-0 before:left-5 before:w-1 before:bg-marigold ${team.canInvite ? '' : 'last:before:hidden'}`}>
              <Avatar name={m.name} className="size-11" />
              <div className="min-w-0 flex-1 basis-40">
                <p className="font-semibold break-words">{m.name}{m.userId === me && <span className="font-normal text-moss"> (you)</span>}</p>
                <p className="text-sm break-all text-moss">{m.email ?? `Joined ${day.format(new Date(m.joinedAt))}`}</p>
              </div>
              {canEdit ? (
                <div className="flex items-center gap-1 max-sm:pl-15">
                  <select aria-label={`Role for ${m.name}`} value={m.role} disabled={act.isPending} onChange={(e) => act.mutate({ method: 'PATCH', path: `/members/${m.userId}`, body: { role: e.target.value }, done: `${m.name} is now ${ROLE_NAMES[e.target.value as Role].toLowerCase()}.` })} className="min-h-11 rounded-xl bg-white px-3 ring-1 ring-inset ring-line">
                    <option value="admin">Admin</option>
                    <option value="member">Member</option>
                    <option value="guest">Guest</option>
                  </select>
                  <ConfirmButton look="bare" className="px-3" aria-label={`Remove ${m.name}`} title={`Remove ${m.name}?`} detail={`${m.name} loses access to ${team.name} straight away. Invites they made stop working.`} action="Remove" onConfirm={() => act.mutate({ method: 'DELETE', path: `/members/${m.userId}`, done: `Removed ${m.name}.` })}>
                    <UserMinus aria-hidden className="size-5" />
                  </ConfirmButton>
                </div>
              ) : (
                <span className="text-moss">{ROLE_NAMES[m.role]}</span>
              )}
            </li>
          )
        })}
        {team.canInvite && (
          <li className="relative flex items-center gap-4">
            <span aria-hidden className="size-11 rounded-full border-[3px] border-dashed border-marigold bg-mist" />
            <Link to="invites" className="py-2 font-semibold underline underline-offset-4">{team.members.length === 1 ? "It's just you so far. Invite someone" : 'Invite someone else'}</Link>
          </li>
        )}
      </ul>
    </div>
  )
}
