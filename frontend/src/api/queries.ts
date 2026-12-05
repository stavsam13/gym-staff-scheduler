import { useQuery } from '@tanstack/react-query'
import { api } from './endpoints'

/** Query keys in one place, so mutations can invalidate exactly what they change. */
export const keys = {
  settings: ['settings'] as const,
  shiftTypes: ['shift-types'] as const,
  staffingCurve: ['staffing-curve'] as const,
  employees: ['employees'] as const,
  rules: ['rules'] as const,
  leave: ['leave'] as const,
  history: ['history'] as const,
}

export const useSettings = () => useQuery({ queryKey: keys.settings, queryFn: api.settings.get })
export const useShiftTypes = () =>
  useQuery({ queryKey: keys.shiftTypes, queryFn: api.shiftTypes.list })
export const useStaffingCurve = () =>
  useQuery({ queryKey: keys.staffingCurve, queryFn: api.staffingCurve.get })
export const useEmployees = () =>
  useQuery({ queryKey: keys.employees, queryFn: api.employees.list })
