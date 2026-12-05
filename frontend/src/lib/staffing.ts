import type { Employee, ShiftType, Slot } from '../api/types.gen'
import { WEEKDAYS } from './format'

export type Curve = Record<string, Slot[]>

export const minutesOf = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + m
}

/** Shift length in hours, e.g. 07:00–15:00 -> 8. */
export const shiftHours = (st: Pick<ShiftType, 'start' | 'end'>) =>
  (minutesOf(st.end) - minutesOf(st.start)) / 60

/** "Mon–Fri", "Sat", "Mon, Wed, Fri", "Mon–Wed, Sat". */
export function compactDays(days: number[]): string {
  const sorted = [...new Set(days)].sort((a, b) => a - b)
  const runs: [number, number][] = []
  for (const d of sorted) {
    const last = runs.at(-1)
    if (last && last[1] === d - 1) last[1] = d
    else runs.push([d, d])
  }
  return runs
    .flatMap(([a, b]) =>
      b - a >= 2 ? [`${WEEKDAYS[a]}–${WEEKDAYS[b]}`] : a === b ? [WEEKDAYS[a]] : [WEEKDAYS[a], WEEKDAYS[b]],
    )
    .join(', ')
}

/** Suggested name for a shift type: "07-15", or "Sat 10-18" for a Saturday-only shift. */
export function suggestName(start: string, end: string, weekdays: number[]): string {
  const hours = `${start.slice(0, 2)}-${end.slice(0, 2)}`
  return weekdays.length === 1 && weekdays[0] >= 5 ? `${WEEKDAYS[weekdays[0]]} ${hours}` : hours
}

/** Person-hours a day needs: the sum of its hourly minimums. */
export const dayNeed = (slots: Slot[] = []) => slots.reduce((sum, slot) => sum + slot.minStaff, 0)

export const weekNeed = (curve: Curve) =>
  Object.values(curve).reduce((sum, slots) => sum + dayNeed(slots), 0)

/** Person-hours the active trainers give in a normal week (contract hours × days). */
export const weekCapacity = (employees: Employee[]) =>
  employees
    .filter((e) => e.active !== false)
    .reduce((sum, e) => sum + e.contractHours * (e.daysPerWeek ?? 5), 0)

/** Opening hours of a day as [open, close) whole hours, or null when closed. */
export function openRange(slots: Slot[] = []): [number, number] | null {
  if (!slots.length) return null
  const hours = slots.map((slot) => slot.hour)
  return [Math.min(...hours), Math.max(...hours) + 1]
}

/**
 * Change a day's opening hours: keep the hours still open, add new ones with the
 * nearest existing minimum (normal priority), drop the rest.
 */
export function reshapeDay(slots: Slot[], open: number, close: number): Slot[] {
  const byHour = new Map(slots.map((slot) => [slot.hour, slot]))
  const sorted = [...slots].sort((a, b) => a.hour - b.hour)
  const out: Slot[] = []
  for (let hour = open; hour < close; hour++) {
    const existing = byHour.get(hour)
    if (existing) {
      out.push(existing)
      continue
    }
    const nearest = sorted.reduce<Slot | undefined>(
      (best, slot) =>
        !best || Math.abs(slot.hour - hour) < Math.abs(best.hour - hour) ? slot : best,
      undefined,
    )
    out.push({ hour, minStaff: nearest?.minStaff ?? 1, priority: 'normal' })
  }
  return out
}

/** Hours of a shift on a day that fall outside that day's opening hours. */
export function outsideOpening(st: ShiftType, curve: Curve): number[] {
  return st.weekdays.filter((day) => {
    const range = openRange(curve[String(day)])
    if (!range) return true
    return minutesOf(st.start) < range[0] * 60 || minutesOf(st.end) > range[1] * 60
  })
}
