/**
 * The mock API: the same routes and JSON as the real one (PRD §8.4), served in the
 * browser by MSW for `pnpm dev` and in Node for tests. Each Phase 3 job adds the
 * routes its pages need; anything else answers 501 so a gap is obvious.
 */
import { delay, http, HttpResponse, type HttpHandler } from 'msw'
import type {
  CoverCheck,
  DropCheck,
  Assignment,
  Employee,
  ImportCommit,
  EmployeeQuickAdd,
  LeaveBalance,
  LeaveRecord,
  GenerateRequest,
  Job,
  OverrideRecord,
  PlanDiff,
  PlanEdit,
  ReplanRequest,
  Rule,
  Settings,
  ShiftType,
  Slot,
  StaffingCurve,
} from '../api/types.gen'
import { apiHref } from '../config'
import { shortDate } from '../lib/format'
import { clampToYear, countLeaveDays, overlapping } from '../lib/leave'
import { nameKey } from '../lib/quickAdd'
import { mondaysOf, planningDates, weekDates } from '../lib/roster'
import { newId, type MockDb } from './db'
import { fakeImportCommit, fakeImportPreview } from './fakeImport'
import { fakeCheck } from './fakeCheck'
import { fakeCover } from './fakeCover'
import { fakeDrops } from './fakeDrops'
import { fakePublication, fakeSolve, planVersion, publicationCsv } from './fakePlan'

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

/** Mirrors the backend's Employee validation. */
function checkEmployee(e: Omit<Employee, 'id'>) {
  if (!e.name?.trim()) return invalidBody(['name'], 'name is required')
  if (e.name.length > 80) return invalidBody(['name'], 'at most 80 characters')
  if (!(e.contractHours >= 1 && e.contractHours <= 12))
    return invalidBody(['contractHours'], 'must be between 1 and 12')
  if (e.daysPerWeek !== undefined && !(e.daysPerWeek >= 0 && e.daysPerWeek <= 6))
    return invalidBody(['daysPerWeek'], 'must be between 0 and 6')
  if ((e.note ?? '').length > 500) return invalidBody(['note'], 'at most 500 characters')
  return null
}

/** Mirrors the solver's Rule validation and the API's employee check (FR-9). */
function checkRule(db: MockDb, r: Omit<Rule, 'id'>) {
  const p = r.params ?? {}
  const ids = new Set(db.employees.map((e) => e.id))
  if (!ids.has(r.employeeId)) return invalid(`unknown employee ${r.employeeId}`)
  if (r.from && r.to && r.to < r.from) return invalidBody([], "'to' is before 'from'")
  switch (r.type) {
    case 'FAMILY_ONLY':
    case 'PREFER_FAMILY':
    case 'AVOID_FAMILY':
      if (!['morning', 'night'].includes(String(p.family))) return invalidBody(['params'], 'pick mornings or nights')
      break
    case 'ALLOWED_SHIFTS':
      if (!Array.isArray(p.shifts) || !p.shifts.length)
        return invalidBody(['params'], "'shifts' must be a non-empty list of 'HH:MM-HH:MM'")
      break
    case 'EARLIEST_START':
    case 'LATEST_END':
      if (!TIME.test(String(p.time))) return invalidBody(['params'], 'time must be HH:MM')
      break
    case 'NEVER_WEEKDAY':
      if (!Array.isArray(p.weekdays) || !p.weekdays.length)
        return invalidBody(['params'], "'weekdays' must be a non-empty list of 0..6")
      break
    case 'UNAVAILABLE_DATE':
      if (!r.from) return invalidBody([], "UNAVAILABLE_DATE needs 'from' (and optionally 'to')")
      break
    case 'MAX_SATURDAYS_MONTH':
    case 'MAX_NIGHTS_WEEK':
      if (!(Number(p.max) >= 0)) return invalidBody(['params'], "'max' must be >= 0")
      break
    case 'NOT_WITH':
    case 'ALWAYS_WITH':
      if (p.otherEmployeeId === r.employeeId)
        return invalidBody([], 'a pair rule needs two different employees')
      if (!ids.has(String(p.otherEmployeeId))) return invalid(`unknown employee ${String(p.otherEmployeeId)}`)
      break
  }
  return null
}

