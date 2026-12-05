/**
 * The mock API: the same routes and JSON as the real one (PRD §8.4), served in the
 * browser by MSW for `pnpm dev` and in Node for tests. Each Phase 3 job adds the
 * routes its pages need; anything else answers 501 so a gap is obvious.
 */
import { delay, http, HttpResponse, type HttpHandler } from 'msw'
import type {
  Employee,
  OverrideRecord,
  Settings,
  ShiftType,
  Slot,
  StaffingCurve,
} from '../api/types.gen'
import { apiHref } from '../config'
import { newId, type MockDb } from './db'

const json = (body: unknown, status = 200) => HttpResponse.json(body as object, { status })
const notFound = (what: string) => json({ message: `${what} not found` }, 404)
const invalid = (message: string) => json({ message }, 422)
/** The backend's 422 shape for a body that fails validation. */
const invalidBody = (loc: string[], message: string) =>
  json({ message: 'invalid request body', details: [{ loc, message }] }, 422)

const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + m
}
const TIME = /^([01]\d|2[0-4]):[0-5]\d$/

/** Mirrors the backend's ShiftType validation. */
function checkShiftType(st: ShiftType) {
  if (!st.name?.trim()) return invalidBody(['name'], 'name is required')
  if (!TIME.test(st.start)) return invalidBody(['start'], 'time must be HH:MM')
  if (!TIME.test(st.end)) return invalidBody(['end'], 'time must be HH:MM')
  if (minutes(st.end) <= minutes(st.start)) return invalidBody([], 'end must be after start')
  if (!st.weekdays?.length) return invalidBody(['weekdays'], 'pick at least one day')
  return null
}

function checkSlots(slots: Slot[], loc: string[]) {
  const hours = slots.map((slot) => slot.hour)
  if (new Set(hours).size !== hours.length) return invalidBody(loc, 'an hour appears twice')
  if (slots.some((slot) => slot.minStaff < 0)) return invalidBody(loc, 'minimum must be ≥ 0')
  return null
}

export function handlers(db: MockDb): HttpHandler[] {
  const url = (path: string) => apiHref(path)

  return [
    // ------------------------------------------------------------------ settings
    http.get(url('/settings'), async () => {
      await delay()
      return json(db.settings)
    }),
    http.put(url('/settings'), async ({ request }) => {
      const body = (await request.json()) as Settings
      if (body.leaveCountingBasis !== undefined && ![5, 6].includes(body.leaveCountingBasis))
        return invalidBody(['leaveCountingBasis'], 'must be 5 or 6')
      if (body.timeLimitSeconds !== undefined && body.timeLimitSeconds <= 0)
        return invalidBody(['timeLimitSeconds'], 'must be greater than 0')
      db.settings = body
      return json(db.settings)
    }),

    // ------------------------------------------------- shift types and staffing
    http.get(url('/shift-types'), () => json(db.shiftTypes)),
    http.post(url('/shift-types'), async ({ request }) => {
      const st = { ...((await request.json()) as ShiftType), id: newId() }
      const problem = checkShiftType(st)
      if (problem) return problem
      db.shiftTypes.push(st)
      return json(st, 201)
    }),
    http.put(url('/shift-types/:id'), async ({ params, request }) => {
      const index = db.shiftTypes.findIndex((t) => t.id === params.id)
      if (index < 0) return notFound('shift type')
      const st = { ...((await request.json()) as ShiftType), id: String(params.id) }
      const problem = checkShiftType(st)
      if (problem) return problem
      db.shiftTypes[index] = st
      return json(st)
    }),
    http.delete(url('/shift-types/:id'), ({ params }) => {
      const before = db.shiftTypes.length
      db.shiftTypes = db.shiftTypes.filter((t) => t.id !== params.id)
      return db.shiftTypes.length < before ? new HttpResponse(null, { status: 204 }) : notFound('shift type')
    }),
    http.get(url('/staffing-curve'), () => json({ weekdays: db.staffingCurve })),
    http.put(url('/staffing-curve'), async ({ request }) => {
      const body = (await request.json()) as StaffingCurve
      for (const [day, slots] of Object.entries(body.weekdays)) {
        const problem = checkSlots(slots, ['weekdays', day])
        if (problem) return problem
      }
      db.staffingCurve = Object.fromEntries(
        Object.entries(body.weekdays)
          .filter(([, slots]) => slots.length)
          .map(([day, slots]) => [day, [...slots].sort((a, b) => a.hour - b.hour)]),
      )
      return json({ weekdays: db.staffingCurve })
    }),
    http.get(url('/overrides'), () => json(db.overrides)),
    http.post(url('/overrides'), async ({ request }) => {
      const body = (await request.json()) as Omit<OverrideRecord, 'id'>
      if (!/^\d{4}-\d{2}-\d{2}$/.test(body.date ?? '')) return invalidBody(['date'], 'invalid date')
      const problem = body.slots ? checkSlots(body.slots, ['slots']) : null
      if (problem) return problem
      const override: OverrideRecord = { ...body, id: newId() }
      db.overrides.push(override)
      return json(override, 201)
    }),
    http.delete(url('/overrides/:id'), ({ params }) => {
      const before = db.overrides.length
      db.overrides = db.overrides.filter((o) => o.id !== params.id)
      return db.overrides.length < before ? new HttpResponse(null, { status: 204 }) : notFound('override')
    }),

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
