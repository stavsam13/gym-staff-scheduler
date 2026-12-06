/**
 * "Today" for the Overview (PRD §6.8: on the phone the manager sees today and this week):
 * who works when, who is off, and whether every hour has its minimum.
 */
import type {
  Assignment,
  Employee,
  LeaveRecord,
  OverrideRecord,
  Rule,
  Slot,
} from '../api/types.gen'
import { cellOf, coverage, gapText, slotsFor } from './roster'
import { minutesOf } from './staffing'

export interface Today {
  open: boolean
  planned: boolean
  mornings: { name: string; shift: Assignment }[]
  nights: { name: string; shift: Assignment }[]
  /** On leave or away today. */
  off: { name: string; why: 'leave' | 'away' }[]
  /** Today's gaps, e.g. "1 trainer short 10–18" (empty: every hour has its minimum). */
  short: string
}

export function todayOf(
  date: string,
  ctx: {
    employees: Employee[]
    assignments: Assignment[]
    leave: LeaveRecord[]
    rules: Rule[]
    curve: Record<string, Slot[]>
    overrides: OverrideRecord[]
  },
): Today {
  const slots = slotsFor(date, ctx.curve, ctx.overrides)
  const staff = ctx.employees.filter((e) => e.active !== false)
  const shifts = ctx.assignments
    .filter((a) => a.date === date)
    .map((a) => ({ name: staff.find((e) => e.id === a.employeeId)?.name ?? '?', shift: a }))
    .sort((a, b) => a.shift.start.localeCompare(b.shift.start) || a.name.localeCompare(b.name))
  const off = staff.flatMap((e) => {
    const cell = cellOf(e.id, date, [], ctx.leave, ctx.rules)
    return cell.kind === 'leave' || cell.kind === 'away'
      ? [{ name: e.name, why: cell.kind as 'leave' | 'away' }]
      : []
  })
  return {
    open: slots.length > 0,
    planned: shifts.length > 0,
    mornings: shifts.filter((s) => minutesOf(s.shift.start) < 12 * 60),
    nights: shifts.filter((s) => minutesOf(s.shift.start) >= 12 * 60),
    off,
    short: shifts.length ? gapText(coverage(date, ctx.assignments, slots)) : '',
  }
}