/** FR-13 like the backend: working days by type, public holidays not counted. */
function leaveBalance(db: MockDb, employee: Employee, year: number): LeaveBalance {
  const basis = db.settings.leaveCountingBasis ?? 5
  const holidays = new Set((db.holidays[String(year)] ?? []).map((h) => h.date))
  const byType: Record<string, number> = { annual: 0, sick: 0, other: 0 }
  let holidaysSkipped = 0
  for (const lv of db.leave.filter((l) => l.employeeId === employee.id)) {
    const part = clampToYear(lv, year)
    if (!part) continue
    const count = countLeaveDays(part.start, part.end, basis, holidays)
    const type = lv.type ?? 'annual'
    byType[type] += count.days
    if (type === 'annual') holidaysSkipped += count.holidays
  }
  const allowance = employee.leaveAllowance?.[String(year)] ?? null
  return {
    employeeId: employee.id,
    year,
    allowance,
    used: byType.annual,
    remaining: allowance === null ? null : allowance - byType.annual,
    byType,
    countingBasis: basis,
    holidaysSkipped,
  }
}

const DATE = /^\d{4}-\d{2}-\d{2}$/

/** Mirrors the backend's LeaveRecord validation. */
function checkLeave(db: MockDb, lv: Omit<LeaveRecord, 'id'>) {
  if (!DATE.test(lv.start ?? '')) return invalidBody(['start'], 'Input should be a valid date')
  if (!DATE.test(lv.end ?? '')) return invalidBody(['end'], 'Input should be a valid date')
  if (lv.end < lv.start) return invalidBody([], 'Value error, end is before start')
  if ((lv.note ?? '').length > 500) return invalidBody(['note'], 'at most 500 characters')
  if (!db.employees.some((e) => e.id === lv.employeeId)) return notFound('employee')
  return null
}

/** The backend's warnings after saving leave (FR-14): it is saved either way. */
function leaveWarnings(db: MockDb, lv: LeaveRecord): string[] {
  const warnings = overlapping(lv, db.leave).map(
    (o) => `Overlaps other ${o.type ?? 'annual'} leave, ${shortDate(o.start)} to ${shortDate(o.end)}/${o.end.slice(0, 4)}`,
  )
  if ((lv.type ?? 'annual') !== 'annual') return warnings
  const employee = db.employees.find((e) => e.id === lv.employeeId)!
  for (let year = Number(lv.start.slice(0, 4)); year <= Number(lv.end.slice(0, 4)); year++) {
    const b = leaveBalance(db, employee, year)
    if (b.remaining !== null && b.remaining < 0)
      warnings.push(`${year}: ${b.used} annual-leave days used, ${-b.remaining} over the allowance of ${b.allowance}`)
  }
  return warnings
}

// ---------------------------------------------------------------------- plans
const findPlan = (db: MockDb, month: string, version: string) =>
  (db.plans[month] ?? []).find((p) => p.version === Number(version))

const sortAssignments = (list: Assignment[]) =>
  [...list].sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.start.localeCompare(b.start) ||
      a.employeeId.localeCompare(b.employeeId),
  )

function outsideMonth(month: string, assignments: Assignment[]): string | null {
  const dates = new Set(planningDates(month))
  return assignments.map((a) => a.date).find((d) => !dates.has(d)) ?? null
}

