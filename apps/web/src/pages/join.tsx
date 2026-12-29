import { normaliseCode, type AcceptResult, type InvitePreview, type InviteStatus } from '@collabtask/shared'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { useNavigate, useParams } from 'react-router'
import { api, auth, queries, teamsQuery } from '../api.ts'
import { Special } from '../art.tsx'
import { Avatar, Balloon, Button, ButtonLink, ErrorNote, Field, Loading, TeamBadge } from '../ui.tsx'
import { Split } from './account.tsx'

function Two({ name, up }: { name?: string; up?: boolean }) {
  const card = 'mx-auto flex w-52 items-center gap-3 rounded-2xl bg-panel p-3 font-bold text-ink'
  return (
    <div className="grid h-full grid-cols-2 items-end gap-6 px-10 pb-16">
      <div className="lift" style={{ '--p': 1, '--rise': '18vh', '--b': '150px', '--s': '34px' }}>
        <Balloon look="coral" />
        <p className={card}>{name ? <Avatar name={name} /> : <span className="size-10 rounded-full bg-haze" />}<span className="min-w-0 break-words">{name ?? 'Your team'}</span></p>
      </div>
      <div className="lift" style={{ '--p': up ? 1 : 0, '--rise': '18vh', '--b': '150px', '--s': '34px' }}>
        <Balloon look="white" />
        <p className={card}><span className="size-10 rounded-full border-2 border-dashed border-sky" />You</p>
      </div>
    </div>
  )
}

export function EnterCode() {
  const navigate = useNavigate()
  return (
    <Split title="Join your team" aside={<Two />}>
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
    onSuccess: async ({ result, teamId, channelId }) => {
      if (result === 'waiting') return
      await queries.invalidateQueries({ queryKey: teamsQuery.queryKey })
      navigate(channelId ? `/t/${teamId}/chat/${channelId}` : `/t/${teamId}`, { replace: true })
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
      <Split title="We can't open this invite" aside={<Two />}>
        <ErrorNote>{preview.error.message}</ErrorNote>
        <ButtonLink to="/join" look="quiet">Enter a code</ButtonLink>
      </Split>
    )
  }

  const { teamName, teamColor, channelName, inviterName, needsApproval, status } = preview.data
  const aside = (
    <div className="grid h-full place-items-center px-8"><div className="relative w-full max-w-xl"><Special name="bunch-arch" className="w-full" />
      <div className="absolute inset-x-0 bottom-[4%] mx-auto flex w-[46%] flex-col items-center gap-3 text-center"><TeamBadge name={teamName} color={teamColor} className="size-24 rounded-3xl text-4xl" /><p className="line-clamp-2 max-w-full text-3xl leading-none font-extrabold tracking-tight break-words">{teamName}</p></div>
    </div></div>
  )
  const card = (
    <div className="flex items-center gap-4">
      <TeamBadge name={teamName} color={teamColor} className="size-14 rounded-2xl text-xl" />
      <p className="min-w-0 text-lg break-words"><strong>{inviterName}</strong> invited you to join {channelName && <><strong>{channelName}</strong> in </>}<strong>{teamName}</strong>.</p>
    </div>
  )

  if (status !== 'active') {
    return <Split title="This invite is closed" aside={aside}>{card}<ErrorNote>This invite {CLOSED[status]}. Ask {inviterName} for a new one.</ErrorNote></Split>
  }
  if (waitingFor) {
    return (
      <Split title="Waiting for approval" aside={aside}>
        {card}
        <p role="status" className="rounded-2xl bg-lime-soft px-3.5 py-3">Your request is in. Keep this page open and it will take you in as soon as someone approves it.</p>
      </Split>
    )
  }
  const next = `?next=${encodeURIComponent(`/join/${key}`)}`
  return (
    <Split title={`Join ${channelName ?? teamName}`} aside={aside}>
      {card}
      {needsApproval && <p className="text-soft">An admin approves each person before they can come in.</p>}
      <ErrorNote>{accept.error?.message}</ErrorNote>
      {signedIn ? (
        <>
          <Button className="w-full" disabled={accept.isPending} onClick={() => accept.mutate()}>{needsApproval ? 'Ask to join' : `Join ${channelName ?? teamName}`}</Button>
          <p className="text-soft">You're signed in as {session.data!.user.email}.</p>
        </>
      ) : (
        <div className="grid grid-cols-1 gap-3">
          <ButtonLink to={`/sign-up${next}`}>Create an account to join</ButtonLink>
          <ButtonLink to={`/sign-in${next}`} look="quiet">I already have an account</ButtonLink>
        </div>
      )}
    </Split>
  )
}
