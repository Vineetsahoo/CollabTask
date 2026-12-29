import type { Role } from '@collabtask/shared'
import { useMutation } from '@tanstack/react-query'
import { MessageCircle, UserMinus } from 'lucide-react'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { api, auth, queries } from '../api.ts'
import { when } from '../format.ts'
import { Avatar, Button, ButtonLink, ConfirmButton, Page, StatusText } from '../ui.tsx'
import { openDirect } from './chat.tsx'
import { profileOf } from '../profile.tsx'
import { useTeam } from '../state.ts'

export const ROLE_NAMES: Record<Role, string> = { owner: 'Owner', admin: 'Admin', member: 'Member', guest: 'Guest' }

export function People() {
  const team = useTeam()
  const navigate = useNavigate()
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
    <Page title="People" action={team.canInvite && <ButtonLink to={`/t/${team.id}/invites`}>Invite people</ButtonLink>}>
      {team.requests.length > 0 && (
        <section aria-labelledby="waiting" className="settle mb-3 rounded-3xl bg-lime text-deep p-5 sm:p-6">
          <h2 id="waiting" className="text-2xl">Waiting to join</h2>
          <ul className="mt-4 space-y-4">
            {team.requests.map((r) => (
              <li key={r.userId} className="flex flex-wrap items-center gap-3">
                <Avatar name={r.name} />
                <div className="min-w-0 flex-1"><p className="font-bold break-words">{r.name}</p><p className="text-sm break-all">{r.email}{r.channelName && `, for ${r.channelName}`}</p></div>
                <Button look="quiet" disabled={act.isPending} onClick={() => act.mutate({ method: 'DELETE', path: `/requests/${r.userId}`, done: `Declined ${r.name}.` })}>Decline</Button>
                <Button disabled={act.isPending} onClick={() => act.mutate({ method: 'POST', path: `/requests/${r.userId}/approve`, done: `${r.name} is in.` })}>Approve</Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <ul className="fit gap-1! rounded-3xl bg-panel p-3 [--col:38rem] sm:p-5">
        {team.members.map((m) => {
          const canEdit = admin && m.role !== 'owner' && m.userId !== me
          return (
            <li key={m.userId} className="settle flex min-h-16 flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl px-2 py-2 hover:bg-mist">
              <button type="button" aria-label={`Open ${m.name}'s profile`} onClick={() => profileOf.set(m.userId)} className="press rounded-full"><Avatar name={m.name} id={m.userId} picture={m.avatar} online={m.online} className="size-11" /></button>
              <div className="min-w-0 flex-1 basis-40">
                <p className="font-bold break-words">{m.name}{m.userId === me && <span className="font-normal text-soft"> (you)</span>}{m.organization && <span className="font-medium text-soft">, {m.organization}</span>}</p>
                {m.jobTitle && <p className="break-words text-soft">{m.jobTitle}</p>}
                {m.status && <p className="break-words"><StatusText status={m.status} /></p>}
                <p className="text-sm wrap-anywhere text-soft">{m.online ? 'Online' : m.lastSeenAt ? `Last here ${when(m.lastSeenAt)}` : 'Not online'}{m.email && `, ${m.email}`}</p>
              </div>
              {m.userId !== me && <Button look="bare" className="px-3" aria-label={`Message ${m.name}`} title={`Message ${m.name}`} onClick={() => void openDirect(team.id, [m.userId]).then(navigate, (error) => void toast(error.message))}><MessageCircle aria-hidden className="size-5" /></Button>}
              {canEdit ? (
                <div className="flex items-center gap-1 max-sm:pl-12">
                  <select aria-label={`Role for ${m.name}`} value={m.role} disabled={act.isPending} onChange={(e) => act.mutate({ method: 'PATCH', path: `/members/${m.userId}`, body: { role: e.target.value }, done: `${m.name} is now ${ROLE_NAMES[e.target.value as Role].toLowerCase()}.` })} className="min-h-11 rounded-2xl bg-panel px-3 ring-1 ring-inset ring-line">
                    <option value="admin">Admin</option>
                    <option value="member">Member</option>
                    <option value="guest">Guest</option>
                  </select>
                  <ConfirmButton look="bare" className="px-3" aria-label={`Remove ${m.name}`} title={`Remove ${m.name}?`} detail={`${m.name} loses access to ${team.name} straight away. Invites they made stop working, and their tasks go back to no one.`} action="Remove" onConfirm={() => act.mutate({ method: 'DELETE', path: `/members/${m.userId}`, done: `Removed ${m.name}.` })}>
                    <UserMinus aria-hidden className="size-5" />
                  </ConfirmButton>
                </div>
              ) : (
                <span className="text-soft">{ROLE_NAMES[m.role]}</span>
              )}
            </li>
          )
        })}
      </ul>
      {team.members.length === 1 && <p className="mt-4 px-2 text-soft">It's just you so far. Invite someone and they'll appear here as they join.</p>}
    </Page>
  )
}
