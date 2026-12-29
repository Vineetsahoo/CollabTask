import type { TEAM_COLORS } from '@collabtask/shared'
import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { api, auth, queries, teamsQuery } from '../api.ts'
import { Button, ConfirmButton, ErrorNote, Field, Page } from '../ui.tsx'
import { useTeam } from '../state.ts'
import { ColorPicker } from './team.tsx'

export function Settings() {
  const team = useTeam()
  const navigate = useNavigate()
  const me = auth.useSession().data?.user.id
  const admin = team.role === 'owner' || team.role === 'admin'
  const [name, setName] = useState(team.name)
  const [color, setColor] = useState(team.color)
  const save = useMutation({
    mutationFn: (input: { name?: string; color?: string; membersCanInvite?: boolean }) => api('PATCH', `/teams/${team.id}`, input),
    onSuccess: async () => {
      await Promise.all([['team', team.id], ['teams']].map((queryKey) => queries.invalidateQueries({ queryKey })))
      toast('Saved.')
    },
  })
  const leave = useMutation({
    mutationFn: (path: string) => api('DELETE', path),
    onSuccess: async () => {
      navigate('/app', { replace: true })
      queries.removeQueries({ queryKey: ['team', team.id] })
      await queries.invalidateQueries({ queryKey: teamsQuery.queryKey })
    },
    onError: (error) => void toast(error.message),
  })

  return (
    <Page title="Team settings">
      <div className="fit">
      {admin && (
        <>
          <form className="space-y-6 rounded-3xl bg-panel p-5 sm:p-7" onSubmit={(e) => { e.preventDefault(); save.mutate({ name, color }) }}>
            <h2 className="text-2xl">Name and colour</h2>
            <Field label="Team name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required />
            <ColorPicker value={color} onChange={(c: (typeof TEAM_COLORS)[number]) => setColor(c)} />
            <ErrorNote>{save.error?.message}</ErrorNote>
            <Button type="submit" disabled={save.isPending || (name === team.name && color === team.color)}>Save changes</Button>
          </form>
          <section aria-labelledby="who-invites" className="rounded-3xl bg-panel p-5 sm:p-7"><h2 id="who-invites" className="mb-4 text-2xl">Invites</h2>
          <label className="flex min-h-11 cursor-pointer items-start gap-3">
            <input type="checkbox" role="switch" className="switch" checked={team.membersCanInvite} disabled={save.isPending} onChange={(e) => save.mutate({ membersCanInvite: e.target.checked })} />
            <span><span className="font-bold">Members can invite people</span><br /><span className="text-soft">Owners and admins always can. Guests never can. Turning this off also stops invites members already made.</span></span>
          </label></section>
        </>
      )}
      <section aria-labelledby="ending" className="rounded-3xl bg-panel p-5 sm:p-7"><h2 id="ending" className="text-2xl">{team.role === 'owner' ? 'Delete this team' : 'Leave this team'}</h2><p className="mt-1 mb-5 text-soft">{team.role === 'owner' ? 'For when it has done its job. Everything in it goes too.' : 'What you wrote stays with the team.'}</p>
        {team.role === 'owner' ? (
          <ConfirmButton look="danger" title={`Delete ${team.name}?`} detail={`This removes the team and everything in it for all ${team.members.length} ${team.members.length === 1 ? 'person' : 'people'}. It can't be undone.`} action="Delete team" onConfirm={() => leave.mutate(`/teams/${team.id}`)}>Delete team</ConfirmButton>
        ) : (
          <ConfirmButton look="danger" title={`Leave ${team.name}?`} detail="You'll need a new invite to come back. Invites you made stop working." action="Leave team" onConfirm={() => leave.mutate(`/teams/${team.id}/members/${me}`)}>Leave team</ConfirmButton>
        )}
      </section>
      </div>
    </Page>
  )
}
