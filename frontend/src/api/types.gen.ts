/* Generated from the backend models by `make api-types`. Do not edit by hand. */

export type RuleType =
  | 'FAMILY_ONLY'
  | 'ALLOWED_SHIFTS'
  | 'EARLIEST_START'
  | 'LATEST_END'
  | 'NEVER_WEEKDAY'
  | 'FIXED_DAY_OFF'
  | 'UNAVAILABLE_DATE'
  | 'MAX_SATURDAYS_MONTH'
  | 'MAX_NIGHTS_WEEK'
  | 'PREFER_FAMILY'
  | 'AVOID_FAMILY'
  | 'NOT_WITH'
  | 'ALWAYS_WITH'
  | 'PINNED_ASSIGNMENT'
export type LeaveType = 'annual' | 'sick' | 'other'
export type LeaveType1 = 'annual' | 'sick' | 'other'
export type Priority = 'low' | 'normal' | 'peak'
export type Priority1 = 'low' | 'normal' | 'peak'

/**
 * One employee working one continuous shift on one date.
 *
 * This interface was referenced by `GymSchedulerApi`'s JSON-Schema
 * via the `definition` "Assignment".
 */
export interface Assignment {
  date: string
  employeeId: string
  end: string
  locked?: boolean
  start: string
}
export interface AssignmentChange {
  after: string | null
  before: string | null
  date: string
  employeeId: string
  name: string
}
export interface Candidate {
  changes?: Assignment[]
  employeeId: string
  kind: 'fill' | 'swap' | 'move'
  missingHoursAfter: number
  name: string
  newViolations?: Violation[]
  score: number
  shift: string
  status: 'ok' | 'cost' | 'invalid'
}
export interface Violation {
  code: string
  date?: string | null
  employeeId?: string | null
  message: string
  ruleId?: string | null
  severity: 'hard' | 'policy' | 'soft'
}
export interface CommitEmployee {
  contractHours: number
  existingId?: string | null
  key: string
  name: string
  sameAs?: string | null
}
export interface CommitRule {
  employeeKey: string
  params?: {
    [k: string]: unknown
  }
  type: RuleType
}
/**
 * POST /plans/{month}/cover: "who can cover?" on unsaved edits (FR-21, FR-23).
 *
 * This interface was referenced by `GymSchedulerApi`'s JSON-Schema
 * via the `definition` "CoverCheck".
 */
export interface CoverCheck {
  assignments: Assignment[]
  date: string
  employeeId?: string | null
  markUnavailable?: boolean
  shift?: string | null
  showAll?: boolean
}
export interface CoverRequest {
  date: string
  employeeId?: string | null
  markUnavailable?: boolean
  shift?: string | null
  showAll?: boolean
}
export interface CoverResponse {
  candidates: Candidate[]
  date: string
  end: string
  start: string
}
/**
 * POST /plans/{month}/drops: where a shift can be dragged to, on unsaved edits.
 *
 * This interface was referenced by `GymSchedulerApi`'s JSON-Schema
 * via the `definition` "DropCheck".
 */
export interface DropCheck {
  assignments: Assignment[]
  date: string
  dates: string[]
  employeeId: string
}
export interface DropResponse {
  date: string
  employeeId: string
  targets: DropTarget[]
}
/**
 * Where one person's shift can go when the manager drags it onto another cell.
 *
 * This interface was referenced by `GymSchedulerApi`'s JSON-Schema
 * via the `definition` "DropTarget".
 */
export interface DropTarget {
  changes?: Assignment[]
  date: string
  employeeId: string
  kind: 'give' | 'swap' | 'swap_days' | 'none'
  missingHoursAfter?: number
  newViolations?: Violation[]
  reason?: string | null
  score?: number
  status: 'ok' | 'cost' | 'invalid'
}
/**
 * A trainer (FR-1). Only scheduling data: limitations live in rules, never reasons.
 *
 * This interface was referenced by `GymSchedulerApi`'s JSON-Schema
 * via the `definition` "Employee".
 */
export interface Employee {
  active?: boolean
  contractHours: number
  daysPerWeek?: number
  id: string
  leaveAllowance?: {
    [k: string]: number
  }
  name: string
  note?: string
}
/**
 * One row of the bulk quick-add table (FR-30).
 *
 * This interface was referenced by `GymSchedulerApi`'s JSON-Schema
 * via the `definition` "EmployeeQuickAdd".
 */
