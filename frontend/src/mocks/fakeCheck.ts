/**
 * A small part of the backend's rule checker, so the mock API can warn while editing.
 * It covers the rules a manual edit breaks most often: working on leave or a closed day,
 * the wrong shift length, two shifts in a day, 11h rest, days in a row and days per week.
 * Of the limitations it checks the per-day ones change requests use (FR-22b): day off,
 * mornings or nights, a set shift. The others and pair rules only the real backend checks.
 */
import type {
  Assignment,
  EmployeeSummary,
  Shortfall,
  ValidationResult,
  Violation,
} from '../api/types.gen'
import { shortDate, WEEKDAYS } from '../lib/format'
import { weekdayOf } from '../lib/leave'
import {
  addDays,
  cellOf,
  coverage,
  hoursOf,
  isAway,
  mondayOf,
  mondaysOf,
  planningDates,
  slotsFor,
  weekDates,
} from '../lib/roster'
import { plannedWeeks } from '../lib/lastWeek'
import { minutesOf } from '../lib/staffing'
import { breaksRule, requestDays } from '../lib/requests'
import { describeRule, isHard } from '../lib/rules'
import type { MockDb } from './db'

const CHECKED = new Set([
  'UNAVAILABLE_DATE',
  'NEVER_WEEKDAY',
  'AVOID_FAMILY',
  'FAMILY_ONLY',
  'PINNED_ASSIGNMENT',
])

const day = (iso: string) => `${WEEKDAYS[weekdayOf(iso)]} ${shortDate(iso)}`

export function fakeCheck(db: MockDb, month: string, assignments: Assignment[]): ValidationResult {
  const out: Violation[] = []
  const add = (
    code: string,
    severity: Violation['severity'],
    message: string,
    employeeId: string,
    date: string,
    ruleId?: string,
  ) => out.push({ code, severity, message, employeeId, date, ...(ruleId ? { ruleId } : {}) })
  const dates = planningDates(month)
  const staff = db.employees.filter((e) => e.active !== false)
  const settings = db.settings
  const basis = settings.leaveCountingBasis ?? 5

  const seen = new Set<string>()
  for (const a of assignments) {
    const e = db.employees.find((x) => x.id === a.employeeId)
    if (!e) continue
    const slots = slotsFor(a.date, db.staffingCurve, db.overrides)
    if (!slots.length)
      add('CLOSED_DAY', 'hard', `${e.name} works on ${day(a.date)}, a closed day`, e.id, a.date)
    if (hoursOf(a) !== e.contractHours)
      add(
        'LENGTH_MISMATCH',
        'hard',
        `${e.name}'s ${a.start}-${a.end} on ${day(a.date)} is ${hoursOf(a)}h, contract is ${e.contractHours}h`,
        e.id,
        a.date,
      )
    if (cellOf(e.id, a.date, [], db.leave, []).kind === 'leave')
      add('ON_LEAVE', 'hard', `${e.name} is on leave on ${day(a.date)}`, e.id, a.date)
    if (seen.has(`${e.id} ${a.date}`))
      add('TWO_SHIFTS', 'hard', `${e.name} has two shifts on ${day(a.date)}`, e.id, a.date)
    seen.add(`${e.id} ${a.date}`)
  }

  const names = new Map(staff.map((e) => [e.id, e.name]))
  for (const rule of db.rules) {
    const name = names.get(rule.employeeId)
    if (!name || !CHECKED.has(rule.type)) continue
    for (const d of requestDays(rule, dates)) {
      const a = assignments.find((x) => x.employeeId === rule.employeeId && x.date === d) ?? null
      if (!breaksRule(rule, d, a)) continue
      const what = a ? `${a.start}-${a.end}: ` : ''
      add(
        rule.type,
        isHard(rule) ? 'hard' : 'soft',
        `${name} on ${day(d)} ${what}${describeRule(rule).toLowerCase()}`,
        rule.employeeId,
        d,
        rule.id,
      )
    }
  }

  for (const e of staff) {
    const mine = new Map(assignments.filter((a) => a.employeeId === e.id).map((a) => [a.date, a]))
    const worked = (d: string) => mine.has(d) || isAway(db.rules, e.id, d)
    let run = 0
    for (const d of dates) {
      const next = mine.get(addDays(d, 1))
      const today = mine.get(d)
      if (today && next) {
        const rest = 24 * 60 + minutesOf(next.start) - minutesOf(today.end)
        if (rest < (settings.minRestHours ?? 11) * 60)
          add(
            'MIN_REST',
            'hard',
            `${e.name} rests only ${rest / 60}h between ${day(d)} (${today.start}-${today.end}) and ${day(next.date)} (${next.start}-${next.end})`,
            e.id,
            next.date,
          )
      }
      // Sunday is closed, so a run carries over it only if Sunday were worked: it never is
      run = worked(d) ? (weekdayOf(d) === 0 ? 1 : run + 1) : 0
      if (run === (settings.maxConsecutiveDays ?? 6) + 1)
        add(
          'MAX_CONSECUTIVE',
          'hard',
          `${e.name} works more than ${settings.maxConsecutiveDays} days in a row (up to ${day(d)})`,
          e.id,
          d,
        )
    }
    for (const monday of mondaysOf(month)) {
      const week = weekDates(monday)
      const days = week.filter(worked).length
      const reduced = week.filter(
        (d) =>
          weekdayOf(d) < basis &&
          !isAway(db.rules, e.id, d) &&
          (cellOf(e.id, d, [], db.leave, []).kind === 'leave' ||
            !slotsFor(d, db.staffingCurve, db.overrides).length),
      ).length
      const required = Math.max(0, (e.daysPerWeek ?? 5) - reduced)
      const when = `in the week of ${shortDate(monday)}`
      if (days > required + 1)
        add(
          'TOO_MANY_DAYS',
          'hard',
          `${e.name} works ${days} days ${when} (contract after leave: ${required})`,
          e.id,
          monday,
        )
      else if (days === required + 1)
        add(
          'EXTRA_DAY',
          'policy',
          `${e.name} works ${days} days ${when} (contract after leave: ${required})`,
          e.id,
          monday,
        )
      else if (days < required)
        add(
          'UNDER_DAYS',
          'policy',
          `${e.name} works ${days} days ${when}, contract needs ${required}`,
          e.id,
          monday,
        )
    }
  }

  // like the backend: weeks with no shift are "not planned yet" and raise nothing
  const planned = plannedWeeks(assignments)
  const inPlan = (v: { date?: string | null }) => !v.date || planned.has(mondayOf(v.date))
  const shortfalls: Shortfall[] = dates
    .filter((date) => planned.has(mondayOf(date)))
    .flatMap((date) =>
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
  const kept = out.filter(inPlan)
  return {
    hard: kept.filter((v) => v.severity === 'hard'),
    warnings: kept.filter((v) => v.severity !== 'hard'),
    shortfalls,
    extraDays: [],
    summary: summaryOf(db, dates, assignments),
  }
}

export function summaryOf(
  db: MockDb,
  dates: string[],
  assignments: Assignment[],
): EmployeeSummary[] {
  return db.employees.map((e) => {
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
}
