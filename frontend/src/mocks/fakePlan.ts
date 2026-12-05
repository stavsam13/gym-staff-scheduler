/**
 * A stand-in for the solver in the mock API. The real planner (CP-SAT) runs in the
 * backend; this greedy fill only has to look like a plan: it respects leave, away days,
 * closed days, each trainer's days per week and shift length, and puts people where the
 * staffing curve is emptiest. Like the real one it keeps locked shifts and published
 * weeks, a re-plan keeps what still works, and it can plan just some weeks, starting
 * from last week's shifts (FR-22a). It knows nothing about fairness or limitations.
 */
import type { Assignment, PlanVersion, Publication } from '../api/types.gen'
import { eachDay, weekdayOf } from '../lib/leave'
import {
  addDays,
  cellOf,
  coverage,
  mondayOf,
  mondaysOf,
  planningDates,
  slotsFor,
  weekDates,
} from '../lib/roster'
import { minutesOf, shiftHours } from '../lib/staffing'
import { addMonths } from '../lib/leave'
import { shortDate } from '../lib/format'
import type { MockDb } from './db'
import { fakeCheck } from './fakeCheck'

const free = (db: MockDb, employeeId: string, date: string) =>
  cellOf(employeeId, date, [], db.leave, db.rules).kind === 'off'

export interface FillOptions {
  /** Fill only these weeks (Mondays); default every week of the month. */
  weeks?: string[]
  /** Shifts to repeat: last week's, keyed "employeeId weekday". */
  template?: Map<string, Assignment>
}

/** Fill every week of ``month`` around the ``fixed`` assignments. */
export function fakeAssignments(
  db: MockDb,
  month: string,
  fixed: Assignment[] = [],
  shuffle = 0,
  { weeks, template }: FillOptions = {},
): Assignment[] {
  const out: Assignment[] = [...fixed]
  const staff = db.employees.filter((e) => e.active !== false)
  const taken = (id: string, d: string) => out.some((a) => a.employeeId === id && a.date === d)
  const wanted = (id: string, d: string) => template?.get(`${id} ${weekdayOf(d)}`)
  mondaysOf(month).forEach((monday, week) => {
    if (weeks && !weeks.includes(monday)) return
    const days = weekDates(monday)
    const slots = Object.fromEntries(
      days.map((d) => [d, slotsFor(d, db.staffingCurve, db.overrides)]),
    )
    const need = (d: string) => slots[d].reduce((sum, s) => sum + s.minStaff, 0) || 0
    const given: Record<string, number> = Object.fromEntries(
      days.map((d) => [d, out.filter((a) => a.date === d).length * 8]),
    )
    // a different trainer goes first each week, so nobody always gets the leftovers
    const order = staff.map((_, i) => staff[(i + week * 4 + shuffle) % staff.length])
    for (const e of order) {
      const shifts = (d: string) =>
        db.shiftTypes.filter(
          (st) => st.weekdays.includes(weekdayOf(d)) && shiftHours(st) === e.contractHours,
        )
      const already = days.filter((d) => taken(e.id, d)).length
      // like the contract: leave on Mon–Fri (or Mon–Sat) lowers the days owed that week
      const basis = db.settings.leaveCountingBasis ?? 5
      const onLeave = days.filter(
        (d) => weekdayOf(d) < basis && cellOf(e.id, d, [], db.leave, []).kind === 'leave',
      ).length
      const owed = Math.max(0, (e.daysPerWeek ?? 5) - onLeave)
      const open = days.filter(
        (d) => need(d) > 0 && free(db, e.id, d) && !taken(e.id, d) && shifts(d).length,
      )
      const picked = open
        .sort(
          (a, b) =>
            Number(!wanted(e.id, a)) - Number(!wanted(e.id, b)) ||
            given[a] / need(a) - given[b] / need(b),
        )
        .slice(0, Math.max(0, owed - already))
      for (const d of picked) {
        const today = out.filter((a) => a.date === d)
        // the shift that fills the most still-missing hours
        const filled = (st: { start: string; end: string }) =>
          coverage(d, [...today, { ...st, date: d, employeeId: e.id }], slots[d]).reduce(
            (sum, h) => sum + Math.min(h.onDuty.length, h.required),
            0,
          )
        // keep the 11h rest with the shifts already placed the day before and after
        const minRest = (db.settings.minRestHours ?? 11) * 60
        const mine = (day: string) => out.find((a) => a.employeeId === e.id && a.date === day)
        const before = mine(addDays(d, -1))
        const after = mine(addDays(d, 1))
        const rested = shifts(d).filter(
          (st) =>
            (!before || 24 * 60 + minutesOf(st.start) - minutesOf(before.end) >= minRest) &&
            (!after || 24 * 60 + minutesOf(after.start) - minutesOf(st.end) >= minRest),
        )
        const same = rested.find((st) => st.start === wanted(e.id, d)?.start)
        const best =
          same ?? (rested.length ? rested : shifts(d)).sort((a, b) => filled(b) - filled(a))[0]
        out.push({ date: d, employeeId: e.id, start: best.start, end: best.end })
        given[d] += e.contractHours
      }
    }
  })
  return out.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.start.localeCompare(b.start) ||
      a.employeeId.localeCompare(b.employeeId),
  )
}

export interface SolveOptions {
  base?: PlanVersion
  /** Re-plan: keep everything before this day. */
  fromDate?: string
  /** Plan only these weeks (Mondays) and keep the rest of ``base``. */
  weeks?: string[] | null
  followLastWeek?: boolean
}

/** What was worked in the week before ``monday``: from ``own``, another month's plan, or
 * an imported sheet week, like the backend. */