/** Like the backend: 202 with a job the client polls (FR-16). */
function queue(
  db: MockDb,
  kind: Job['kind'],
  month: string,
  baseVersion: number | null,
  fromDate: string | null,
  extra: Pick<Job, 'weeks' | 'followLastWeek'> = {},
) {
  if (baseVersion !== null && !findPlan(db, month, String(baseVersion)))
    return notFound('plan version')
  const now = new Date().toISOString()
  const job: Job = { id: newId(), kind, month, status: 'queued', baseVersion, fromDate, ...extra, createdAt: now, updatedAt: now }
  db.jobs[job.id] = job
  return json({ jobId: job.id, status: job.status }, 202)
}

/** Move a job along with the clock; when its time is up, solve and store the version. */
function advance(db: MockDb, job: Job): Job {
  if (job.status === 'succeeded' || job.status === 'failed') return job
  const age = Date.now() - Date.parse(job.createdAt)
  if (age < db.jobMs / 3) return job
  if (age < db.jobMs) return Object.assign(job, { status: 'running' })
  const done = { updatedAt: new Date().toISOString() }
  if (!db.employees.some((e) => e.active !== false))
    return Object.assign(job, done, { status: 'failed', error: 'add at least one active employee first' })
  const base = job.baseVersion ? findPlan(db, job.month, String(job.baseVersion)) : undefined
  const plan = fakeSolve(db, job.month, {
    base,
    fromDate: job.fromDate ?? undefined,
    weeks: job.weeks,
    followLastWeek: job.followLastWeek,
  })
  ;(db.plans[job.month] ??= []).push(plan)
  return Object.assign(job, done, { status: 'succeeded', planVersion: plan.version })
}