export interface EmployeeQuickAdd {
  contractHours: number
  name: string
}
export interface EmployeeSummary {
  days: number
  employeeId: string
  extraDays: number
  hours: number
  leaveDays: number
  mornings: number
  name: string
  nights: number
  saturdays: number
}
export interface ExtraDay {
  daysRequired: number
  daysWorked: number
  employeeId: string
  weekStart: string
}
export interface GenerateRequest {
  baseVersion?: number | null
  followLastWeek?: boolean
  weeks?: [string, ...string[]] | null
}
/**
 * A past week imported from the manager's sheet (FR-31): read-only context.
 *
 * Plans use it for the 11h rest and consecutive days at the start of the first
 * generated month, the same way they use the previous month's plan.
 *
 * This interface was referenced by `GymSchedulerApi`'s JSON-Schema
 * via the `definition` "HistoryWeek".
 */
export interface HistoryWeek {
  assignments: Assignment[]
  importedAt: string
  source?: 'excel'
  weekStart: string
}
/**
 * The subset of a preview the manager confirmed (body of ``/setup/import/commit``).
 *
 * This interface was referenced by `GymSchedulerApi`'s JSON-Schema
 * via the `definition` "ImportCommit".
 */
export interface ImportCommit {
  employees: CommitEmployee[]
  historyWeek?: ImportedShift[]
  leave?: ImportedLeave[]
  rules?: CommitRule[]
}
/**
 * One worked shift found in the sheet; ``employee_key`` names a preview employee.
 *
 * This interface was referenced by `GymSchedulerApi`'s JSON-Schema
 * via the `definition` "ImportedShift".
 */
export interface ImportedShift {
  date: string
  employeeKey: string
  end: string
  start: string
}
export interface ImportedLeave {
  employeeKey: string
  end: string
  start: string
}
/**
 * Everything the importer found. Nothing is saved until ``/setup/import/commit``.
 *
 * This interface was referenced by `GymSchedulerApi`'s JSON-Schema
 * via the `definition` "ImportPreview".
 */
export interface ImportPreview {
  dates: string[]
  daysOff: ImportedDayOff[]
  employees: ImportedEmployee[]
  historyWeek: ImportedShift[]
  leave: ImportedLeave[]
  notes?: string[]
  sheet: string
  skipped: SkippedCell[]
  suggestedRules: SuggestedRule[]
  warnings: ImportWarning[]
}
export interface ImportedDayOff {
  date: string
  employeeKey: string
}
export interface ImportedEmployee {
  contractHours?: number | null
  existingId?: string | null
  key: string
  name: string
  shifts?: number
}
export interface SkippedCell {
  cell: string
  reason: string
}
export interface SuggestedRule {
  employeeKey: string
  message: string
  params?: {
    [k: string]: unknown
  }
  type: RuleType
}
export interface ImportWarning {
  code: string
  date?: string | null
  employeeKey?: string | null
  message: string
}
export interface ImportResult {
  created: Employee[]
  historyWeek?: HistoryWeek | null
  leave?: LeaveRecord[]
  matched: Employee[]
  rules?: Rule[]
}
export interface LeaveRecord {
  employeeId: string
  end: string
  id: string
  note?: string
  start: string
  type?: LeaveType
}
/**
 * A per-employee limitation or preference (PRD §6.3).
 *
 * This interface was referenced by `GymSchedulerApi`'s JSON-Schema
 * via the `definition` "Rule".
 */
export interface Rule {
  employeeId: string
  from?: string | null
  hard?: boolean | null
  id: string
  params?: {
    [k: string]: unknown
  }
  request?: boolean
  to?: string | null
  type: RuleType
  weight?: number
}
export interface Job {
  baseVersion?: number | null
  createdAt: string
  error?: string | null
  followLastWeek?: boolean
  fromDate?: string | null
  id: string
  kind: 'generate' | 'replan'
  month: string
  planVersion?: number | null
  status?: 'queued' | 'running' | 'succeeded' | 'failed'
  updatedAt: string
  weeks?: string[] | null
}
export interface JobAccepted {
  jobId: string
  status: 'queued' | 'running' | 'succeeded' | 'failed'
}
export interface LeaveBalance {
  allowance: number | null
  byType: {
    [k: string]: number
  }
  countingBasis: number
  employeeId: string
  holidaysSkipped?: number
  remaining: number | null
  used: number
  year: number
}
export interface OverrideRecord {
  closed?: boolean
  date: string
  id: string
  slots?: Slot[] | null
}
/**
 * One opening hour ``[hour:00, hour+1:00)`` and its minimum headcount.
 *
 * This interface was referenced by `GymSchedulerApi`'s JSON-Schema
 * via the `definition` "Slot".
 */
