/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Base URL of the HTTP API, e.g. https://abc.execute-api.eu-central-1.amazonaws.com */
  readonly VITE_API_URL?: string
  /** "1" serves the API from the in-browser mock (default in `pnpm dev` without an API URL). */
  readonly VITE_MOCK_API?: string
  /** "mock" signs in a demo manager; "cognito" uses the real login (Phase 3l). */
  readonly VITE_AUTH_MODE?: 'mock' | 'cognito'
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
