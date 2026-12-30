import { QueryClientProvider } from '@tanstack/react-query'
import { StrictMode, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, Navigate, Outlet, RouterProvider, useLocation } from 'react-router'
import { Toaster, toast, useSonner } from 'sonner'
import { auth, queries } from './api.ts'
import { joinCall, roomElement, wireCalls } from './call.ts'
import { CallBar, CallSound } from './callbar.tsx'
import { useLive } from './live.ts'
import { Recover, SignIn, SignUp } from './pages/account.tsx'
import { NotFound, PageError } from './pages/oops.tsx'
import { Landing } from './pages/landing.tsx'
import { EnterCode, Join } from './pages/join.tsx'
import { Party } from './art.tsx'
import puff from './assets/puff/puff.webp'
import { useWaking } from './wake.ts'
import { useSkyKeeper } from './sky.tsx'
import { reportProblems } from './problem.ts'
import { Loading } from './ui.tsx'
import './styles.css'

const ring = (from: { channelId: string; teamId: string; name: string }) => void toast(`${from.name} is calling you`, {
  duration: 30_000,
  action: { label: 'Join', onClick: () => void router.navigate(`/t/${from.teamId}/chat/${from.channelId}`).then(() => joinCall(from)) },
})
const onSocket = (s: Parameters<typeof wireCalls>[0]) => wireCalls(s, ring)

reportProblems()

function Root() {
  useSkyKeeper()
  useLive(auth.useSession().data?.user.id, onSocket)
  const inTeam = useLocation().pathname.startsWith('/t/')
  const toasts = useRef<HTMLDivElement>(null)
  // In a call, what you talk about is at the bottom and beside you, so messages come from the top.
  const calling = roomElement.use()
  const newest = useSonner().toasts[0]?.id
  // Shown again each time, which puts it above a window that opened in the meantime.
  useEffect(() => {
    toasts.current?.hidePopover()
    if (newest !== undefined) toasts.current?.showPopover()
  }, [newest, calling])
  const messages = <div ref={toasts} popover="manual" className="toasts"><Toaster position={calling ? 'top-center' : 'bottom-right'} offset={calling ? { top: 76 } : { bottom: 96, right: 24 }} mobileOffset={calling ? { top: 68 } : { bottom: 84 }} toastOptions={{ style: { fontFamily: 'var(--font-sans)', fontSize: '1rem', background: 'var(--color-solid)', color: '#fff', border: 0 } }} /></div>
  return (
    <>
      {!inTeam && <CallBar />}
      <Outlet />
      <CallSound />
      <Waking />
      <Party />
      {calling ? createPortal(messages, calling) : messages}
    </>
  )
}

/** Shown while the free server wakes up, so nobody thinks the site is broken. */
function Waking() {
  const waking = useWaking()
  return (
    <div role="status" className="pointer-events-none fixed inset-x-3 top-3 z-50 grid justify-items-center">
      {waking && (
        <div className="settle on-sky flex max-w-md items-center gap-4 rounded-3xl bg-solid py-3 pr-6 pl-4 text-white shadow-(--lift)">
          <img src={puff} alt="" className="float h-14 w-auto shrink-0" />
          <p className="leading-snug"><strong className="block text-lg">Waking CollabTask up</strong>It sleeps when nobody is here. This takes about half a minute, then carries on by itself.</p>
        </div>
      )}
    </div>
  )
}

function SignedIn() {
  const { data, isPending } = auth.useSession()
  const { pathname, search } = useLocation()
  if (isPending) return <Loading />
  return data ? <Outlet /> : <Navigate to={`/sign-in?next=${encodeURIComponent(pathname + search)}`} replace />
}

