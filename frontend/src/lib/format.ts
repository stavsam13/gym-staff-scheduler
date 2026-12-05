import type { Employee, Slot } from '../api/types.gen'

export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const
export const WEEKDAYS_LONG = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
] as const

const pad = (n: number) => String(n).padStart(2, '0')

/** 2027-02-01 -> "01/02" (dd/mm, as the manager writes dates). */
export function shortDate(iso: string): string {
  const [, month, day] = iso.split('-')
  return `${day}/${month}`
}

/** A local date as YYYY-MM-DD, without time-zone surprises. */
export function isoDate(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** "Monday 01/02/2027". */
export function longDate(date: Date): string {
  const weekday = WEEKDAYS_LONG[(date.getDay() + 6) % 7]
  return `${weekday} ${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`
}

export const hour = (h: number) => `${pad(h)}:00`

/** Opening hours from the staffing curve: "Mon–Fri 07:00–23:00 · Sat 10:00–18:00 · Sun closed". */
export function openingHours(curve: Record<string, Slot[]>): string[] {
  const spans = WEEKDAYS.map((_, day) => {
    const hours = (curve[String(day)] ?? []).map((slot) => slot.hour)
    return hours.length ? `${hour(Math.min(...hours))}–${hour(Math.max(...hours) + 1)}` : 'closed'
  })
  const groups: { from: number; to: number; span: string }[] = []
  spans.forEach((span, day) => {
    const last = groups.at(-1)
    if (last && last.span === span) last.to = day
    else groups.push({ from: day, to: day, span })
  })
  return groups.map(({ from, to, span }) => {
    const days = from === to ? WEEKDAYS[from] : `${WEEKDAYS[from]}–${WEEKDAYS[to]}`
    return `${days} ${span}`
  })
}

/** "11 × 8h, 2 × 7h, 2 × 6h" for the active trainers. */
export function contractMix(employees: Employee[]): string {
  const counts = new Map<number, number>()
  for (const e of employees) {
    if (e.active === false) continue
    counts.set(e.contractHours, (counts.get(e.contractHours) ?? 0) + 1)
  }
  return [...counts.entries()]
    .sort(([a], [b]) => b - a)
    .map(([hours, n]) => `${n} × ${hours}h`)
    .join(', ')
}

/** The planning month a day belongs to: the month of its week's Monday (D21). */
export function planningMonth(date: Date): string {
  const monday = new Date(date)
  monday.setDate(date.getDate() - ((date.getDay() + 6) % 7))
  return `${monday.getFullYear()}-${pad(monday.getMonth() + 1)}`
}

/** "2027-02" -> "February 2027". */
export function monthName(month: string): string {
  const [year, m] = month.split('-').map(Number)
  const name = new Date(year, m - 1, 1).toLocaleString('en-GB', { month: 'long' })
  return `${name} ${year}`
}
