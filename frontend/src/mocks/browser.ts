import { setupWorker } from 'msw/browser'
import { createDb } from './db'
import { handlers } from './handlers'

/** Serve the API from the browser (development without AWS). */
export async function startMockApi(): Promise<void> {
  const worker = setupWorker(...handlers(createDb()))
  await worker.start({
    serviceWorker: { url: `${import.meta.env.BASE_URL}mockServiceWorker.js` },
    onUnhandledFrame: 'bypass',
    quiet: true,
  })
}
