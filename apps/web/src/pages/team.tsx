import { duration, TEAM_COLORS, type ChannelSummary, type TeamDetail, type TeamSummary } from '@collabtask/shared'
import { useMutation, useQuery } from '@tanstack/react-query'
import { BarChart3, Bell, BellOff, Bookmark, CalendarDays, ChevronsUpDown, CircleStop, CircleUserRound, CloudSun, Flag, Gauge, MessageCircleQuestion, NotebookText, SmilePlus, Sparkles, Hash, History, House, ListChecks, Lock, LogOut, Menu as MenuIcon, MessageCircle, MoreHorizontal, Phone, Plus, QrCode, Search, Settings, SquareKanban, Timer, Users, Workflow as WorkflowIcon, type LucideIcon } from 'lucide-react'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate, useParams } from 'react-router'
import { toast } from 'sonner'
import { api, ApiError, auth, channelsQuery, meQuery, noticesQuery, projectsQuery, queries, teamQuery, teamsQuery, timerQuery, tz } from '../api.ts'
import { channelName, plural } from '../format.ts'
import { arrive } from '../motion.ts'
import { call } from '../call.ts'
import { CallBar } from '../callbar.tsx'
import { connected } from '../live.ts'
import { useParam } from '../state.ts'
import { Avatar, Button, ButtonLink, Count, Dialog, ErrorNote, Failed, Field, Glide, Loading, Logo, Menu, MENU_ITEM, MiniBalloon, TeamBadge, useAct } from '../ui.tsx'
import { NewTaskWindow, TaskWindow } from '../task.tsx'
import { NewGroup, NewMessage, openDirect } from './chat.tsx'
import { Notices, SearchWindow } from './notices.tsx'
import { NewProject } from './project.tsx'
import { Split } from './account.tsx'
import { signOut, StatusWindow } from './you.tsx'
import { faces } from '../art.tsx'
import { ProfileCard } from '../profile.tsx'
import { SkyPicker } from '../sky.tsx'

const LAST_TEAM = 'collabtask:last-team'

export function OpenApp() {
  const teams = useQuery(teamsQuery)
  if (teams.isPending) return <Loading />
  if (teams.isError) return <Failed error={teams.error} retry={() => void teams.refetch()} />
  const last = localStorage.getItem(LAST_TEAM)
  const team = teams.data.find((t) => t.id === last) ?? teams.data[0]
  return <Navigate to={team ? `/t/${team.id}` : '/new-team'} replace />
}

