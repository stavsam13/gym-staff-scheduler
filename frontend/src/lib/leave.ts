import type { LeaveRecord, LeaveType } from '../api/types.gen'
import { shortDate } from './format'

export const LEAVE_TYPES: { value: LeaveType; label: string; short: string }[] = [
  { value: 'annual', label: 'Annual leave', short: 'Annual' },
  { value: 'sick', label: 'Sick', short: 'Sick' },
  { value: 'other', label: 'Other', short: 'Other' },
]

/** "annual leave", "sick leave", "other leave": for sentences. */
export const leaveNoun = (type: LeaveType = 'annual') => `${type} leave`

export const leaveLabel = (type: LeaveType = 'annual') =>
  LEAVE_TYPES.find((t) => t.value === type)!.label

const DAY_MS = 86_400_000
const toUtc = (iso: string) => Date.parse(`${iso}T00:00:00Z`)
const fromUtc = (t: number) => new Date(t).toISOString().slice(0, 10)

/** Every date from ``start`` to ``end``, both included, as YYYY-MM-DD. */
export function eachDay(start: string, end: string): string[] {
  const out: string[] = []
  for (let t = toUtc(start); t <= toUtc(end); t += DAY_MS) out.push(fromUtc(t))
  return out
}

/** 0 = Monday … 6 = Sunday, like the backend. */
export const weekdayOf = (iso: string) => (new Date(toUtc(iso)).getUTCDay() + 6) % 7

/** The number of days in a "YYYY-MM" month. */
export function daysInMonth(month: string): string[] {
  const [y, m] = month.split('-').map(Number)
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return eachDay(`${month}-01`, `${month}-${String(last).padStart(2, '0')}`)
}

/** "2027-02" ± n months. */
export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + n, 1))
  return fromUtc(d.getTime()).slice(0, 7)
}

/**
 * Leave days between two dates as FR-13 counts them: only working days on the counting
 * basis (5 = Mon–Fri, 6 = Mon–Sat), and public holidays are not leave days.
 */
export function countLeaveDays(
  start: string,
  end: string,
  basis: number,
  holidays: Set<string>,
): { days: number; holidays: number } {
  let days = 0
  let skipped = 0
  for (const day of eachDay(start, end)) {
    if (weekdayOf(day) >= basis) continue
    if (holidays.has(day)) skipped += 1
    else days += 1
  }
  return { days, holidays: skipped }
}

/** The part of a leave period inside one year, or null. */
export function clampToYear(lv: { start: string; end: string }, year: number) {
  const start = lv.start > `${year}-01-01` ? lv.start : `${year}-01-01`
  const end = lv.end < `${year}-12-31` ? lv.end : `${year}-12-31`
  return start <= end ? { start, end } : null
}

export const overlaps = (a: { start: string; end: string }, b: { start: string; end: string }) =>
  a.start <= b.end && b.start <= a.end

/** Other leave of the same trainer that overlaps ``lv``. */
export const overlapping = (lv: Omit<LeaveRecord, 'id'> & { id?: string }, all: LeaveRecord[]) =>
  all.filter((o) => o.employeeId === lv.employeeId && o.id !== lv.id && overlaps(o, lv))

/** "01/02–05/02", "17/02", or with the year when it spans two. */
export function range(start: string, end: string): string {
  if (start === end) return shortDate(start)
  if (start.slice(0, 4) !== end.slice(0, 4))
    return `${shortDate(start)}/${start.slice(0, 4)}–${shortDate(end)}/${end.slice(0, 4)}`
  return `${shortDate(start)}–${shortDate(end)}`
}
