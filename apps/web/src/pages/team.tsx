import { TEAM_COLORS, type TeamDetail, type TeamSummary } from '@collabtask/shared'
import { useMutation, useQuery } from '@tanstack/react-query'
import { LogOut, Plus, QrCode, Settings, Users } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, Navigate, NavLink, Outlet, useNavigate, useOutletContext, useParams } from 'react-router'
import { toast } from 'sonner'
import { api, ApiError, auth, queries, teamQuery, teamsQuery } from '../api.ts'
import { Button, ButtonLink, ErrorNote, Field, Loading, TeamBadge } from '../ui.tsx'
import { Split } from './account.tsx'

const LAST_TEAM = 'collabtask:last-team'

export function OpenApp() {
  const teams = useQuery(teamsQuery)
  if (teams.isPending) return <Loading />
  if (teams.isError) return <div className="mx-auto max-w-xl p-8"><ErrorNote>{teams.error.message}</ErrorNote><Button className="mt-4" onClick={() => void teams.refetch()}>Try again</Button></div>
  const last = localStorage.getItem(LAST_TEAM)
  const team = teams.data.find((t) => t.id === last) ?? teams.data[0]
  return <Navigate to={team ? `/t/${team.id}` : '/new-team'} replace />
}

export const TEAM_COLOR_NAMES = ['Fern', 'Harbour', 'Plum', 'Rust', 'Ochre', 'Teal']
export function ColorPicker({ value, onChange }: { value: string; onChange: (color: (typeof TEAM_COLORS)[number]) => void }) {
  return (
    <fieldset>
      <legend className="mb-1.5 font-semibold">Team colour</legend>
      <div className="flex flex-wrap gap-3">
        {TEAM_COLORS.map((color, i) => (
          <label key={color} className="relative grid size-11 cursor-pointer place-items-center rounded-xl ring-offset-2 ring-offset-mist has-checked:ring-3 has-checked:ring-pine has-focus-visible:outline-3 has-focus-visible:outline-offset-4 has-focus-visible:outline-pine" style={{ backgroundColor: color }}>
            <input type="radio" name="color" value={color} checked={value === color} onChange={() => onChange(color)} aria-label={TEAM_COLOR_NAMES[i]} className="absolute inset-0 cursor-pointer opacity-0" />
          </label>
        ))}
      </div>
    </fieldset>
  )
}

export function NewTeam() {
  const navigate = useNavigate()
  const teams = useQuery(teamsQuery)
  const [name, setName] = useState('')
  const [color, setColor] = useState<(typeof TEAM_COLORS)[number]>(TEAM_COLORS[0])
  const create = useMutation({
    mutationFn: () => api<TeamSummary>('POST', '/teams', { name, color }),
    onSuccess: async (team) => {
      await queries.invalidateQueries({ queryKey: teamsQuery.queryKey })
      navigate(`/t/${team.id}/invites`)
    },
  })
  return (
    <Split
      title="Name your team"
      aside={
        <div className="flex flex-col items-center gap-8 px-12 text-center">
          <TeamBadge name={name || '?'} color={color} className="size-44 rounded-[2.75rem] text-7xl" />
          <p className="max-w-full text-5xl leading-none font-bold break-words [font-stretch:78%]">{name || 'Your team'}</p>
        </div>
      }
    >
      <form className="space-y-6" onSubmit={(e) => { e.preventDefault(); create.mutate() }}>
        <Field label="Team name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required autoFocus hint="A company, a class, a club, or a group of friends." />
        <ColorPicker value={color} onChange={setColor} />
        <ErrorNote>{create.error?.message}</ErrorNote>
        <Button type="submit" disabled={create.isPending} className="w-full">Create team</Button>
      </form>
      <div className="flex flex-wrap gap-2">
        <ButtonLink look="bare" to="/join">I have an invite code</ButtonLink>
        {!!teams.data?.length && <ButtonLink look="bare" to="/app">Back to your team</ButtonLink>}
      </div>
    </Split>
  )
}

export const useTeam = () => useOutletContext<TeamDetail>()