export function weekBefore(
  db: MockDb,
  month: string,
  own: Assignment[] | undefined,
  monday: string,
) {
  const days = new Set(weekDates(addDays(monday, -7)))
  const other = addDays(monday, -7).slice(0, 7) === month ? null : addMonths(month, -1)
  const source = other ? db.plans[other]?.at(-1)?.assignments : own
  if (source) return source.filter((a) => days.has(a.date))
  return db.history.flatMap((w) => w.assignments).filter((a) => days.has(a.date))
}

/** What a generate or re-plan job stores: the month's next version (FR-16, FR-22). */
export function fakeSolve(db: MockDb, month: string, options: SolveOptions = {}): PlanVersion {
  const { base, fromDate, weeks, followLastWeek } = options
  const versions = db.plans[month] ?? []
  const published = new Set(
    db.publications.filter((p) => p.month === month).map((p) => p.weekStart),
  )
  const active = new Set(db.employees.filter((e) => e.active !== false).map((e) => e.id))
  const outside = (a: Assignment) => Boolean(weeks && !weeks.includes(mondayOf(a.date)))
  const fixed = (base?.assignments ?? []).filter(
    (a) =>
      outside(a) ||
      (active.has(a.employeeId) &&
        (a.locked || published.has(mondayOf(a.date)) || (fromDate && a.date < fromDate))),
  )
  // a re-plan prefers the previous plan: keep its shifts that still fit
  const kept = fromDate
    ? (base?.assignments ?? []).filter(
        (a) => !fixed.includes(a) && active.has(a.employeeId) && free(db, a.employeeId, a.date),
      )
    : []
  const first = weeks?.[0] ?? mondaysOf(month)[0]
  const reference = followLastWeek ? weekBefore(db, month, base?.assignments, first) : []
  const template = new Map(reference.map((a) => [`${a.employeeId} ${weekdayOf(a.date)}`, a]))
  const assignments = fakeAssignments(db, month, [...fixed, ...kept], versions.length * 3, {
    weeks: weeks ?? undefined,
    template: followLastWeek ? template : undefined,
  })
  const plan = planVersion(db, month, assignments, fromDate ? 'replan' : 'generate', base?.version)
  if (!weeks) return { ...plan, followLastWeek: Boolean(followLastWeek) }
  const span = weeks.length === 1 ? `the week of ${shortDate(first)}` : `${weeks.length} weeks`
  const notes = [`Planned ${span} only; the other weeks are as they were.`]
  if (followLastWeek) {
    const label = (a?: Assignment) => (a ? `${a.start}-${a.end}` : '')
    const at = new Map(assignments.map((a) => [`${a.employeeId} ${a.date}`, a]))
    let differ = 0
    for (const w of weeks)
      for (const d of weekDates(w))
        for (const id of active)
          if (label(at.get(`${id} ${d}`)) !== label(template.get(`${id} ${weekdayOf(d)}`))) differ++
    notes.push(
      `Started from the week of ${shortDate(addDays(first, -7))}: ` +
        (differ
          ? `${differ} ${differ === 1 ? 'day differs' : 'days differ'} from it.`
          : 'every shift repeats it.'),
    )
  }
  return {
    ...plan,
    weeks,
    followLastWeek: Boolean(followLastWeek),
    result: { ...plan.result, explanations: [...notes, ...(plan.result?.explanations ?? [])] },
  }
}

export function planVersion(
  db: MockDb,
  month: string,
  assignments: Assignment[],
  source: PlanVersion['source'],
  basedOn: number | null = null,
  createdAt = new Date().toISOString(),
): PlanVersion {
  const check = fakeCheck(db, month, assignments)
  const short = new Set(check.shortfalls.map((s) => s.date)).size
  const explanations =
    source === 'edit'
      ? []
      : [
          'Made by the mock API’s simple fill, not the real planner.',
          short
            ? `${short} ${short === 1 ? 'day is' : 'days are'} below the minimum for at least one hour.`
            : 'Every hour has its minimum.',
        ]
  return {
    month,
    version: (db.plans[month]?.at(-1)?.version ?? 0) + 1,
    basedOn,
    source,
    createdAt,
    dates: planningDates(month),
    assignments,
    result: {
      status: source === 'edit' ? null : 'feasible',
      solveSeconds: source === 'edit' ? null : 0,
      shortfalls: check.shortfalls,
      summary: check.summary,
      violations: [...check.hard, ...check.warnings],
      extraDays: [],
      explanations,
    },
  }
}

/** A first generated version, as the demo data and tests use it. */
export const fakePlan = (db: MockDb, month: string, createdAt?: string): PlanVersion =>
  planVersion(db, month, fakeAssignments(db, month), 'generate', null, createdAt)

/** Freeze one week of a version, like POST …/weeks/{monday}/publish. */
export function fakePublication(
  db: MockDb,
  plan: PlanVersion,
  monday: string,
  version = 1,
): Publication {
  const dates = weekDates(monday)
  const leave: Record<string, string[]> = {}
  for (const lv of db.leave) {
    const days = eachDay(lv.start, lv.end).filter((d) => dates.includes(d))
    if (days.length) leave[lv.employeeId] = [...(leave[lv.employeeId] ?? []), ...days]
  }
  return {
    weekStart: monday,
    version,
    month: plan.month,
    planVersion: plan.version,
    publishedAt: new Date().toISOString(),
    dates,
    assignments: plan.assignments.filter((a) => dates.includes(a.date)),
    names: Object.fromEntries(db.employees.map((e) => [e.id, e.name])),
    leave,
    changesSincePrevious: [],
  }
}
