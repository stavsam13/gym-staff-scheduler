/**
 * A stand-in for the solver in the mock API. The real planner (CP-SAT) runs in the
 * backend; this greedy fill only has to look like a plan: it respects leave, away days,
 * closed days, each trainer's days per week and shift length, and puts people where the
 * staffing curve is emptiest. It knows nothing about rest, fairness or limitations.
 */
import type {
  Assignment,
  EmployeeSummary,
  PlanVersion,
  Publication,
  Shortfall,
} from '../api/types.gen'
import { eachDay, weekdayOf } from '../lib/leave'
import {
  cellOf,
  coverage,
  hoursOf,
  mondaysOf,
  planningDates,
  slotsFor,
  weekDates,
} from '../lib/roster'
import { minutesOf, shiftHours } from '../lib/staffing'
import type { MockDb } from './db'

const free = (db: MockDb, employeeId: string, date: string) =>
  cellOf(employeeId, date, [], db.leave, db.rules).kind === 'off'

export function fakeAssignments(db: MockDb, month: string): Assignment[] {
  const out: Assignment[] = []
  const staff = db.employees.filter((e) => e.active !== false)
  mondaysOf(month).forEach((monday, week) => {
    const days = weekDates(monday)
    const slots = Object.fromEntries(
      days.map((d) => [d, slotsFor(d, db.staffingCurve, db.overrides)]),
    )
    const need = (d: string) => slots[d].reduce((sum, s) => sum + s.minStaff, 0) || 0
    const given: Record<string, number> = Object.fromEntries(days.map((d) => [d, 0]))
    // a different trainer goes first each week, so nobody always gets the leftovers
    const order = staff.map((_, i) => staff[(i + week * 4) % staff.length])
    for (const e of order) {
      const shifts = (d: string) =>
        db.shiftTypes.filter(
          (st) => st.weekdays.includes(weekdayOf(d)) && shiftHours(st) === e.contractHours,
        )
      const open = days.filter((d) => need(d) > 0 && free(db, e.id, d) && shifts(d).length)
      const picked = open
        .sort((a, b) => given[a] / need(a) - given[b] / need(b))
        .slice(0, e.daysPerWeek ?? 5)
      for (const d of picked) {
        const today = out.filter((a) => a.date === d)
        // the shift that fills the most still-missing hours
        const gap = (st: { start: string; end: string }) =>
          coverage(d, [...today, { ...st, date: d, employeeId: e.id }], slots[d]).reduce(
            (sum, h) => sum + Math.min(h.onDuty.length, h.required),
            0,
          )
        const best = shifts(d).sort((a, b) => gap(b) - gap(a))[0]
        out.push({ date: d, employeeId: e.id, start: best.start, end: best.end })
        given[d] += e.contractHours
      }
    }
  })
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start))
}

/** A whole generated version, with the shortfalls and per-person summary of FR-20. */
export function fakePlan(
  db: MockDb,
  month: string,
  createdAt = new Date().toISOString(),
): PlanVersion {
  const dates = planningDates(month)
  const assignments = fakeAssignments(db, month)
  const shortfalls: Shortfall[] = dates.flatMap((date) =>
    coverage(date, assignments, slotsFor(date, db.staffingCurve, db.overrides))
      .filter((h) => h.onDuty.length < h.required)
      .map((h) => ({
        date,
        hour: h.hour,
        required: h.required,
        assigned: h.onDuty.length,
        priority: h.priority,
      })),
  )
  const summary: EmployeeSummary[] = db.employees.map((e) => {
    const mine = assignments.filter((a) => a.employeeId === e.id)
    return {
      employeeId: e.id,
      name: e.name,
      days: mine.length,
      hours: mine.reduce((sum, a) => sum + hoursOf(a), 0),
      extraDays: 0,
      leaveDays: dates.filter((d) => cellOf(e.id, d, [], db.leave, []).kind === 'leave').length,
      mornings: mine.filter((a) => minutesOf(a.start) < 12 * 60).length,
      nights: mine.filter((a) => minutesOf(a.end) >= 22 * 60).length,
      saturdays: mine.filter((a) => weekdayOf(a.date) === 5).length,
    }
  })
  const short = new Set(shortfalls.map((s) => s.date)).size
  return {
    month,
    version: 1,
    basedOn: null,
    source: 'generate',
    createdAt,
    dates,
    assignments,
    result: {
      status: 'feasible',
      solveSeconds: 0,
      shortfalls,
      summary,
      violations: [],
      extraDays: [],
      explanations: [
        'Made by the mock API’s simple fill, not the real planner.',
        short
          ? `${short} days are below the minimum for at least one hour.`
          : 'Every hour has its minimum.',
      ],
    },
  }
}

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
