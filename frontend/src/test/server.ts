import { setupServer } from 'msw/node'
import { createDb, type MockDb } from '../mocks/db'
import { handlers } from '../mocks/handlers'

/** The mock API for tests; `withDb` swaps in fresh data for one test. */
export const server = setupServer()

export function withDb(db: MockDb = createDb()): MockDb {
  server.resetHandlers(...handlers(db))
  return db
}
