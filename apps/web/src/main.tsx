import { QueryClientProvider } from '@tanstack/react-query'
import { StrictMode, useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, Navigate, Outlet, RouterProvider, useLocation } from 'react-router'
import { Toaster, useSonner } from 'sonner'
import { auth, queries } from './api.ts'
import { useLive } from './live.ts'
import { ForgotPassword, ResetPassword, SignIn, SignUp } from './pages/account.tsx'
import { NotFound, PageError } from './pages/oops.tsx'
import { Landing } from './pages/landing.tsx'
import { EnterCode, Join } from './pages/join.tsx'
import { Loading } from './ui.tsx'
import './styles.css'

function Root() {
  useLive(auth.useSession().data?.user.id)
  const toasts = useRef<HTMLDivElement>(null)
  const newest = useSonner().toasts[0]?.id
  // Shown again each time, which puts it above a window that opened in the meantime.
  useEffect(() => {
    toasts.current?.hidePopover()
    if (newest !== undefined) toasts.current?.showPopover()
  }, [newest])
  return (
    <>
      <Outlet />
      <div ref={toasts} popover="manual" className="toasts"><Toaster position="bottom-right" offset={{ bottom: 96, right: 24 }} mobileOffset={{ bottom: 84 }} toastOptions={{ style: { fontFamily: 'inherit', fontSize: '1rem', background: '#0a1230', color: '#fff', border: 0 } }} /></div>
    </>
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
      { path: '/forgot', element: <ForgotPassword /> },
      { path: '/reset', element: <ResetPassword /> },
      { path: '/join', element: <EnterCode /> },
      { path: '/join/:key', element: <Join /> },
      {
        element: <SignedIn />,
        children: [
          { path: '/app', lazy: async () => ({ Component: (await import('./pages/team.tsx')).OpenApp }) },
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