export function TeamLayout() {
  const { teamId = '' } = useParams()
  const navigate = useNavigate()
  const teams = useQuery(teamsQuery)
  const team = useQuery(teamQuery(teamId))
  const gone = team.error instanceof ApiError && team.error.status === 404
  // The list is refreshed first when you're removed, so check it as well as the team itself.
  const removed = gone || (!!teams.data && !teams.isFetching && !!team.data && !teams.data.some((t) => t.id === teamId))

  useEffect(() => {
    if (team.data) localStorage.setItem(LAST_TEAM, teamId)
  }, [team.data, teamId])
  useEffect(() => {
    if (!removed) return
    localStorage.removeItem(LAST_TEAM)
    queries.removeQueries({ queryKey: ['team', teamId] })
    toast("You're not in that team any more.", { id: 'not-in-team' })
    void queries.invalidateQueries({ queryKey: teamsQuery.queryKey }).then(() => navigate('/app', { replace: true }))
  }, [removed, teamId, navigate])

  if (removed || team.isPending) return <Loading />
  if (team.isError) return <div className="mx-auto max-w-xl p-8"><ErrorNote>{team.error.message}</ErrorNote><Button className="mt-4" onClick={() => void team.refetch()}>Try again</Button></div>

  const signOut = async () => {
    await auth.signOut()
    queries.clear()
    navigate('/')
  }
  const links = [
    { to: `/t/${teamId}`, end: true, icon: Users, label: 'People' },
    ...(team.data.canInvite ? [{ to: `/t/${teamId}/invites`, icon: QrCode, label: 'Invites', end: false }] : []),
    { to: `/t/${teamId}/settings`, icon: Settings, label: 'Settings', end: false },
  ]
  return (
    <div className="min-h-dvh md:grid md:grid-cols-[4.75rem_14rem_1fr]">
      <title>{`${team.data.name} | CollabTask`}</title>
      <nav aria-label="Your teams" className="on-pine flex items-center gap-3 overflow-x-auto bg-pine p-3 text-white md:sticky md:top-0 md:h-dvh md:flex-col md:overflow-y-auto md:py-4">
        {teams.data?.map((t) => (
          <Link key={t.id} to={`/t/${t.id}`} aria-label={t.name} title={t.name} aria-current={t.id === teamId ? 'true' : undefined} className="press shrink-0 rounded-xl ring-offset-3 ring-offset-pine aria-[current]:ring-3 aria-[current]:ring-marigold">
            <TeamBadge name={t.name} color={t.color} className="size-11 rounded-xl text-lg ring-1 ring-white/25" />
          </Link>
        ))}
        <Link to="/new-team" aria-label="Create or join a team" title="Create or join a team" className="press grid size-11 shrink-0 place-items-center rounded-xl border-2 border-dashed border-white/50 hover:bg-pine-soft"><Plus aria-hidden /></Link>
        <button type="button" onClick={signOut} aria-label="Sign out" title="Sign out" className="press ml-auto grid size-11 shrink-0 place-items-center rounded-xl hover:bg-pine-soft md:mt-auto md:ml-0"><LogOut aria-hidden className="size-5" /></button>
      </nav>

      <nav aria-label={team.data.name} className="fixed inset-x-0 bottom-0 z-10 flex justify-around border-t border-line bg-white pb-[env(safe-area-inset-bottom)] md:sticky md:top-0 md:h-dvh md:flex-col md:justify-start md:gap-1 md:border-t-0 md:bg-haze md:p-3">
        <p className="hidden px-3 pt-2 pb-4 text-2xl leading-none font-bold break-words [font-stretch:78%] md:block">{team.data.name}</p>
        {links.map(({ to, end, icon: Icon, label }) => (
          <NavLink key={to} to={to} end={end} className="flex min-h-11 flex-1 flex-col items-center gap-1 rounded-xl px-3 py-2 text-sm font-semibold text-moss hover:text-pine aria-[current]:text-pine md:flex-none md:flex-row md:gap-3 md:text-base md:aria-[current]:bg-white">
            <Icon aria-hidden className="size-5" />{label}
          </NavLink>
        ))}
      </nav>

      <main className="min-w-0 px-5 pt-8 pb-28 sm:px-10 md:py-10"><Outlet context={team.data} /></main>
    </div>
  )
}
