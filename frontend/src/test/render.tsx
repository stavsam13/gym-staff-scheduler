import { render } from '@testing-library/react'
import { createMemoryRouter } from 'react-router'
import { createQueryClient } from '../api/queryClient'
import App from '../App'
import { routes } from '../routes'

/** Render the whole app (auth, data, layout) at ``path`` against the mock API. */
export function renderApp(path = '/') {
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  const queryClient = createQueryClient()
  queryClient.setDefaultOptions({ queries: { retry: false, staleTime: Infinity } })
  return { router, ...render(<App router={router} queryClient={queryClient} />) }
}
