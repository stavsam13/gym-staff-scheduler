/**
 * One typed function per API route (PRD §8.4). Bodies and responses use the types
 * generated from the backend models, so a model change shows up here as a type error.
 */
import { request } from './client'
import type {
  CoverCheck,
  DropCheck,
  DropResponse,
  CoverRequest,
  CoverResponse,
  Employee,
  EmployeeQuickAdd,
  GenerateRequest,
  HistoryWeek,
  ImportCommit,
  ImportPreview,
  ImportResult,
  Job,
  JobAccepted,
  LeaveBalance,
  LeaveRecord,
  OverrideRecord,
  PlanDiff,
  PlanEdit,
  PlanIndex,
  PlanVersion,
  Publication,
  PublicHoliday,
  ReplanRequest,
  Rule,
  Settings,
  ShiftType,
  StaffingCurve,
  ValidationResult,
} from './types.gen'

/** A new record: the server assigns the id. */
export type New<T extends { id: string }> = Omit<T, 'id'>

/** Leave is always saved; the warnings say what to double-check (FR-14). */
export type LeaveSaved = { leave: LeaveRecord; warnings: string[] }

const enc = encodeURIComponent

export const api = {
  settings: {
    get: () => request<Settings>('GET', '/settings'),
    put: (body: Settings) => request<Settings>('PUT', '/settings', { body }),
  },
  shiftTypes: {
    list: () => request<ShiftType[]>('GET', '/shift-types'),
    create: (body: ShiftType) => request<ShiftType>('POST', '/shift-types', { body }),
    put: (body: ShiftType) => request<ShiftType>('PUT', `/shift-types/${enc(body.id)}`, { body }),
    remove: (id: string) => request<void>('DELETE', `/shift-types/${enc(id)}`),
  },
  staffingCurve: {
    get: () => request<StaffingCurve>('GET', '/staffing-curve'),
    put: (body: StaffingCurve) => request<StaffingCurve>('PUT', '/staffing-curve', { body }),
  },
  overrides: {
    list: () => request<OverrideRecord[]>('GET', '/overrides'),
    create: (body: New<OverrideRecord>) => request<OverrideRecord>('POST', '/overrides', { body }),
    remove: (id: string) => request<void>('DELETE', `/overrides/${enc(id)}`),
  },
  holidays: {
    list: (year: number) => request<PublicHoliday[]>('GET', `/holidays?year=${year}`),
  },
  employees: {
    list: () => request<Employee[]>('GET', '/employees'),
    get: (id: string) => request<Employee>('GET', `/employees/${enc(id)}`),
    create: (body: New<Employee>) => request<Employee>('POST', '/employees', { body }),
    bulk: (rows: EmployeeQuickAdd[]) => request<Employee[]>('POST', '/employees/bulk', { body: rows }),
    put: (body: Employee) => request<Employee>('PUT', `/employees/${enc(body.id)}`, { body }),
    remove: (id: string) => request<void>('DELETE', `/employees/${enc(id)}`),
    leaveBalance: (id: string, year: number) =>
      request<LeaveBalance>('GET', `/employees/${enc(id)}/leave-balance?year=${year}`),
  },
  rules: {
    list: () => request<Rule[]>('GET', '/rules'),
    create: (body: New<Rule>) => request<Rule>('POST', '/rules', { body }),
    put: (body: Rule) => request<Rule>('PUT', `/rules/${enc(body.id)}`, { body }),
    remove: (id: string) => request<void>('DELETE', `/rules/${enc(id)}`),
  },
  leave: {
    list: (params: { employeeId?: string; year?: number } = {}) => {
      const qs = new URLSearchParams()
      if (params.employeeId) qs.set('employeeId', params.employeeId)
      if (params.year) qs.set('year', String(params.year))
      const query = qs.toString()
      return request<LeaveRecord[]>('GET', `/leave${query ? `?${query}` : ''}`)
    },
    create: (body: New<LeaveRecord>) => request<LeaveSaved>('POST', '/leave', { body }),
    put: (body: LeaveRecord) => request<LeaveSaved>('PUT', `/leave/${enc(body.id)}`, { body }),
    balances: (year: number) => request<LeaveBalance[]>('GET', `/leave/balances?year=${year}`),
    remove: (id: string) => request<void>('DELETE', `/leave/${enc(id)}`),
  },
  plans: {
    index: (month: string) => request<PlanIndex>('GET', `/plans/${month}`),
    get: (month: string, version: number) =>
      request<PlanVersion>('GET', `/plans/${month}/v/${version}`),
    save: (month: string, version: number, body: PlanEdit) =>
      request<PlanVersion>('PUT', `/plans/${month}/v/${version}`, { body }),
    generate: (month: string, body: GenerateRequest = {}) =>
      request<JobAccepted>('POST', `/plans/${month}/generate`, { body }),
    replan: (month: string, body: ReplanRequest) =>
      request<JobAccepted>('POST', `/plans/${month}/replan`, { body }),
    /** Check unsaved edits: nothing is stored (FR-23). */
    check: (month: string, body: PlanEdit) =>
      request<ValidationResult>('POST', `/plans/${month}/check`, { body }),
    validate: (month: string, version: number) =>
      request<ValidationResult>('POST', `/plans/${month}/v/${version}/validate`),
    /** "Who can cover?" on unsaved edits (FR-21). */
    coverUnsaved: (month: string, body: CoverCheck) =>
      request<CoverResponse>('POST', `/plans/${month}/cover`, { body }),
    /** Where a dragged shift can go: every cell of the week, checked (FR-21). */
    drops: (month: string, body: DropCheck) =>
      request<DropResponse>('POST', `/plans/${month}/drops`, { body }),
    cover: (month: string, version: number, body: CoverRequest) =>
      request<CoverResponse>('POST', `/plans/${month}/v/${version}/cover`, { body }),
    diff: (month: string, version: number, from: number) =>
      request<PlanDiff>('GET', `/plans/${month}/v/${version}/diff?from=${from}`),
    publish: (month: string, version: number, weekStart: string) =>
      request<Publication>('POST', `/plans/${month}/v/${version}/weeks/${weekStart}/publish`),
  },
  jobs: {
    get: (id: string) => request<Job>('GET', `/jobs/${enc(id)}`),
  },
  publications: {
    list: (weekStart?: string) =>
      request<Publication[]>('GET', `/publications${weekStart ? `?weekStart=${weekStart}` : ''}`),
    csv: (weekStart: string, version: number) =>
      request<string>('GET', `/publications/${weekStart}/v/${version}/export.csv`),
  },
  setup: {
    importExcel: (file: Blob) =>
      request<ImportPreview>('POST', '/setup/import/excel', { raw: file }),
    commitImport: (body: ImportCommit) =>
      request<ImportResult>('POST', '/setup/import/commit', { body }),
  },
  history: {
    list: () => request<HistoryWeek[]>('GET', '/history'),
    remove: (weekStart: string) => request<void>('DELETE', `/history/${weekStart}`),
  },
}