/** Like the backend's diff: every person-day whose shift changed, by name then date. */
function changesBetween(db: MockDb, before: Assignment[], after: Assignment[]) {
  const label = (a?: Assignment) => (a ? `${a.start}-${a.end}` : null)
  const cells = (list: Assignment[]) => new Map(list.map((a) => [`${a.employeeId} ${a.date}`, a]))
  const [old, now] = [cells(before), cells(after)]
  const names = new Map(db.employees.map((e) => [e.id, e.name]))
  return [...new Set([...old.keys(), ...now.keys()])]
    .filter((k) => label(old.get(k)) !== label(now.get(k)))
    .map((k) => {
      const [employeeId, date] = k.split(' ')
      return {
        employeeId,
        date,
        name: names.get(employeeId) ?? 'Former employee',
        before: label(old.get(k)),
        after: label(now.get(k)),
      }
    })
    .sort((a, b) => a.name.localeCompare(b.name) || a.date.localeCompare(b.date))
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
    http.post(url('/employees/bulk'), async ({ request }) => {
      const rows = (await request.json()) as EmployeeQuickAdd[]
      if (!rows.length) return invalid('send at least one row')
      for (const [i, row] of rows.entries()) {
        const problem = checkEmployee(row)
        if (problem) return invalidBody([String(i), 'name'], 'name is required')
      }
      const existing = new Set(db.employees.map((e) => nameKey(e.name)))
      const created: Employee[] = []
      for (const row of rows) {
        if (existing.has(nameKey(row.name))) continue
        const employee: Employee = {
          id: newId(),
          name: row.name.trim(),
          contractHours: row.contractHours,
          daysPerWeek: 5,
          leaveAllowance: {},
          active: true,
          note: '',
        }
        db.employees.push(employee)
        existing.add(nameKey(employee.name))
        created.push(employee)
      }
      return json(created, 201)
    }),
    http.post(url('/employees'), async ({ request }) => {
      const body = (await request.json()) as Omit<Employee, 'id'>
      const problem = checkEmployee(body)
      if (problem) return problem
      const employee: Employee = { daysPerWeek: 5, active: true, note: '', leaveAllowance: {}, ...body, name: body.name.trim(), id: newId() }
      db.employees.push(employee)
      return json(employee, 201)
    }),
    http.put(url('/employees/:id'), async ({ params, request }) => {
      const index = db.employees.findIndex((e) => e.id === params.id)
      if (index < 0) return notFound('employee')
      const body = (await request.json()) as Employee
      const problem = checkEmployee(body)
      if (problem) return problem
      db.employees[index] = { ...body, name: body.name.trim(), id: String(params.id) }
      return json(db.employees[index])
    }),
    http.delete(url('/employees/:id'), ({ params }) => {
      const id = String(params.id)
      if (!db.employees.some((e) => e.id === id)) return notFound('employee')
      db.employees = db.employees.filter((e) => e.id !== id)
      db.rules = db.rules.filter((r) => r.employeeId !== id && r.params?.otherEmployeeId !== id)
      db.leave = db.leave.filter((l) => l.employeeId !== id)
      return new HttpResponse(null, { status: 204 })
    }),
    http.get(url('/employees/:id/leave-balance'), ({ params, request }) => {
      const employee = db.employees.find((e) => e.id === params.id)
      if (!employee) return notFound('employee')
      const year = Number(new URL(request.url).searchParams.get('year') ?? new Date().getFullYear())
      return json(leaveBalance(db, employee, year))
    }),
    http.get(url('/holidays'), ({ request }) => {
      const year = new URL(request.url).searchParams.get('year') ?? String(new Date().getFullYear())
      const list = db.holidays[year]
      return list ? json(list) : invalid(`the mock API knows holidays for ${Object.keys(db.holidays)[0]}–${Object.keys(db.holidays).at(-1)} only`)
    }),

    // --------------------------------------------------------------------- rules
    http.get(url('/rules'), () => json(db.rules)),
    http.post(url('/rules'), async ({ request }) => {
      const body = (await request.json()) as Omit<Rule, 'id'>
      const problem = checkRule(db, body)
      if (problem) return problem
      const rule: Rule = { params: {}, weight: 10, ...body, id: newId() }
      db.rules.push(rule)
      return json(rule, 201)
    }),
    http.put(url('/rules/:id'), async ({ params, request }) => {
      const index = db.rules.findIndex((r) => r.id === params.id)
      if (index < 0) return notFound('rule')
      const body = (await request.json()) as Rule
      const problem = checkRule(db, body)
      if (problem) return problem
      db.rules[index] = { ...body, id: String(params.id) }
      return json(db.rules[index])
    }),
    http.delete(url('/rules/:id'), ({ params }) => {
      const before = db.rules.length
      db.rules = db.rules.filter((r) => r.id !== params.id)
      return db.rules.length < before ? new HttpResponse(null, { status: 204 }) : notFound('rule')
    }),

    // -------------------------------------------------------------------- leave
    http.get(url('/leave'), ({ request }) => {
      const params = new URL(request.url).searchParams
      const employeeId = params.get('employeeId')
      const year = params.get('year')
      return json(
        db.leave.filter(
          (l) =>
            (!employeeId || l.employeeId === employeeId) &&
            (!year || (l.start.slice(0, 4) <= year && year <= l.end.slice(0, 4))),
        ),
      )
    }),
    http.get(url('/leave/balances'), ({ request }) => {
      const year = Number(new URL(request.url).searchParams.get('year') ?? new Date().getFullYear())
      if (!Number.isInteger(year)) return invalid('year must be a whole number')
      return json(db.employees.map((e) => leaveBalance(db, e, year)))
    }),
    http.post(url('/leave'), async ({ request }) => {
      const body = (await request.json()) as Omit<LeaveRecord, 'id'>
      const problem = checkLeave(db, body)
      if (problem) return problem
      const leave: LeaveRecord = { type: 'annual', note: '', ...body, id: newId() }
      db.leave.push(leave)
      return json({ leave, warnings: leaveWarnings(db, leave) }, 201)
    }),
    http.put(url('/leave/:id'), async ({ params, request }) => {
      const index = db.leave.findIndex((l) => l.id === params.id)
      if (index < 0) return notFound('leave')
      const body = (await request.json()) as LeaveRecord
      const problem = checkLeave(db, body)
      if (problem) return problem
      const leave: LeaveRecord = { type: 'annual', note: '', ...body, id: String(params.id) }
      db.leave[index] = leave
      return json({ leave, warnings: leaveWarnings(db, leave) })
    }),
    http.delete(url('/leave/:id'), ({ params }) => {
      const before = db.leave.length
      db.leave = db.leave.filter((l) => l.id !== params.id)
      return db.leave.length < before ? new HttpResponse(null, { status: 204 }) : notFound('leave')
    }),

    // ------------------------------------------------------- read-only for now
    http.get(url('/history'), () => json(db.history)),
    // FR-31: the demo can't read a real sheet; any .xlsx gives a made-up week
    http.post(url('/setup/import/excel'), async ({ request }) => {
      const size = (await request.arrayBuffer()).byteLength
      if (size === 0) return invalid('send the .xlsx file as the body')
      if (size > 1_000_000) return invalid('the file is larger than 1 MB')
      return json(fakeImportPreview(db))
    }),
    http.post(url('/setup/import/commit'), async ({ request }) =>
      json(fakeImportCommit(db, (await request.json()) as ImportCommit), 201),
    ),

    // -------------------------------------------------------------- publications
    http.get(url('/publications'), ({ request }) => {
      const week = new URL(request.url).searchParams.get('weekStart')
      return json(week ? db.publications.filter((p) => p.weekStart === week) : db.publications)
    }),
    http.post(url('/plans/:month/v/:version/weeks/:monday/publish'), ({ params }) => {
      const month = params.month as string
      const monday = params.monday as string
      const plan = db.plans[month]?.find((p) => p.version === Number(params.version))
      if (!plan) return notFound(`version ${params.version} of ${month}`)
      if (!mondaysOf(month).includes(monday))
        return invalid(`${monday} is not a Monday of planning month ${month}`)
      if (!plan.assignments.some((a) => a.date >= monday && a.date <= weekDates(monday)[5]))
        return invalid(`the week of ${shortDate(monday)} has no shifts to publish`)
      const pub = fakePublication(db, plan, monday)
      db.publications.push(pub)
      return json(pub, 201)
    }),
    http.get(url('/publications/:monday/v/:version/export.csv'), ({ params }) => {
      const pub = db.publications.find(
        (p) => p.weekStart === params.monday && p.version === Number(params.version),
      )
      if (!pub) return notFound('publication')
      return new HttpResponse(publicationCsv(pub), {
        headers: { 'Content-Type': 'text/csv; charset=utf-8' },
      })
    }),

    // --------------------------------------------------------------------- plans
    http.get(url('/plans/:month'), ({ params }) => {
      const versions = db.plans[params.month as string] ?? []
      return json({
        month: params.month,
        head: versions.at(-1)?.version ?? null,
        versions: versions.map(({ version, basedOn, createdAt, source }) => ({
          version,
          basedOn: basedOn ?? null,
          createdAt,
          source,
        })),
      })
    }),
    http.get(url('/plans/:month/v/:version'), ({ params }) => {
      const plan = findPlan(db, params.month as string, params.version as string)
      return plan ? json(plan) : notFound('plan version')
    }),
    http.post(url('/plans/:month/generate'), async ({ params, request }) => {
      const body = (await request.json().catch(() => ({}))) as GenerateRequest
      const month = params.month as string
      const weeks = body.weeks?.length ? [...new Set(body.weeks)].sort() : null
      const wrong = weeks?.find((w) => !mondaysOf(month).includes(w))
      if (wrong) return invalid(`${wrong} is not a Monday of planning month ${month}`)
      return queue(db, 'generate', month, body.baseVersion ?? null, null, {
        weeks,
        followLastWeek: body.followLastWeek ?? false,
      })
    }),
    http.post(url('/plans/:month/replan'), async ({ params, request }) => {
      const body = (await request.json()) as ReplanRequest
      const month = params.month as string
      if (!planningDates(month).includes(body.fromDate))
        return invalid(`${body.fromDate} is not in planning month ${month}`)
      return queue(db, 'replan', month, body.baseVersion, body.fromDate)
    }),
    http.get(url('/jobs/:id'), ({ params }) => {
      const job = db.jobs[params.id as string]
      return job ? json(advance(db, job)) : notFound('job')
    }),
    http.put(url('/plans/:month/v/:version'), async ({ params, request }) => {
      const month = params.month as string
      const { assignments } = (await request.json()) as PlanEdit
      // version 0: the first version of a month with no plan (copying last week by hand)
      const head = db.plans[month]?.at(-1)
      if (!head && params.version !== '0') return notFound(`no plan for ${month} yet`)
      if ((head?.version ?? 0) !== Number(params.version))
        return json(
          { message: `edit is based on v${params.version} but the latest is v${head?.version}` },
          409,
        )
      const outside = outsideMonth(month, assignments)
      if (outside) return invalid(`dates outside the planning month: ${outside}`)
      const plan = planVersion(db, month, sortAssignments(assignments), 'edit', head?.version)
      ;(db.plans[month] ??= []).push(plan)
      return json(plan, 201)
    }),
    http.post(url('/plans/:month/check'), async ({ params, request }) => {
      const month = params.month as string
      const { assignments } = (await request.json()) as PlanEdit
      const outside = outsideMonth(month, assignments)
      if (outside) return invalid(`dates outside the planning month: ${outside}`)
      return json(fakeCheck(db, month, assignments))
    }),
    http.post(url('/plans/:month/cover'), async ({ params, request }) => {
      const month = params.month as string
      const body = (await request.json()) as CoverCheck
      if (!planningDates(month).includes(body.date))
        return invalid(`${body.date} is not in planning month ${month}`)
      const outside = outsideMonth(month, body.assignments)
      if (outside) return invalid(`dates outside the planning month: ${outside}`)
      let start: string, end: string
      if (body.shift) [start, end] = body.shift.split('-')
      else {
        const own = body.assignments.find(
          (a) => a.employeeId === body.employeeId && a.date === body.date,
        )
        if (!own) return invalid(`${body.employeeId} does not work on ${body.date}`)
        ;({ start, end } = own)
      }
      return json(
        fakeCover(db, month, body.assignments, {
          date: body.date,
          start,
          end,
          assigneeId: body.employeeId,
          markUnavailable: body.markUnavailable,
          showAll: body.showAll,
        }),
      )
    }),
    http.post(url('/plans/:month/drops'), async ({ params, request }) => {
      const month = params.month as string
      const body = (await request.json()) as DropCheck
      const days = planningDates(month)
      const outside = [body.date, ...body.dates].find((d) => !days.includes(d))
      if (outside) return invalid(`${outside} is not in planning month ${month}`)
      const elsewhere = outsideMonth(month, body.assignments)
      if (elsewhere) return invalid(`dates outside the planning month: ${elsewhere}`)
      if (!body.assignments.some((a) => a.employeeId === body.employeeId && a.date === body.date))
        return invalid(`${body.employeeId} does not work on ${body.date}`)
      return json(
        fakeDrops(db, month, body.assignments, body.date, body.employeeId, body.dates),
      )
    }),
    http.get(url('/plans/:month/v/:version/diff'), ({ params, request }) => {
      const month = params.month as string
      const from = new URL(request.url).searchParams.get('from') ?? ''
      const a = findPlan(db, month, from)
      const b = findPlan(db, month, params.version as string)
      if (!a || !b) return notFound('plan version')
      const diff: PlanDiff = {
        month,
        fromVersion: a.version,
        toVersion: b.version,
        changes: changesBetween(db, a.assignments, b.assignments),
      }
      return json(diff)
    }),

    // --------------------------------------------------------- not mocked yet
    http.all(url('/*'), ({ request }) =>
      json({ message: `${request.method} ${new URL(request.url).pathname} is not in the mock API yet` }, 501),
    ),
  ]
}
