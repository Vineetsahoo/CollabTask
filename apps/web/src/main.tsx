import { QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, Navigate, Outlet, RouterProvider, useLocation } from 'react-router'
import { Toaster } from 'sonner'
import { auth, queries } from './api.ts'
import { useLive } from './live.ts'
import { ForgotPassword, ResetPassword, SignIn, SignUp } from './pages/account.tsx'
import { Home, NotFound, PageError } from './pages/home.tsx'
import { Invites } from './pages/invites.tsx'
import { EnterCode, Join } from './pages/join.tsx'
import { People } from './pages/people.tsx'
import { Settings } from './pages/settings.tsx'
import { NewTeam, OpenApp, TeamLayout } from './pages/team.tsx'
import { Loading } from './ui.tsx'
import './styles.css'

function Root() {
  useLive(auth.useSession().data?.user.id)
  return (
    <>
      <Outlet />
      <Toaster position="bottom-right" mobileOffset={{ bottom: 84 }} toastOptions={{ style: { fontFamily: 'inherit', fontSize: '1rem', background: '#12372A', color: '#fff', border: 0 } }} />
    </>
  )
}

function SignedIn() {
  const { data, isPending } = auth.useSession()
  const { pathname } = useLocation()
  if (isPending) return <Loading />
  return data ? <Outlet /> : <Navigate to={`/sign-in?next=${encodeURIComponent(pathname)}`} replace />
}

const router = createBrowserRouter([
  {
    element: <Root />,
    errorElement: <PageError />,
    children: [
      { path: '/', element: <Home /> },
      { path: '/sign-in', element: <SignIn /> },
      { path: '/sign-up', element: <SignUp /> },
      { path: '/forgot', element: <ForgotPassword /> },
      { path: '/reset', element: <ResetPassword /> },
      { path: '/join', element: <EnterCode /> },
      { path: '/join/:key', element: <Join /> },
      {
        element: <SignedIn />,
        children: [
          { path: '/app', element: <OpenApp /> },
          { path: '/new-team', element: <NewTeam /> },
          {
            path: '/t/:teamId',
            element: <TeamLayout />,
            children: [
              { index: true, element: <People /> },
              { path: 'invites', element: <Invites /> },
              { path: 'settings', element: <Settings /> },
            ],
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
