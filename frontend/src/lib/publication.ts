/**
 * A published week (FR-27, FR-28) as the team sees it: name × day, each cell a shift,
 * ΡΕΠΟ, ΑΔΕΙΑ or AWAY. The picture, the print view and "what changed" all use this.
 */
import type { Assignment, AssignmentChange, Publication } from '../api/types.gen'
import { shortDate, WEEKDAYS } from './format'
import { weekdayOf } from './leave'
import { CELL, shiftLabel } from './roster'

export type CellKind = 'shift' | 'off' | 'leave' | 'away'

export interface RosterCell {
  kind: CellKind
  text: string
  /** Different from the version shared before. */
  changed: boolean
}

export interface RosterRow {
  employeeId: string
  name: string
  cells: RosterCell[]
}

const key = (employeeId: string, date: string) => `${employeeId} ${date}`

/** The rows of a publication, in the order of the team list. */
export function rosterRows(pub: Publication): RosterRow[] {
  const shifts = new Map(pub.assignments.map((a) => [key(a.employeeId, a.date), a]))
  const changed = new Set((pub.changesSincePrevious ?? []).map((c) => key(c.employeeId, c.date)))
  return Object.entries(pub.names).map(([employeeId, name]) => ({
    employeeId,
    name,
    cells: pub.dates.map((date): RosterCell => {
      const a = shifts.get(key(employeeId, date))
      const was = changed.has(key(employeeId, date))
      if (a) return { kind: 'shift', text: shiftLabel(a.start, a.end), changed: was }
      if (pub.leave?.[employeeId]?.includes(date))
        return { kind: 'leave', text: CELL.leave, changed: was }
      if (pub.away?.[employeeId]?.includes(date))
        return { kind: 'away', text: CELL.away, changed: was }
      return { kind: 'off', text: CELL.off, changed: was }
    }),
  }))
}

/** "07/12–12/12/2026" */
export const weekTitle = (dates: string[]) =>
  `${shortDate(dates[0])}–${shortDate(dates.at(-1)!)}/${dates[0].slice(0, 4)}`

/** "Mon 07/12" */
export const dayHeading = (date: string) => `${WEEKDAYS[weekdayOf(date)]} ${shortDate(date)}`

/** "06/12 at 09:14" in local time. */
export function publishedWhen(pub: Publication): string {
  const t = new Date(pub.publishedAt)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(t.getDate())}/${pad(t.getMonth() + 1)} at ${pad(t.getHours())}:${pad(t.getMinutes())}`
}

/** The plan's changes in the week since ``pub`` was shared (none: the team has the latest). */
export function unshared(pub: Publication, assignments: Assignment[]): AssignmentChange[] {
  const label = (list: Assignment[]) =>
    new Map(
      list.filter((a) => pub.dates.includes(a.date)).map((a) => [key(a.employeeId, a.date), a]),
    )
  const [old, now] = [label(pub.assignments), label(assignments)]
  const name = (id: string) => pub.names[id] ?? id
  const text = (a?: Assignment) => (a ? `${a.start}-${a.end}` : null)
  return [...new Set([...old.keys(), ...now.keys()])]
    .filter((k) => text(old.get(k)) !== text(now.get(k)))
    .map((k) => {
      const [employeeId, date] = k.split(' ')
      return {
        employeeId,
        date,
        name: name(employeeId),
        before: text(old.get(k)),
        after: text(now.get(k)),
      }
    })
    .sort((a, b) => a.name.localeCompare(b.name) || a.date.localeCompare(b.date))
}

/** Changes grouped by person: who to tell, and what. */
export function byPerson(changes: AssignmentChange[]) {
  const out = new Map<string, { name: string; changes: AssignmentChange[] }>()
  for (const c of changes) {
    const entry = out.get(c.employeeId) ?? { name: c.name, changes: [] }
    entry.changes.push(c)
    out.set(c.employeeId, entry)
  }
  return [...out.values()]
}

const cellText = (label: string | null | undefined) => {
  if (!label) return CELL.off
  const [start, end] = label.split('-')
  return shiftLabel(start, end)
}

/** "Wed 09/12 07–15 → ΡΕΠΟ" */
export const changeText = (c: AssignmentChange) =>
  `${dayHeading(c.date)} ${cellText(c.before)} → ${cellText(c.after)}`

/** File names: roster-2026-12-07-v2.png */
export const fileName = (pub: Publication, ext: 'png' | 'csv') =>
  `roster-${pub.weekStart}-v${pub.version}.${ext}`
