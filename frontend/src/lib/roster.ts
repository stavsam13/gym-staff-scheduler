/**
 * The roster grid's arithmetic, shared by the Month and Week views and the mock API:
 * planning-month dates (D21), cell labels, and hour-by-hour coverage the way the
 * solver's checker counts it, so the coverage row stays right after manual edits (3g).
 */
import type {
  Assignment,
  LeaveRecord,
  OverrideRecord,
  Priority,
  Rule,
  Slot,
} from '../api/types.gen'
import { eachDay, weekdayOf } from './leave'
import { minutesOf } from './staffing'

/** Cell words the manager uses in the sheet; they stay Greek when the UI is English. */
export const CELL = { off: 'ΡΕΠΟ', leave: 'ΑΔΕΙΑ', away: 'AWAY' } as const

const DAY_MS = 86_400_000
const shift = (iso: string, days: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)

/** The Monday of the week ``iso`` is in. */
export const mondayOf = (iso: string) => shift(iso, -weekdayOf(iso))

export const addDays = shift

/** Mon–Sat of the week starting ``monday``: Sunday is always closed. */
export const weekDates = (monday: string) => eachDay(monday, shift(monday, 5))

/** Every Mon–Sat week whose Monday falls in ``month`` ("YYYY-MM"), as Mondays. */
export function mondaysOf(month: string): string[] {
  const first = `${month}-01`
  let monday = weekdayOf(first) === 0 ? first : shift(first, 7 - weekdayOf(first))
  const out: string[] = []
  while (monday.startsWith(month)) {
    out.push(monday)
    monday = shift(monday, 7)
  }
  return out
}

/** All the days of a planning month (D21). */
export const planningDates = (month: string) => mondaysOf(month).flatMap(weekDates)

/** The week to show on a day: its own, or the next one on a Sunday, when the gym is shut. */
export const currentWeek = (today: string) =>
  weekdayOf(today) === 6 ? shift(today, 1) : mondayOf(today)

/** "07:00"–"15:00" -> "07–15"; minutes only when there are some: "07:30–15:30". */
export function shiftLabel(start: string, end: string): string {
  const short = (t: string) => (t.endsWith(':00') ? t.slice(0, 2) : t)
  return `${short(start)}–${short(end)}`
}

export const hoursOf = (a: Pick<Assignment, 'start' | 'end'>) =>
  (minutesOf(a.end) - minutesOf(a.start)) / 60

/** The day's minimum staffing: its date override if any, else its weekday's curve. */
export function slotsFor(
  date: string,
  curve: Record<string, Slot[]>,
  overrides: Pick<OverrideRecord, 'date' | 'closed' | 'slots'>[] = [],
): Slot[] {
  const override = overrides.find((o) => o.date === date)
  if (override?.closed) return []
  if (override?.slots) return override.slots
  return curve[String(weekdayOf(date))] ?? []
}

export interface HourCoverage {
  hour: number
  required: number
  priority: Priority
  /** Who is on duty for the whole hour. */
  onDuty: string[]
}

/** Like the checker: a shift covers an hour only if it spans all of it. */
export function coverage(date: string, assignments: Assignment[], slots: Slot[]): HourCoverage[] {
  const today = assignments.filter((a) => a.date === date)
  return slots.map((slot) => ({
    hour: slot.hour,
    required: slot.minStaff,
    priority: slot.priority ?? 'normal',
    onDuty: today
      .filter(
        (a) => minutesOf(a.start) <= slot.hour * 60 && minutesOf(a.end) >= slot.hour * 60 + 60,
      )
      .map((a) => a.employeeId),
  }))
}

/** Missing person-hours over the day: 0 when every hour has its minimum. */
export const missingHours = (hours: HourCoverage[]) =>
  hours.reduce((sum, h) => sum + Math.max(0, h.required - h.onDuty.length), 0)

/** The most trainers missing at the same time: what the manager has to find. */
export const peakMissing = (hours: HourCoverage[]) =>
  Math.max(0, ...hours.map((h) => h.required - h.onDuty.length))

const hh = (hour: number) => String(hour).padStart(2, '0')

/**
 * The gaps of a day as a manager reads them: "1 trainer short 10–18", or
 * "1 trainer short 07–09, 2 short 18–20". Empty when every hour has its minimum.
 */
export function gapText(hours: HourCoverage[]): string {
  const gaps: { from: number; to: number; missing: number }[] = []
  for (const h of hours) {
    const missing = h.required - h.onDuty.length
    const last = gaps.at(-1)
    if (missing <= 0) continue
    if (last && last.to === h.hour && last.missing === missing) last.to = h.hour + 1
    else gaps.push({ from: h.hour, to: h.hour + 1, missing })
  }
  return gaps
    .map(
      (g, i) =>
        `${g.missing}${i ? '' : g.missing === 1 ? ' trainer' : ' trainers'} short ` +
        `${hh(g.from)}–${hh(g.to)}`,
    )
    .join(', ')
}

export type Cell =
  | { kind: 'shift'; assignment: Assignment }
  | { kind: 'leave'; leave: LeaveRecord }
  | { kind: 'away' }
  | { kind: 'off' }

const covers = (from: string, to: string | null | undefined, date: string) =>
  from <= date && date <= (to ?? from)

/** An "away" day: UNAVAILABLE_DATE marked as away (lent to another branch, D6). */
export const isAway = (rules: Rule[], employeeId: string, date: string) =>
  rules.some(
    (r) =>
      r.employeeId === employeeId &&
      r.type === 'UNAVAILABLE_DATE' &&
      Boolean(r.params?.away) &&
      !!r.from &&
      covers(r.from, r.to, date),
  )

/** What one person does on one day. A shift wins: working on leave shows as a warning. */
export function cellOf(
  employeeId: string,
  date: string,
  assignments: Assignment[],
  leave: LeaveRecord[],
  rules: Rule[],
): Cell {
  const assignment = assignments.find((a) => a.employeeId === employeeId && a.date === date)
  if (assignment) return { kind: 'shift', assignment }
  const lv = leave.find((l) => l.employeeId === employeeId && covers(l.start, l.end, date))
  if (lv) return { kind: 'leave', leave: lv }
  if (isAway(rules, employeeId, date)) return { kind: 'away' }
  return { kind: 'off' }
}

/** Hours and working days of one person over ``dates``. */
export function totalsOf(employeeId: string, dates: string[], assignments: Assignment[]) {
  const inRange = new Set(dates)
  const mine = assignments.filter((a) => a.employeeId === employeeId && inRange.has(a.date))
  return { hours: mine.reduce((sum, a) => sum + hoursOf(a), 0), days: mine.length }
}
