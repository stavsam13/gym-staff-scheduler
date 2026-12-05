/**
 * Trainers' change requests (FR-22b): "Kostas can't do Tuesday morning", "Maria needs
 * Friday off". Each one is stored as a limitation with ``request: true``, for one date or
 * for a weekday every week, so the planner, the checker and "who can cover?" respect it.
 */
import type { Assignment, Rule } from '../api/types.gen'
import type { New } from '../api/endpoints'
import { shortDate, WEEKDAYS, WEEKDAYS_LONG } from './format'
import { weekdayOf } from './leave'
import { weekDates } from './roster'
import { minutesOf } from './staffing'

export type RequestKind = 'dayOff' | 'noMornings' | 'noNights' | 'shift'

export const REQUEST_KINDS: { kind: RequestKind; label: string }[] = [
  { kind: 'dayOff', label: 'Needs the day off' },
  { kind: 'noMornings', label: 'No morning shift' },
  { kind: 'noNights', label: 'No night shift' },
  { kind: 'shift', label: 'Works a set shift' },
]

/** "If possible" weighs about as much as keeping ten shifts as they were (PRD FR-22b). */
export const REQUEST_WEIGHT = 100

export interface RequestForm {
  employeeId: string
  date: string
  kind: RequestKind
  must: boolean
  everyWeek: boolean
  /** "HH:MM-HH:MM" for ``shift``. */
  shift?: string
}

/** The limitation a request is stored as. */
export function requestRule(f: RequestForm): New<Rule> {
  const weekday = weekdayOf(f.date)
  const base = { employeeId: f.employeeId, request: true, hard: f.must, weight: REQUEST_WEIGHT }
  const when = f.everyWeek ? {} : { from: f.date, to: f.date }
  const on = f.everyWeek ? { onWeekdays: [weekday] } : {}
  switch (f.kind) {
    case 'dayOff':
      return f.everyWeek
        ? { ...base, type: 'NEVER_WEEKDAY', params: { weekdays: [weekday] } }
        : { ...base, type: 'UNAVAILABLE_DATE', params: { away: false }, ...when }
    case 'noMornings':
    case 'noNights':
      return {
        ...base,
        type: 'AVOID_FAMILY',
        params: { family: f.kind === 'noMornings' ? 'morning' : 'night', ...on },
        ...when,
      }
    case 'shift': {
      const [start, end] = (f.shift ?? '').split('-')
      return {
        ...base,
        hard: true,
        type: 'PINNED_ASSIGNMENT',
        params: { date: f.date, start, end },
      }
    }
  }
}

const isMorning = (shift: { start: string }) => minutesOf(shift.start) < 12 * 60

/** The days of ``dates`` the request is about. */
export function requestDays(rule: Rule, dates: string[]): string[] {
  const p = rule.params ?? {}
  if (rule.type === 'PINNED_ASSIGNMENT') return dates.filter((d) => d === p.date)
  const weekdays =
    rule.type === 'NEVER_WEEKDAY'
      ? (p.weekdays as number[])
      : (p.onWeekdays as number[] | undefined)
  // an unavailable date with no end is that one day
  const end = rule.to ?? (rule.type === 'UNAVAILABLE_DATE' ? rule.from : null)
  return dates.filter(
    (d) =>
      (!weekdays || weekdays.includes(weekdayOf(d))) &&
      (!rule.from || d >= rule.from) &&
      (!end || d <= end),
  )
}

/** The requests that are about some day of the week starting ``monday``. */
export const requestsForWeek = (rules: Rule[], monday: string) =>
  rules.filter((r) => r.request && requestDays(r, weekDates(monday)).length > 0)

/** True when working ``shift`` on ``date`` goes against the request (``null``: off). */
function brokenOn(rule: Rule, shift: { start: string; end: string } | null): boolean {
  const p = rule.params ?? {}
  switch (rule.type) {
    case 'UNAVAILABLE_DATE':
    case 'NEVER_WEEKDAY':
      return shift !== null
    case 'AVOID_FAMILY':
      return shift !== null && isMorning(shift) === (p.family === 'morning')
    case 'FAMILY_ONLY':
      return shift !== null && isMorning(shift) !== (p.family === 'morning')
    case 'PINNED_ASSIGNMENT':
      return shift?.start !== p.start || shift?.end !== p.end
    default:
      return false
  }
}

/** Would this shift go against a request or a per-day rule? For the mock planner. */
export const breaksRule = (
  rule: Rule,
  date: string,
  shift: { start: string; end: string } | null,
) => requestDays(rule, [date]).length > 0 && brokenOn(rule, shift)

/** The days of ``dates`` on which ``assignments`` don't meet the request. */
export function unmetDays(rule: Rule, assignments: Assignment[], dates: string[]): string[] {
  return requestDays(rule, dates).filter((d) =>
    brokenOn(
      rule,
      assignments.find((a) => a.employeeId === rule.employeeId && a.date === d) ?? null,
    ),
  )
}

const dash = (shift: string) => shift.replace('-', '–')

/** "Needs the day off", "No morning shift", "Works 07–15". */
export function requestWhat(rule: Rule): string {
  const p = rule.params ?? {}
  switch (rule.type) {
    case 'UNAVAILABLE_DATE':
    case 'NEVER_WEEKDAY':
      return 'Needs the day off'
    case 'AVOID_FAMILY':
      return p.family === 'morning' ? 'No morning shift' : 'No night shift'
    case 'FAMILY_ONLY':
      return p.family === 'morning' ? 'Only a morning shift' : 'Only a night shift'
    case 'PINNED_ASSIGNMENT':
      return `Works ${dash(`${String(p.start)}-${String(p.end)}`)}`
    default:
      return rule.type
  }
}

/** "Tue 08/12" or "Every Tuesday". */
export function requestWhen(rule: Rule): string {
  const p = rule.params ?? {}
  if (rule.type === 'PINNED_ASSIGNMENT')
    return `${WEEKDAYS[weekdayOf(String(p.date))]} ${shortDate(String(p.date))}`
  const weekdays = (rule.type === 'NEVER_WEEKDAY' ? p.weekdays : p.onWeekdays) as
    | number[]
    | undefined
  if (weekdays) return weekdays.map((d) => `Every ${WEEKDAYS_LONG[d]}`).join(', ')
  if (!rule.from) return ''
  const day = `${WEEKDAYS[weekdayOf(rule.from)]} ${shortDate(rule.from)}`
  return rule.to && rule.to !== rule.from ? `${day}–${shortDate(rule.to)}` : day
}
