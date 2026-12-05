import {
  useEmployees,
  useHolidays,
  useLeave,
  useLeaveBalances,
  useOverrides,
  usePlan,
  usePublications,
  useRules,
  useShiftTypes,
  useStaffingCurve,
} from '../../api/queries'
import { emptyPlan, type RosterData } from './plan'

/**
 * Everything the grid needs for the days ``from``–``to`` of one planning month; ``data``
 * waits for it all. A month with no plan yet gets an empty version 0 (``hasPlan`` false).
 */
export function useRoster(month: string, from: string, to: string) {
  const plan = usePlan(month)
  const employees = useEmployees()
  const leave = useLeave()
  const rules = useRules()
  const curve = useStaffingCurve()
  const overrides = useOverrides()
  const publications = usePublications()
  const shiftTypes = useShiftTypes()
  const y1 = Number(from.slice(0, 4))
  const y2 = Number(to.slice(0, 4))
  const h1 = useHolidays(y1)
  const h2 = useHolidays(y2)
  const balances = useLeaveBalances(Number(month.slice(0, 4)))

  const queries = [employees, leave, rules, curve, overrides, publications, shiftTypes, h1, h2]
  const error = plan.error ?? queries.find((q) => q.error)?.error ?? null
  const loaded = plan.data !== undefined && queries.every((q) => q.data !== undefined)
  let data: RosterData | undefined
  if (loaded && plan.data !== undefined)
    data = {
      plan: plan.data ?? emptyPlan(month),
      employees: employees.data!,
      leave: leave.data!,
      rules: rules.data!,
      holidays: y1 === y2 ? h1.data! : [...h1.data!, ...h2.data!],
      curve: curve.data!.weekdays,
      overrides: overrides.data!,
      publications: publications.data!,
      balances: balances.data,
      shiftTypes: shiftTypes.data!,
    }
  return { data, hasPlan: Boolean(plan.data), error, employees: employees.data }
}
