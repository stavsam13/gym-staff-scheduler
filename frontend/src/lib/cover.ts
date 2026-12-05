/** Helpers for "Who can cover?" (FR-21). */
import type { Assignment, ShiftType } from '../api/types.gen'
import type { RosterData } from '../pages/roster/plan'
import { weekdayOf } from './leave'
import { coverage, slotsFor } from './roster'
import { minutesOf } from './staffing'

/** The shift that would fill the most short hours of ``date``: the default for a slot. */
export function bestSlot(
  date: string,
  data: Pick<RosterData, 'curve' | 'overrides' | 'shiftTypes'>,
  assignments: Assignment[],
) {
  const hours = coverage(date, assignments, slotsFor(date, data.curve, data.overrides)).filter(
    (h) => h.onDuty.length < h.required,
  )
  const options = shiftsOn(date, data.shiftTypes)
  const fills = (o: { start: string; end: string }) =>
    hours.filter((h) => minutesOf(o.start) <= h.hour * 60 && minutesOf(o.end) >= h.hour * 60 + 60)
      .length
  return options.sort((a, b) => fills(b) - fills(a))[0]
}

export const shiftsOn = (date: string, shiftTypes: ShiftType[]) =>
  shiftTypes
    .filter((st) => st.weekdays.includes(weekdayOf(date)))
    .map((st) => ({ start: st.start, end: st.end }))
    .filter((st, i, all) => all.findIndex((o) => o.start === st.start && o.end === st.end) === i)
    .sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end))
