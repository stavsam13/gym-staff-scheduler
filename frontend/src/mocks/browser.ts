import { setupWorker } from 'msw/browser'
import { isoDate } from '../lib/format'
import { createDb } from './db'
import { addDemoData } from './demo'
import { handlers } from './handlers'

/** Serve the API from the browser (development without AWS). */
export async function startMockApi(): Promise<void> {
  const db = createDb()
  addDemoData(db, isoDate(new Date()))
  db.jobMs = 2500 // long enough to see the progress
  const worker = setupWorker(...handlers(db))
  await worker.start({
    serviceWorker: { url: `${import.meta.env.BASE_URL}mockServiceWorker.js` },
    onUnhandledFrame: 'bypass',
    quiet: true,
  })
}
