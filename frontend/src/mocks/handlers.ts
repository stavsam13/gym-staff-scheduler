/**
 * The mock API: the same routes and JSON as the real one (PRD §8.4), served in the
 * browser by MSW for `pnpm dev` and in Node for tests. Each Phase 3 job adds the
 * routes its pages need; anything else answers 501 so a gap is obvious.
 */
import { delay, http, HttpResponse, type HttpHandler } from 'msw'
import type { Employee, Settings } from '../api/types.gen'
import { apiHref } from '../config'
import { newId, type MockDb } from './db'

const json = (body: unknown, status = 200) => HttpResponse.json(body as object, { status })
const notFound = (what: string) => json({ message: `${what} not found` }, 404)
const invalid = (message: string) => json({ message }, 422)

export function handlers(db: MockDb): HttpHandler[] {
  const url = (path: string) => apiHref(path)

  return [
    // ------------------------------------------------------------------ settings
    http.get(url('/settings'), async () => {
      await delay()
      return json(db.settings)
    }),
    http.put(url('/settings'), async ({ request }) => {
      db.settings = (await request.json()) as Settings
      return json(db.settings)
    }),
    http.get(url('/shift-types'), () => json(db.shiftTypes)),
    http.get(url('/staffing-curve'), () => json({ weekdays: db.staffingCurve })),
    http.get(url('/overrides'), () => json(db.overrides)),

    // ----------------------------------------------------------------- employees
    http.get(url('/employees'), async () => {
      await delay()
      return json(db.employees)
    }),
    http.get(url('/employees/:id'), ({ params }) => {
      const employee = db.employees.find((e) => e.id === params.id)
      return employee ? json(employee) : notFound('employee')
    }),
    http.post(url('/employees'), async ({ request }) => {
      const body = (await request.json()) as Omit<Employee, 'id'>
      if (!body.name?.trim()) return invalid('name is required')
      const employee: Employee = { ...body, id: newId() }
      db.employees.push(employee)
      return json(employee, 201)
    }),

    // ------------------------------------------------------- read-only for now
    http.get(url('/rules'), () => json(db.rules)),
    http.get(url('/leave'), () => json(db.leave)),
    http.get(url('/history'), () => json(db.history)),
    http.get(url('/publications'), () => json(db.publications)),
    http.get(url('/plans/:month'), ({ params }) =>
      json({ month: params.month, head: null, versions: [] }),
    ),

    // --------------------------------------------------------- not mocked yet
    http.all(url('/*'), ({ request }) =>
      json({ message: `${request.method} ${new URL(request.url).pathname} is not in the mock API yet` }, 501),
    ),
  ]
}
