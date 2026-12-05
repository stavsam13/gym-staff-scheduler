/**
 * Week-by-week planning (FR-22a): which weeks have a plan, copying last week onto the
 * next one, and what a week does differently from the one before.
 */
import type {
  Assignment,
  Employee,
  LeaveRecord,
  OverrideRecord,
  Rule,
  Slot,
} from '../api/types.gen'
import { shortDate, WEEKDAYS } from './format'
import { weekdayOf } from './leave'
import { addDays, cellOf, hoursOf, mondayOf, slotsFor, weekDates } from './roster'

/** Mondays of the weeks with at least one shift; the others are "not planned yet". */
export const plannedWeeks = (assignments: Pick<Assignment, 'date'>[]) =>
  new Set(assignments.map((a) => mondayOf(a.date)))

/** Shifts on the Mon–Sat of ``monday``'s week. */
export const inWeek = (assignments: Assignment[], monday: string) => {
  const days = new Set(weekDates(monday))
  return assignments.filter((a) => days.has(a.date))
}

export interface Skipped {
  employeeId: string
  name: string
  date: string
  /** Why last week's shift was left out, e.g. "on leave". */
  reason: string
}

export interface CopyContext {
  employees: Employee[]
  leave: LeaveRecord[]
  rules: Rule[]
  curve: Record<string, Slot[]>
  overrides: OverrideRecord[]
}

/**
 * Last week's shifts moved one week on, without the days that no longer fit: leave,
 * away days, closed days, trainers who left, and shifts that no longer match the contract.
 */
export function copyWeek(
  reference: Assignment[],
  monday: string,
  ctx: CopyContext,
): { assignments: Assignment[]; skipped: Skipped[] } {
  const assignments: Assignment[] = []
  const skipped: Skipped[] = []
  for (const a of reference) {
    const date = addDays(a.date, 7)
    if (mondayOf(date) !== monday) continue
    const e = ctx.employees.find((x) => x.id === a.employeeId)
    const skip = (reason: string) =>
      skipped.push({ employeeId: a.employeeId, name: e?.name ?? 'Former trainer', date, reason })
    const cell = cellOf(a.employeeId, date, [], ctx.leave, ctx.rules)
    if (!e || e.active === false) skip('no longer works here')
    else if (!slotsFor(date, ctx.curve, ctx.overrides).length) skip('the gym is closed')
    else if (cell.kind === 'leave') skip('on leave')
    else if (cell.kind === 'away') skip('away')
    else if (hoursOf(a) !== e.contractHours) skip(`contract is now ${e.contractHours}h`)
    else assignments.push({ employeeId: a.employeeId, date, start: a.start, end: a.end })
  }
  return { assignments, skipped }
}

export interface WeekDifference {
  employeeId: string
  date: string
  /** "HH:MM-HH:MM" last week, or null for a day off. */
  before: string | null
  after: string | null
}

/** Days of ``monday``'s week whose shift differs from the same weekday the week before. */
export function differencesFromLastWeek(
  assignments: Assignment[],
  reference: Assignment[],
  monday: string,
): WeekDifference[] {
  const label = (a?: Assignment) => (a ? `${a.start}-${a.end}` : null)
  const now = new Map<string, Assignment>(
    inWeek(assignments, monday).map((a) => [`${a.employeeId} ${a.date}`, a]),
  )
  const then = new Map<string, Assignment>(
    reference.map((a) => [`${a.employeeId} ${addDays(a.date, 7)}`, a]),
  )
  return [...new Set([...now.keys(), ...then.keys()])]
    .filter((k) => mondayOf(k.split(' ')[1]) === monday)
    .filter((k) => label(now.get(k)) !== label(then.get(k)))
    .map((k) => {
      const [employeeId, date] = k.split(' ')
      return { employeeId, date, before: label(then.get(k)), after: label(now.get(k)) }
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.employeeId.localeCompare(b.employeeId))
}

/** "employeeId date" keys of the days that differ, for the grid's outline. */
export const differenceKeys = (list: WeekDifference[]) =>
  new Set(list.map((d) => `${d.employeeId} ${d.date}`))

/** "Tue 15/12" */
export const dayName = (iso: string) => `${WEEKDAYS[weekdayOf(iso)]} ${shortDate(iso)}`
