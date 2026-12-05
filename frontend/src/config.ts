const env = import.meta.env

const apiUrl = env.VITE_API_URL?.replace(/\/+$/, '')

/** Runtime settings, from Vite env variables (see `.env.example`). */
export const config = {
  /** No API URL in development means: use the in-browser mock API. */
  mockApi: env.VITE_MOCK_API === '1' || (env.DEV && !apiUrl),
  apiUrl: apiUrl ?? '/api',
  authMode: env.VITE_AUTH_MODE ?? (apiUrl ? 'cognito' : 'mock'),
} as const

/** Absolute URL of an API path (``/settings`` -> ``https://…/settings``). */
export function apiHref(path: string): string {
  const base = config.apiUrl.startsWith('http')
    ? config.apiUrl
    : new URL(config.apiUrl, window.location.origin).toString().replace(/\/+$/, '')
  return `${base}${path}`
}
