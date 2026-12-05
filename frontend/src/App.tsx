import { type QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import { createBrowserRouter, type createMemoryRouter } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { createQueryClient } from './api/queryClient'
import { AuthProvider } from './auth/AuthProvider'
import { useAuth } from './auth/useAuth'
import { SignIn } from './pages/SignIn'
import { routes } from './routes'

type Router = ReturnType<typeof createBrowserRouter> | ReturnType<typeof createMemoryRouter>

function Gate({ router }: { router: Router }) {
  const { state } = useAuth()
  return state.status === 'signedIn' ? <RouterProvider router={router} /> : <SignIn />
}

export default function App({
  router,
  queryClient,
}: {
  router?: Router
  queryClient?: QueryClient
}) {
  const [client] = useState(() => queryClient ?? createQueryClient())
  const [appRouter] = useState(() => router ?? createBrowserRouter(routes))
  return (
    <QueryClientProvider client={client}>
      <AuthProvider>
        <Gate router={appRouter} />
      </AuthProvider>
    </QueryClientProvider>
  )
}