export const TEAM_COLOR_NAMES = ['Lime', 'Coral', 'Sky', 'Sun', 'Mint', 'Violet']
export function ColorPicker({ value, onChange }: { value: string; onChange: (color: (typeof TEAM_COLORS)[number]) => void }) {
  return (
    <fieldset>
      <legend className="mb-1.5 font-bold">Team colour</legend>
      <div className="flex flex-wrap gap-3">
        {TEAM_COLORS.map((color, i) => (
          <label key={color} className="relative grid size-11 cursor-pointer place-items-center rounded-2xl ring-offset-2 ring-offset-white has-checked:ring-3 has-checked:ring-ink has-focus-visible:outline-3 has-focus-visible:outline-offset-4 has-focus-visible:outline-sky" style={{ backgroundColor: color }}>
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
      navigate(`/t/${team.id}`)
    },
  })
  return (
    <Split
      title="Name your team"
      aside={
        <div className="flex flex-col items-center gap-8 px-12 text-center">
          <TeamBadge name={name || '?'} color={color} className="size-44 rounded-[2.75rem] text-7xl" />
          <p className="max-w-full text-5xl leading-none font-bold break-words">{name || 'Your team'}</p>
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

const ROW = 'flex min-h-10 items-center gap-3 rounded-xl px-3 font-semibold transition-colors duration-150 not-aria-[current]:hover:bg-panel aria-[current]:text-white'
const Row = ({ to, end, icon: Icon, children }: { to: string; end?: boolean; icon: LucideIcon; children: ReactNode }) => (
  <NavLink to={to} end={end} className={ROW}><Icon aria-hidden className="size-5 shrink-0" />{children}</NavLink>
)
const Section = ({ title, add, onAdd, children }: { title: string; add?: string; onAdd?: () => void; children: ReactNode }) => (
  <section aria-label={title} className="mt-5">
    <div className="flex items-center justify-between pl-3">
      <h2 className="text-[0.95rem] font-semibold tracking-normal text-soft [font-stretch:100%]">{title}</h2>
      {onAdd && <button type="button" aria-label={add} title={add} onClick={onAdd} className="press grid size-9 place-items-center rounded-xl hover:bg-panel"><Plus aria-hidden className="size-5" /></button>}
    </div>
    {children}
  </section>
)
export const ChannelIcon = ({ channel, team }: { channel: ChannelSummary; team: TeamDetail }) =>
  channel.kind === 'dm'
    ? <Avatar name={channel.people[0]?.name ?? '?'} id={channel.people[0]?.userId} online={team.members.some((m) => m.userId === channel.people[0]?.userId && m.online)} className="size-6 text-[0.65rem]" />
    : channel.kind === 'private' ? <Lock aria-label="Private group" className="size-5 shrink-0" /> : <Hash aria-hidden className="size-5 shrink-0" />

function TeamMenu({ team }: { team: TeamDetail }) {
  const teams = useQuery(teamsQuery)
  const me = useQuery(meQuery).data
  const [setting, setSetting] = useState<'status' | 'sky' | null>(null)
  return (<>
    <Menu
      label={`${team.name}, switch team`} className="press flex min-h-12 w-full min-w-0 items-center gap-3 rounded-2xl p-1.5 pr-3 text-left hover:bg-panel"
      button={<><TeamBadge name={team.name} color={team.color} className="size-10 rounded-xl" /><span className="min-w-0 flex-1 truncate text-lg font-extrabold tracking-tight">{team.name}</span><ChevronsUpDown aria-hidden className="size-4 shrink-0" /></>}
    >
      {teams.data?.map((t) => (
        <Link key={t.id} to={`/t/${t.id}`} aria-current={t.id === team.id ? 'true' : undefined} className={`${MENU_ITEM} aria-[current]:bg-lime-soft`}><TeamBadge name={t.name} color={t.color} className="size-8 rounded-lg text-xs" /><span className="min-w-0 break-words">{t.name}</span></Link>
      ))}
      <Link to="/new-team" className={MENU_ITEM}><Plus aria-hidden className="size-5" />Create or join a team</Link>
      <hr className="my-1.5 border-line" />
      <button type="button" onClick={() => setSetting('status')} className={MENU_ITEM}><SmilePlus aria-hidden className="size-5 shrink-0" /><span className="min-w-0 truncate">{me?.status?.text ?? 'Set your status'}</span></button>
      <button type="button" onClick={() => setSetting('sky')} className={MENU_ITEM}><CloudSun aria-hidden className="size-5" />Change the sky</button>
      <Link to="/account" className={MENU_ITEM}><CircleUserRound aria-hidden className="size-5" />Your account and profile</Link>
      <button type="button" onClick={() => void signOut()} className={MENU_ITEM}><LogOut aria-hidden className="size-5" />Sign out</button>
    </Menu>
    {setting === 'status' && <StatusWindow onClose={() => setSetting(null)} />}
    {setting === 'sky' && <Dialog title="Your sky" onClose={() => setSetting(null)}><SkyPicker /></Dialog>}
  </>
  )
}

/** Your running timer, wherever you go. Counts on its own between updates. */
export function RunningTimer() {
  const { data } = useQuery(timerQuery)
  const act = useAct('Timer stopped. Your time is saved.')
  const [, tick] = useState(0)
  const timer = data?.timer
  useEffect(() => {
    if (!timer) return
    const every = setInterval(() => tick((n) => n + 1), 15_000)
    return () => clearInterval(every)
  }, [timer])
  if (!timer) return null
  return (
    <div className="settle flex items-center gap-2 rounded-2xl bg-lime text-deep p-2 pl-3.5">
      <p className="min-w-0 flex-1 leading-tight"><span className="block font-extrabold">{duration(Math.max(0, (Date.now() - Date.parse(timer.startedAt)) / 60_000))}</span><span className="block truncate text-sm">{timer.taskTitle}</span></p>
      <button type="button" aria-label="Stop timer" title="Stop timer" disabled={act.isPending} onClick={() => act.mutate(() => api('POST', '/timer/stop'))} className="press grid size-10 place-items-center rounded-full bg-solid text-white"><CircleStop aria-hidden className="size-5" /></button>
    </div>
  )
}

export function TeamLayout() {
  const { teamId = '' } = useParams()
  const navigate = useNavigate()
  const teams = useQuery(teamsQuery)
  const team = useQuery(teamQuery(teamId))
  const gone = team.error instanceof ApiError && team.error.status === 404
  // The list is refreshed first when you're removed, so check it as well as the team itself.
  const leaving = useRef(false)
  const removed = gone || (!!teams.data && !teams.isFetching && !!team.data && !teams.data.some((t) => t.id === teamId))

  useEffect(() => {
    if (team.data) faces.set({ ...faces.get(), ...Object.fromEntries(team.data.members.map((m) => [m.userId, m.avatar])) })
  }, [team.data])
  useEffect(() => {
    if (team.data) localStorage.setItem(LAST_TEAM, teamId)
  }, [team.data, teamId])
  useEffect(() => {
    // Once only. Clearing the team below makes this true again, and leaving twice in a row ends on an empty page.
    if (!removed || leaving.current) return
    leaving.current = true
    localStorage.removeItem(LAST_TEAM)
    queries.removeQueries({ queryKey: ['team', teamId] })
    toast("You're not in that team any more.", { id: 'not-in-team' })
    void queries.invalidateQueries({ queryKey: teamsQuery.queryKey }).then(() => navigate('/app', { replace: true }))
  }, [removed, teamId, navigate])

  if (removed || team.isPending) return <Loading />
  // A dropped connection keeps the page you had, instead of replacing it with an error.
  if (!team.data) return <Failed error={team.error!} retry={() => void team.refetch()} />
  return <Inside key={teamId} team={team.data} />
}

function Inside({ team }: { team: TeamDetail }) {
  const me = auth.useSession().data!.user.id
  const base = `/t/${team.id}`
  const maker = team.role !== 'guest'
  const channels = useQuery(channelsQuery(team.id)).data?.filter((c) => c.joined) ?? []
  const projects = useQuery(projectsQuery(team.id)).data ?? []
  const unseen = useQuery(noticesQuery(team.id)).data?.filter((n) => !n.read).length ?? 0
  const unread = channels.reduce((n, c) => n + c.unread, 0)
  const online = connected.use()
  const inCall = !!call.use()
  const [open, setOpen] = useState<'search' | 'notices' | 'group' | 'message' | 'project' | null>(null)
  const [task, setTask] = useParam('task')
  const close = () => setOpen(null)
  // Reminders and quiet hours follow the clock of the place you're in.
  const zone = useQuery(meQuery).data?.timeZone
  useEffect(() => { if (zone && zone !== tz) void api('PATCH', '/me', { timeZone: tz }).then(() => queries.invalidateQueries({ queryKey: ['me'] }), () => {}) }, [zone])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setOpen('search') }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])

  const daily = (
    <>
      <Row to={`${base}/calendar`} icon={CalendarDays}>Calendar</Row>
      <Row to={`${base}/pages`} icon={NotebookText}>Pages</Row>
      <Row to={`${base}/saved`} icon={Bookmark}>Saved</Row>
    </>
  )
  // Things you need now and then. They wait behind "More", and the one you open shows in the menu while you're there.
  const waitingToJoin = team.requests.length
  const extra: [string, [string, string, LucideIcon, string, boolean][]][] = [
    ['Catch up', [
      ['away', 'What changed', Sparkles, 'Since you were last here', true],
      ['check-ins', 'Check-ins', MessageCircleQuestion, 'Questions asked on set days', true],
      ['activity', 'Activity', History, 'Everything, in order', true],
    ]],
    ['Plan and measure', [
      ['goals', 'Goals', Flag, "What you're working towards", maker],
      ['workload', 'Workload', Gauge, 'Who has how much to do', maker],
      ['time', 'Time', Timer, 'Hours spent on tasks', true],
      ['reports', 'Reports', BarChart3, 'Charts of finished work', true],
      ['workflows', 'Workflows', WorkflowIcon, 'Steps that run by themselves', maker],
    ]],
    ['Team', [
      ['people', 'People', Users, waitingToJoin ? `${plural(waitingToJoin, 'person', 'people')} waiting to join` : "Members and who's online", true],
      ['invites', 'Invites', QrCode, 'Links and QR codes', team.canInvite],
      ['settings', 'Settings', Settings, 'Name, colour and rules', true],
    ]],
  ]
  const { pathname } = useLocation()
  const place = pathname.slice(base.length + 1).split('/')
  const visiting = extra.flatMap(([, all]) => all).find(([path]) => path === place[0])
  const moreMenu = (
    <div className="grid gap-x-3 sm:grid-cols-3">
      {extra.map(([title, all]) => (
        <section key={title} aria-label={title}>
          <h2 className="px-3 pt-2 pb-1 text-[0.95rem] font-semibold tracking-normal text-soft [font-stretch:100%]">{title}</h2>
          {all.filter(([, , , , may]) => may).map(([path, name, Icon, what]) => (
            <NavLink key={path} to={`${base}/${path}`} aria-label={name} className="group flex min-h-13 items-center gap-3 rounded-2xl px-2.5 py-1.5 hover:bg-mist aria-[current]:bg-mist">
              <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-xl bg-haze transition-colors group-hover:bg-lime group-hover:text-deep group-aria-[current]:bg-lime group-aria-[current]:text-deep"><Icon className="size-5" /></span>
              <span className="min-w-0 leading-tight"><span className="block font-bold">{name}</span><span className="block text-sm text-soft">{what}</span></span>
            </NavLink>
          ))}
        </section>
      ))}
    </div>
  )
  // Each page arrives with one short movement. Tabs inside a project or a chat keep still.
  const stage = useRef<HTMLDivElement>(null), spot = place.slice(0, 2).join('/')
  useEffect(() => arrive(stage.current), [spot])
  const starred = channels.filter((c) => c.starred), plain = channels.filter((c) => !c.starred)
  const sections = [...new Set(plain.map((c) => c.section).filter(Boolean))].sort((a, b) => a.localeCompare(b))
  const chatRow = (c: ChannelSummary) => (
    <NavLink key={c.id} to={`${base}/chat/${c.id}`} className={ROW}><ChannelIcon channel={c} team={team} /><span className={`min-w-0 truncate ${c.unread && c.alerts !== 'none' ? 'font-extrabold' : ''}`}>{channelName(c)}</span>{c.alerts === 'none' && <BellOff aria-label="Alerts off" className={`size-4 shrink-0 opacity-70 ${c.unread ? '' : 'ml-auto'}`} />}{c.calling && <Phone aria-label="In a call now" className="size-4 shrink-0 fill-current" />}<Count n={c.unread} label="Unread:" /></NavLink>
  )
  const icon = 'press relative grid size-10 shrink-0 place-items-center rounded-full hover:bg-panel'
  const tools = (
    <>
      <button type="button" aria-label="Search" title="Search (Ctrl+K)" onClick={() => setOpen('search')} className={icon}><Search aria-hidden className="size-5" /></button>
      <button type="button" aria-label={unseen ? `Notifications, ${unseen} new` : 'Notifications'} title="Notifications" onClick={() => setOpen('notices')} className={icon}>
        <Bell aria-hidden className="size-5" />{unseen > 0 && <span className="settle absolute top-1 right-1 grid min-w-5 place-items-center rounded-full bg-coral text-deep px-1 text-xs font-extrabold">{unseen > 99 ? '99+' : unseen}</span>}
      </button>
    </>
  )
  const tab = 'relative flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-xs font-bold text-soft aria-[current]:text-ink'

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[17rem_minmax(0,1fr)]">
      <title>{`${team.name} | CollabTask`}</title>
      <aside className="scroll-thin sticky top-0 hidden h-dvh flex-col overflow-y-auto px-3 py-4 lg:flex">
        <div className="mb-2 flex items-center pl-1"><Link to={base} className="mr-auto rounded-xl"><Logo /></Link>{tools}</div>
        <TeamMenu team={team} />
        <nav aria-label="Main" className="relative isolate mt-3"><Glide className="rounded-xl bg-solid" on="a[aria-current]:not([popover] *)" />
          <Row to={base} end icon={House}>Home</Row>
          <Row to={`${base}/my-tasks`} icon={ListChecks}>My tasks</Row>
          {daily}
          {visiting && <div key={visiting[0]} className="settle"><Row to={`${base}/${visiting[0]}`} icon={visiting[2]}>{visiting[1]}</Row></div>}
          <Menu wide label={waitingToJoin ? `More, ${waitingToJoin} waiting to join` : 'More'} className={`${ROW} w-full`} button={<><MoreHorizontal aria-hidden className="size-5 shrink-0" />More<Count n={waitingToJoin} label="Waiting to join:" /></>}>{moreMenu}</Menu>
          <Section title="Projects" add="New project" onAdd={maker ? () => setOpen('project') : undefined}>
            {projects.map((p) => (
              <Link key={p.id} to={`${base}/p/${p.id}/board`} aria-current={place[0] === 'p' && place[1] === p.id ? 'page' : undefined} className={ROW}><MiniBalloon look={p.look} shape={p.shape} /><span className="min-w-0 truncate">{p.name}</span></Link>
            ))}
            {!projects.length && <p className="px-3 py-1 text-soft">{maker ? 'None yet.' : 'None shared with you yet.'}</p>}
          </Section>
          {starred.length > 0 && <Section title="Starred">{starred.map(chatRow)}</Section>}
          {sections.map((name) => <Section key={name} title={name}>{plain.filter((c) => c.section === name).map(chatRow)}</Section>)}
          <Section title="Groups" add="New group" onAdd={maker ? () => setOpen('group') : undefined}>
            {plain.filter((c) => c.kind !== 'dm' && !c.section).map(chatRow)}
            {maker && <NavLink to={`${base}/chat`} end className={`${ROW} text-soft`}>Browse all groups</NavLink>}
          </Section>
          <Section title="Direct messages" add="New message" onAdd={() => setOpen('message')}>
            {plain.filter((c) => c.kind === 'dm' && !c.section).map(chatRow)}
          </Section>
        </nav>
        <div className="mt-auto pt-4"><RunningTimer /></div>
      </aside>

      <header className="sticky top-0 z-20 flex items-center bg-mist px-2 py-1.5 lg:hidden"><div className="min-w-0 flex-1"><TeamMenu team={team} /></div>{tools}</header>

      <main style={inCall ? { '--call': '4.5rem' } as CSSProperties : undefined} className="min-w-0 px-3 pb-24 sm:px-5 lg:py-3 lg:pr-4 lg:pl-2">
        {!online && <p role="status" className="mb-3 rounded-2xl bg-coral-soft px-4 py-2.5 font-semibold text-brick">You're offline. Trying to reconnect, and you'll catch up on everything then.</p>}
        <CallBar />
        <div ref={stage}><Outlet context={team} /></div>
      </main>

      <nav aria-label="Main, small screens" className="fixed inset-x-0 bottom-0 z-20 flex border-t border-line bg-panel pb-[env(safe-area-inset-bottom)] lg:hidden">
        <NavLink to={base} end className={tab}><House aria-hidden className="size-6" />Home</NavLink>
        <NavLink to={`${base}/chat`} className={tab}><MessageCircle aria-hidden className="size-6" />Chat{unread > 0 && <span className="absolute top-1.5 left-[calc(50%+6px)] grid min-w-5 place-items-center rounded-full bg-coral px-1 text-xs font-extrabold text-deep"><span className="sr-only">Unread: </span>{unread > 99 ? '99+' : unread}</span>}</NavLink>
        <NavLink to={`${base}/projects`} className={tab}><SquareKanban aria-hidden className="size-6" />Projects</NavLink>
        <NavLink to={`${base}/my-tasks`} className={tab}><ListChecks aria-hidden className="size-6" />My tasks</NavLink>
        <Menu wide label="More" className={tab} button={<><MenuIcon aria-hidden className="size-6" />More</>}><div className="mb-1"><RunningTimer /></div><div className="grid grid-cols-3 gap-1 pb-1">{([['calendar', 'Calendar', CalendarDays], ['pages', 'Pages', NotebookText], ['saved', 'Saved', Bookmark]] as const).map(([path, name, Icon]) => <NavLink key={path} to={`${base}/${path}`} className="press grid min-h-16 place-items-center content-center gap-1 rounded-2xl bg-mist font-bold aria-[current]:bg-lime aria-[current]:text-deep"><Icon aria-hidden className="size-5" />{name}</NavLink>)}</div>{moreMenu}</Menu>
      </nav>

      {open === 'search' && <SearchWindow team={team} onClose={close} />}
      {open === 'notices' && <Notices team={team} onClose={close} />}
      {open === 'group' && <NewGroup team={team} onClose={close} />}
      {open === 'message' && <NewMessage team={team} onClose={close} />}
      {open === 'project' && <NewProject team={team} onClose={close} />}
      <ProfileCard team={team} me={me} openChat={openDirect} />
      <NewTaskWindow team={team} projects={projects} />
      {task && <TaskWindow key={task} id={task} team={team} onClose={() => setTask(null)} />}
    </div>
  )
}
