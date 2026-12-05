/**
 * In-memory data behind the mock API. It starts like a freshly seeded backend with the
 * 15 fake trainers (seed.json is generated from the backend, see `make api-types`).
 * Nothing is saved: a page reload starts over. Public holidays come from the backend's
 * calculation for a fixed range of years.
 */
import type {
  Employee,
  HistoryWeek,
  Job,
  LeaveRecord,
  OverrideRecord,
  PlanVersion,
  Publication,
  PublicHoliday,
  Rule,
  Settings,
  ShiftType,
  StaffingCurve,
} from '../api/types.gen'
import seed from './seed.json'

export interface MockDb {
  settings: Settings
  shiftTypes: ShiftType[]
  staffingCurve: StaffingCurve['weekdays']
  overrides: OverrideRecord[]
  employees: Employee[]
  rules: Rule[]
  leave: LeaveRecord[]
  history: HistoryWeek[]
  publications: Publication[]
  /** Every version of each planning month, oldest first. */
  plans: Record<string, PlanVersion[]>
  jobs: Record<string, Job>
  /** How long a mock planning job takes; 0 in tests, so the first poll sees it done. */
  jobMs: number
  holidays: Record<string, PublicHoliday[]>
}

export function createDb(options: { withStaff?: boolean } = {}): MockDb {
  const copy = structuredClone(seed) as unknown as Omit<
    MockDb,
    'overrides' | 'rules' | 'leave' | 'history' | 'publications' | 'plans' | 'jobs' | 'jobMs'
  >
  return {
    ...copy,
    employees: options.withStaff === false ? [] : copy.employees,
    overrides: [],
    rules: [],
    leave: [],
    history: [],
    publications: [],
    plans: {},
    jobs: {},
    jobMs: 0,
  }
}

let counter = 0
export function newId(): string {
  counter += 1
  return `m${Date.now().toString(36)}${counter}`
}
