/**
 * Drag a shift onto another cell (FR-21): the backend checks every cell of the week, the
 * grid colours them, and a drop gives the shift away or swaps it, on the same day or
 * across days. On a phone the same happens by tapping: pick the shift, then a cell.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'
import { api } from '../../api/endpoints'
import { keys } from '../../api/queries'
import type { Assignment, DropTarget } from '../../api/types.gen'
import { shortDate, WEEKDAYS } from '../../lib/format'
import { weekdayOf } from '../../lib/leave'
import { mondayOf, shiftLabel } from '../../lib/roster'

export interface DragSource {
  employeeId: string
  date: string
  /** drag: held with the mouse; pick: tapped "Swap or cover", waiting for a cell. */
  mode: 'drag' | 'pick'
}

export const cellKey = (employeeId: string, date: string) => `${employeeId} ${date}`
const day = (date: string) => `${WEEKDAYS[weekdayOf(date)]} ${shortDate(date)}`

export function useDropTargets(
  month: string,
  source: DragSource | null,
  dates: string[],
  assignments: Assignment[],
) {
  const client = useQueryClient()
  const options = (from: { employeeId: string; date: string }) => {
    // swaps stay inside one Mon–Sat week, the unit that gets published
    const week = from.date ? dates.filter((d) => mondayOf(d) === mondayOf(from.date)) : []
    const body = { date: from.date, employeeId: from.employeeId, dates: week, assignments }
    return {
      queryKey: [...keys.plans, month, 'drops', body],
      queryFn: () => api.plans.drops(month, body),
      staleTime: Infinity,
    }
  }
  const query = useQuery({
    ...options(source ?? { employeeId: '', date: '' }),
    enabled: source !== null,
  })
  const data = source ? query.data : undefined
  const targets = useMemo(
    () => (data ? new Map(data.targets.map((t) => [cellKey(t.employeeId, t.date), t])) : null),
    [data],
  )
  return {
    /** Every cell of the week but the dragged person's; ``null`` while checking. */
    targets,
    error: source ? query.error : null,
    /** The targets for a drop that came before the check finished. */
    fetch: async (from: { employeeId: string; date: string }) => {
      const result = await client.fetchQuery(options(from))
      return new Map(result.targets.map((t) => [cellKey(t.employeeId, t.date), t]))
    },
  }
}

/** Why a target can't take the shift, or what the catch is. */
export function dropProblems(t: DropTarget): string[] {
  if (t.reason) return [t.reason]
  const hard = (t.newViolations ?? []).filter((v) => v.severity === 'hard')
  return (hard.length ? hard : (t.newViolations ?? [])).map((v) => v.message)
}

/** Read out on a cell while a shift is being moved. */
export function dropHint(t: DropTarget | undefined, names: Map<string, string>): string {
  if (!t) return 'Can’t drop here: swaps stay within one week'
  if (t.status === 'invalid') return `Can’t drop here: ${dropProblems(t).join('; ')}`
  const what =
    t.kind === 'give'
      ? `${names.get(t.employeeId)} takes the shift`
      : t.kind === 'swap'
        ? `swap shifts with ${names.get(t.employeeId)}`
        : `swap days with ${names.get(t.employeeId)}`
  return t.status === 'cost'
    ? `Drop here: ${what}, with a catch: ${dropProblems(t).join('; ')}`
    : `Drop here: ${what}`
}

/** What happened, for the notice after a drop. */
export function dropMessage(
  source: { employeeId: string; date: string },
  t: DropTarget,
  names: Map<string, string>,
): string {
  const from = names.get(source.employeeId) ?? '?'
  const to = names.get(t.employeeId) ?? '?'
  const shiftOf = (employeeId: string, date: string) => {
    const a = (t.changes ?? []).find((c) => c.employeeId === employeeId && c.date === date)
    return a ? shiftLabel(a.start, a.end) : ''
  }
  if (t.kind === 'give')
    return `${to} works ${day(source.date)} ${shiftOf(t.employeeId, source.date)} instead of ${from}.`
  if (t.kind === 'swap') return `${from} and ${to} swap shifts on ${day(source.date)}.`
  return `${from} and ${to} swap: ${to} works ${day(source.date)} ${shiftOf(t.employeeId, source.date)}, ${from} works ${day(t.date)} ${shiftOf(source.employeeId, t.date)}.`
}
