/** Plan facts the Month and Week views both show. */
import type {
  Employee,
  LeaveBalance,
  LeaveRecord,
  OverrideRecord,
  PlanVersion,
  Publication,
  PublicHoliday,
  Rule,
  ShiftType,
  Slot,
} from '../../api/types.gen'
import { isoDate, shortDate } from '../../lib/format'
import { plannedWeeks } from '../../lib/lastWeek'
import { cellOf, mondayOf, planningDates } from '../../lib/roster'

export interface RosterData {
  plan: PlanVersion
  employees: Employee[]
  leave: LeaveRecord[]
  rules: Rule[]
  holidays: PublicHoliday[]
  curve: Record<string, Slot[]>
  overrides: OverrideRecord[]
  publications: Publication[]
  balances?: LeaveBalance[]
  shiftTypes: ShiftType[]
}

/** The newest publication of each week, by its Monday. */
export function latestPublications(publications: Publication[]): Map<string, Publication> {
  const out = new Map<string, Publication>()
  for (const p of publications) {
    const seen = out.get(p.weekStart)
    if (!seen || seen.version < p.version) out.set(p.weekStart, p)
  }
  return out
}

export const weekStatus = (p: Publication | undefined, planned = true) =>
  p
    ? `Published v${p.version} · ${shortDate(p.publishedAt.slice(0, 10))}`
    : planned
      ? 'Draft'
      : 'Not planned yet'

/**
 * A month with no plan yet, as an empty "version 0", so the grid, the editor and
 * "Copy last week" work the same before the first version exists (FR-22a).
 */
export const emptyPlan = (month: string): PlanVersion => ({
  month,
  version: 0,
  basedOn: null,
  source: 'edit',
  createdAt: new Date(0).toISOString(),
  dates: planningDates(month),
  assignments: [],
  result: { violations: [], shortfalls: [], explanations: [] },
})

/** Trainers to list: everyone active, plus anyone inactive who still has a shift here. */
export function rosterRows(employees: Employee[], plan: PlanVersion, dates: string[]) {
  const inRange = new Set(dates)
  const working = new Set(
    plan.assignments.filter((a) => inRange.has(a.date)).map((a) => a.employeeId),
  )
  return employees.filter((e) => e.active !== false || working.has(e.id))
}

const SOURCE = { generate: 'generated', replan: 're-planned', edit: 'edited' } as const

export function versionLine(plan: {
  version: number
  source: keyof typeof SOURCE
  createdAt: string
}) {
  if (plan.version === 0) return 'No plan yet'
  const at = new Date(plan.createdAt)
  const time = at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  return `Version ${plan.version}, ${SOURCE[plan.source]} ${shortDate(isoDate(at))} at ${time}`
}

export type LegendItem =
  | 'morning'
  | 'evening'
  | 'off'
  | 'leave'
  | 'away'
  | 'locked'
  | 'warning'
  | 'holiday'
  | 'short'
  | 'contract'

/** The legend entries a grid needs: what is actually on screen. */
export function legendItems(data: RosterData, dates: string[]): Set<LegendItem> {
  const out = new Set<LegendItem>()
  const inView = new Set(dates)
  const planned = plannedWeeks(data.plan.assignments)
  const shifts = data.plan.assignments.filter((a) => inView.has(a.date))
  for (const a of shifts) {
    out.add(a.start < '12:00' ? 'morning' : 'evening')
    if (a.locked) out.add('locked')
  }
  if (dates.some((d) => planned.has(mondayOf(d)))) out.add('off')
  for (const e of data.employees)
    for (const d of dates) {
      const kind = cellOf(e.id, d, [], data.leave, data.rules).kind
      if (kind === 'leave' || kind === 'away') out.add(kind)
    }
  if (
    (data.plan.result?.violations ?? []).some((v) => v.employeeId && v.date && inView.has(v.date))
  )
    out.add('warning')
  if (data.holidays.some((h) => inView.has(h.date))) out.add('holiday')
  return out
}
