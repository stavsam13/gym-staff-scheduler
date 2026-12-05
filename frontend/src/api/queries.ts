import { useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query'
import { ApiError } from './client'
import { api } from './endpoints'

/** Query keys in one place, so mutations can invalidate exactly what they change. */
export const keys = {
  settings: ['settings'] as const,
  shiftTypes: ['shift-types'] as const,
  staffingCurve: ['staffing-curve'] as const,
  overrides: ['overrides'] as const,
  employees: ['employees'] as const,
  rules: ['rules'] as const,
  leave: ['leave'] as const,
  history: ['history'] as const,
  holidays: (year: number) => ['holidays', year] as const,
  leaveBalance: ['leave-balance'] as const,
  plans: ['plans'] as const,
  publications: ['publications'] as const,
}

export const useSettings = () => useQuery({ queryKey: keys.settings, queryFn: api.settings.get })
export const useShiftTypes = () =>
  useQuery({ queryKey: keys.shiftTypes, queryFn: api.shiftTypes.list })
export const useStaffingCurve = () =>
  useQuery({ queryKey: keys.staffingCurve, queryFn: api.staffingCurve.get })
export const useOverrides = () =>
  useQuery({ queryKey: keys.overrides, queryFn: api.overrides.list })
export const useEmployees = () =>
  useQuery({ queryKey: keys.employees, queryFn: api.employees.list })
export const useRules = () => useQuery({ queryKey: keys.rules, queryFn: api.rules.list })
/** Holidays never change for a year, so they are fetched once. */
export const useHolidays = (year: number) =>
  useQuery({
    queryKey: keys.holidays(year),
    queryFn: () => api.holidays.list(year),
    staleTime: Infinity,
  })
export const useLeave = () => useQuery({ queryKey: keys.leave, queryFn: () => api.leave.list() })
export const useLeaveBalances = (year: number) =>
  useQuery({
    queryKey: [...keys.leaveBalance, 'all', year],
    queryFn: () => api.leave.balances(year),
  })
export const useLeaveBalance = (employeeId: string, year: number) =>
  useQuery({
    queryKey: [...keys.leaveBalance, employeeId, year],
    queryFn: () => api.employees.leaveBalance(employeeId, year),
  })

/** The newest version of a planning month, or ``null`` once we know it has none. */
export function usePlan(month: string) {
  const index = useQuery({
    queryKey: [...keys.plans, month],
    queryFn: () => api.plans.index(month),
  })
  const head = index.data?.head ?? null
  const version = useQuery({
    queryKey: [...keys.plans, month, 'v', head],
    queryFn: () => api.plans.get(month, head!),
    enabled: head !== null,
  })
  const data = index.data === undefined ? undefined : head === null ? null : version.data
  return { data, index: index.data, error: index.error ?? version.error }
}
export const usePublications = () =>
  useQuery({ queryKey: keys.publications, queryFn: () => api.publications.list() })

/** A mutation that refreshes the given queries when it succeeds. */
export function useSave<TArgs, TResult>(
  fn: (args: TArgs) => Promise<TResult>,
  invalidate: QueryKey[],
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSuccess: () =>
      Promise.all(invalidate.map((queryKey) => client.invalidateQueries({ queryKey }))),
  })
}

/** Field errors from a 422 response, keyed by the field's camelCase name path. */
export function fieldErrors(error: unknown): Record<string, string> {
  if (!(error instanceof ApiError)) return {}
  const out: Record<string, string> = {}
  for (const detail of error.details) {
    const key = detail.loc.join('.') || '_'
    out[key] ??= detail.message.replace(/^Value error, /, '')
  }
  return out
}

/** A one-line message for any failed request. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    const details = Object.values(fieldErrors(error))
    return details.length ? `${error.message}: ${details.join('; ')}` : error.message
  }
  return 'Something went wrong. Please try again.'
}