// People reading the front page don't have to download the app. Each part loads when it is opened.
const router = createBrowserRouter([
  {
    element: <Root />,
    HydrateFallback: Loading,
    errorElement: <PageError />,
    children: [
      { path: '/', element: <Landing /> },
      { path: '/sign-in', element: <SignIn /> },
      { path: '/sign-up', element: <SignUp /> },
      { path: '/recover', element: <Recover /> },
      { path: '/privacy', lazy: async () => ({ Component: (await import('./pages/legal.tsx')).Privacy }) },
      { path: '/cookies', lazy: async () => ({ Component: (await import('./pages/legal.tsx')).Cookies }) },
      { path: '/terms', lazy: async () => ({ Component: (await import('./pages/legal.tsx')).Terms }) },
      { path: '/f/:token', lazy: async () => ({ Component: (await import('./pages/ask.tsx')).Ask }) },
      { path: '/join', element: <EnterCode /> },
      { path: '/join/:key', element: <Join /> },
      {
        element: <SignedIn />,
        children: [
          { path: '/app', lazy: async () => ({ Component: (await import('./pages/team.tsx')).OpenApp }) },
          { path: '/account', lazy: async () => ({ Component: (await import('./pages/you.tsx')).Account }) },
          { path: '/new-team', lazy: async () => ({ Component: (await import('./pages/team.tsx')).NewTeam }) },
          {
            path: '/t/:teamId',
            lazy: async () => ({ Component: (await import('./pages/team.tsx')).TeamLayout }),
            // A fault on one page leaves the menu working.
            children: [{
              errorElement: <PageError />,
              children: [
                { index: true, lazy: async () => ({ Component: (await import('./pages/home.tsx')).Home }) },
                { path: 'chat', lazy: async () => ({ Component: (await import('./pages/chat.tsx')).Chats }) },
                { path: 'chat/:channelId', lazy: async () => ({ Component: (await import('./pages/chat.tsx')).Conversation }) },
                { path: 'projects', lazy: async () => ({ Component: (await import('./pages/project.tsx')).Projects }) },
                { path: 'p/:projectId', element: <Navigate to="board" replace /> },
                { path: 'p/:projectId/:view', lazy: async () => ({ Component: (await import('./pages/project.tsx')).Project }) },
                { path: 'my-tasks', lazy: async () => ({ Component: (await import('./pages/tasks.tsx')).MyTasks }) },
                { path: 'calendar', lazy: async () => ({ Component: (await import('./pages/calendar.tsx')).TeamCalendar }) },
                { path: 'away', lazy: async () => ({ Component: (await import('./pages/away.tsx')).CatchUp }) },
                { path: 'saved', lazy: async () => ({ Component: (await import('./pages/saved.tsx')).SavedPage }) },
                { path: 'pages', lazy: async () => ({ Component: (await import('./pages/pages.tsx')).Pages }) },
                { path: 'pages/:pageId', lazy: async () => ({ Component: (await import('./pages/pages.tsx')).OnePage }) },
                { path: 'goals', lazy: async () => ({ Component: (await import('./pages/goals.tsx')).Goals }) },
                { path: 'workload', lazy: async () => ({ Component: (await import('./pages/goals.tsx')).Workload }) },
                { path: 'check-ins', lazy: async () => ({ Component: (await import('./pages/checkins.tsx')).Checkins }) },
                { path: 'activity', lazy: async () => ({ Component: (await import('./pages/activity.tsx')).ActivityPage }) },
                { path: 'time', lazy: async () => ({ Component: (await import('./pages/time.tsx')).TimePage }) },
                { path: 'reports', lazy: async () => ({ Component: (await import('./pages/reports.tsx')).Reports }) },
                { path: 'workflows', lazy: async () => ({ Component: (await import('./pages/workflows.tsx')).Workflows }) },
                { path: 'people', lazy: async () => ({ Component: (await import('./pages/people.tsx')).People }) },
                { path: 'invites', lazy: async () => ({ Component: (await import('./pages/invites.tsx')).Invites }) },
                { path: 'settings', lazy: async () => ({ Component: (await import('./pages/settings.tsx')).Settings }) },
                { path: '*', element: <NotFound /> },
              ],
            }],
          },
        ],
      },
      { path: '*', element: <NotFound /> },
    ],
  },
])

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queries}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
)