export interface Slot {
  hour: number
  minStaff: number
  priority?: Priority
}
export interface PeakFloor {
  fromHour?: number
  minStaff?: number
  toHour?: number
  weekdays?: number[]
}
export interface PlanDiff {
  changes: AssignmentChange[]
  fromVersion: number
  month: string
  toVersion: number
}
/**
 * PUT /plans/{month}/v/{n}: the full edited assignment list; saved as version n+1.
 *
 * This interface was referenced by `GymSchedulerApi`'s JSON-Schema
 * via the `definition` "PlanEdit".
 */
export interface PlanEdit {
  assignments: Assignment[]
}
export interface PlanIndex {
  head: number | null
  month: string
  versions: PlanVersionInfo[]
}
export interface PlanVersionInfo {
  basedOn: number | null
  createdAt: string
  source: 'generate' | 'replan' | 'edit'
  version: number
}
/**
 * What the solver or the checker said about a version (FR-20).
 *
 * This interface was referenced by `GymSchedulerApi`'s JSON-Schema
 * via the `definition` "PlanResult".
 */
export interface PlanResult {
  changedAssignments?: number
  explanations?: string[]
  extraDays?: ExtraDay[]
  shortfalls?: Shortfall[]
  solveSeconds?: number | null
  status?: ('optimal' | 'feasible' | 'no_solution') | null
  summary?: EmployeeSummary[]
  violations?: Violation[]
}
export interface Shortfall {
  assigned: number
  date: string
  hour: number
  priority: Priority1
  required: number
}
export interface PlanVersion {
  assignments: Assignment[]
  basedOn?: number | null
  createdAt: string
  dates: string[]
  followLastWeek?: boolean
  month: string
  result?: PlanResult
  source: 'generate' | 'replan' | 'edit'
  version: number
  weeks?: string[] | null
}
/**
 * A Greek national public holiday (``GET /holidays``).
 *
 * This interface was referenced by `GymSchedulerApi`'s JSON-Schema
 * via the `definition` "PublicHoliday".
 */
export interface PublicHoliday {
  date: string
  localName: string
  name: string
  note?: string | null
}
export interface Publication {
  assignments: Assignment[]
  away?: {
    [k: string]: string[]
  }
  changesSincePrevious?: AssignmentChange[]
  dates: string[]
  leave?: {
    [k: string]: string[]
  }
  month: string
  names: {
    [k: string]: string
  }
  planVersion: number
  publishedAt: string
  version: number
  weekStart: string
}
export interface ReplanRequest {
  baseVersion: number
  fromDate: string
}
export interface Settings {
  allowExtraDay?: boolean
  balanceFamilies?: boolean
  fairSaturdays?: boolean
  leaveCountingBasis?: 5 | 6
  maxConsecutiveDays?: number
  minRestHours?: number
  numWorkers?: number
  peakFloor?: PeakFloor | null
  randomSeed?: number
  timeLimitSeconds?: number
  weights?: Weights
}
/**
 * Objective weights, heaviest first (PRD §8.5). All are configurable.
 *
 * This interface was referenced by `GymSchedulerApi`'s JSON-Schema
 * via the `definition` "Weights".
 */
export interface Weights {
  contractBreach?: number
  extraDay?: number
  extraDaySpread?: number
  familyBalance?: number
  floorBreach?: number
  preferenceUnit?: number
  saturdaySpread?: number
  shortEscalation?: number
  shortLow?: number
  shortNormal?: number
  shortPeak?: number
  stabilityChange?: number
  surplusOffPeak?: number
  templateChange?: number
}
export interface ShiftType {
  end: string
  id: string
  name: string
  start: string
  /**
   * @minItems 1
   */
  weekdays: [number, ...number[]]
}
/**
 * GET/PUT /staffing-curve body: weekday (0 = Mon) -> slots.
 *
 * This interface was referenced by `GymSchedulerApi`'s JSON-Schema
 * via the `definition` "StaffingCurve".
 */
export interface StaffingCurve {
  weekdays: {
    [k: string]: Slot[]
  }
}
export interface ValidationResult {
  extraDays: ExtraDay[]
  hard: Violation[]
  shortfalls: Shortfall[]
  summary: EmployeeSummary[]
  warnings: Violation[]
}
