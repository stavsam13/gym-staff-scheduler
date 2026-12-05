import { useQuery } from '@tanstack/react-query'
import { api } from '../../api/endpoints'
import { keys, usePlan } from '../../api/queries'
import type { Assignment } from '../../api/types.gen'
import { addMonths } from '../../lib/leave'
import { addDays, weekDates } from '../../lib/roster'

/**
 * What was worked the week before ``monday`` (FR-22a), the way the backend finds it:
 * this month's plan (with unsaved edits), else the previous month's plan, else a week
 * imported from the manager's sheet. ``undefined`` while loading.
 */
export function useWeekBefore(
  month: string,
  monday: string,
  assignments: Assignment[],
): { monday: string; shifts: Assignment[] | undefined } {
  const before = addDays(monday, -7)
  const days = new Set(weekDates(before))
  const inMonth = before.slice(0, 7) === month
  const previous = usePlan(addMonths(month, -1))
  const history = useQuery({
    queryKey: keys.history,
    queryFn: () => api.history.list(),
    enabled: !inMonth && previous.data === null,
  })
  const pick = (list: Assignment[]) => list.filter((a) => days.has(a.date))
  let shifts: Assignment[] | undefined
  if (inMonth) shifts = pick(assignments)
  else if (previous.data) shifts = pick(previous.data.assignments)
  else if (previous.data === null && history.data)
    shifts = pick(history.data.flatMap((w) => w.assignments))
  else if (previous.error || history.error) shifts = []
  return { monday: before, shifts }
}
