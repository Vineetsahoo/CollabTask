import { normaliseCode, type AcceptResult, type InvitePreview, type InviteStatus } from '@collabtask/shared'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { useNavigate, useParams } from 'react-router'
import { api, auth, queries, teamsQuery } from '../api.ts'
import { Avatar, Button, ButtonLink, ErrorNote, Field, Loading, TeamBadge, Thread } from '../ui.tsx'
import { Split } from './account.tsx'

const waitingAside = (
  <div className="flex items-center px-12">
    <span className="size-20 shrink-0 rounded-full bg-white" />
    <Thread className="h-16 min-w-0 flex-1" />
    <span className="size-20 shrink-0 rounded-full border-4 border-dashed border-marigold" />
  </div>
)

export function EnterCode() {
  const navigate = useNavigate()
  return (
    <Split title="Join your team" aside={waitingAside}>
      <form
        className="space-y-5"
        onSubmit={(event) => {
          event.preventDefault()
          navigate(`/join/${normaliseCode(String(new FormData(event.currentTarget).get('code')))}`)
        }}
      >
        <Field label="Invite code" name="code" required autoFocus autoComplete="off" autoCapitalize="characters" spellCheck={false} pattern="\s*[A-Za-z0-9]{4}[\s\-]?[A-Za-z0-9]{4}\s*" title="8 letters and numbers, like ABCD-2345" hint="8 letters and numbers, from the person who invited you." />
        <Button type="submit" className="w-full">Find my team</Button>
      </form>
    </Split>
  )
}

const CLOSED: Record<Exclude<InviteStatus, 'active'>, string> = {
  cancelled: 'was cancelled',
  expired: 'has expired',
  full: 'has been used as many times as it allows',
}

export function Join() {
  const { key = '' } = useParams()
  const navigate = useNavigate()
  const session = auth.useSession()
  const signedIn = !!session.data
  const preview = useQuery({ queryKey: ['preview', key], queryFn: () => api<InvitePreview>('GET', `/invites/${encodeURIComponent(key)}`) })
  const accept = useMutation({
    mutationFn: () => api<AcceptResult>('POST', `/invites/${encodeURIComponent(key)}/accept`),
    onSuccess: async ({ result, teamId }) => {
      if (result === 'waiting') return
      await queries.invalidateQueries({ queryKey: teamsQuery.queryKey })
      navigate(`/t/${teamId}`, { replace: true })
    },
  })

  // Once approved, the live update refreshes the team list and this opens the team.
  const waitingFor = accept.data?.result === 'waiting' ? accept.data.teamId : undefined
  const teams = useQuery({ ...teamsQuery, enabled: !!waitingFor })
  const approved = waitingFor && teams.data?.some((t) => t.id === waitingFor)
  useEffect(() => {
    if (approved) navigate(`/t/${waitingFor}`, { replace: true })
  }, [approved, waitingFor, navigate])

  if (preview.isPending || session.isPending) return <Loading label="Finding your invite" />
  if (preview.isError) {
    return (
      <Split title="We can't open this invite" aside={waitingAside}>
        <ErrorNote>{preview.error.message}</ErrorNote>
        <ButtonLink to="/join" look="quiet">Enter a code</ButtonLink>
      </Split>
    )
  }

  const { teamName, teamColor, inviterName, needsApproval, status } = preview.data
  const aside = (
    <div className="flex items-start px-12">
      <div className="w-24 shrink-0 text-center"><Avatar name={inviterName} className="mx-auto size-20 bg-white text-2xl !text-pine" /><p className="mt-3 font-semibold break-words">{inviterName}</p></div>
      <Thread className="mt-2 h-16 min-w-0 flex-1" />
      <div className="w-24 shrink-0 text-center"><span className="mx-auto block size-20 rounded-full border-4 border-dashed border-marigold" /><p className="mt-3 font-semibold">You</p></div>
    </div>
  )
  const card = (
    <div className="flex items-center gap-4">
      <TeamBadge name={teamName} color={teamColor} className="size-14 rounded-2xl text-xl" />
      <p className="min-w-0 text-lg break-words"><strong>{inviterName}</strong> invited you to join <strong>{teamName}</strong>.</p>
    </div>
  )

  if (status !== 'active') {
    return <Split title="This invite is closed" aside={aside}>{card}<ErrorNote>This invite {CLOSED[status]}. Ask {inviterName} for a new one.</ErrorNote></Split>
  }
  if (waitingFor) {
    return (
      <Split title="Waiting for approval" aside={aside}>
        {card}
        <p role="status" className="rounded-xl bg-honey px-3.5 py-3">Your request is in. Keep this page open and it will take you in as soon as someone approves it.</p>
      </Split>
    )
  }
  const next = `?next=${encodeURIComponent(`/join/${key}`)}`
  return (
    <Split title={`Join ${teamName}`} aside={aside}>
      {card}
      {needsApproval && <p className="text-moss">An admin approves each person before they can come in.</p>}
      <ErrorNote>{accept.error?.message}</ErrorNote>
      {signedIn ? (
        <>
          <Button className="w-full" disabled={accept.isPending} onClick={() => accept.mutate()}>{needsApproval ? 'Ask to join' : `Join ${teamName}`}</Button>
          <p className="text-moss">You're signed in as {session.data!.user.email}.</p>
        </>
      ) : (
        <div className="grid gap-3">
          <ButtonLink to={`/sign-up${next}`}>Create an account to join</ButtonLink>
          <ButtonLink to={`/sign-in${next}`} look="quiet">I already have an account</ButtonLink>
        </div>
      )}
    </Split>
  )
}
