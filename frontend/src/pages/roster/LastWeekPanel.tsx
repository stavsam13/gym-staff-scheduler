import type { Assignment, Employee } from '../../api/types.gen'
import { shortDate } from '../../lib/format'
import { dayName, differencesFromLastWeek, type WeekDifference } from '../../lib/lastWeek'
import { addDays, CELL, shiftLabel } from '../../lib/roster'
import { Button } from '../../ui'
import s from './roster.module.css'

const cell = (label: string | null) => {
  if (!label) return CELL.off
  const [start, end] = label.split('-')
  return shiftLabel(start, end)
}

/**
 * FR-22a: what this week does differently from the week before, trainer by trainer,
 * the way the manager reads his sheet against last week's.
 */
export function LastWeekPanel({
  monday,
  assignments,
  reference,
  employees,
  onClose,
}: {
  monday: string
  assignments: Assignment[]
  reference: Assignment[]
  employees: Employee[]
  onClose: () => void
}) {
  const before = addDays(monday, -7)
  const list = differencesFromLastWeek(assignments, reference, monday)
  const names = new Map(employees.map((e) => [e.id, e.name]))
  const byPerson = new Map<string, WeekDifference[]>()
  for (const d of list) {
    const name = names.get(d.employeeId) ?? 'Former trainer'
    byPerson.set(name, [...(byPerson.get(name) ?? []), d])
  }
  const title = 'Different from last week'

  return (
    <section className={s.changes} aria-label={title}>
      <div className={s.dayBar}>
        <div>
          <h2>{title}</h2>
          <p>
            {list.length === 0
              ? `Every trainer has the same shifts as in the week of ${shortDate(before)}.`
              : `Compared with the week of ${shortDate(before)}: ${list.length} ${list.length === 1 ? 'day' : 'days'} for ${byPerson.size} ${byPerson.size === 1 ? 'trainer' : 'trainers'}, outlined in the grid.`}
          </p>
        </div>
        <Button variant="ghost" onClick={onClose}>
          Close
        </Button>
      </div>
      {byPerson.size > 0 && (
        <ul className={s.changeList}>
          {[...byPerson].map(([name, days]) => (
            <li key={name}>
              <strong>{name}</strong>
              <span>
                {days
                  .map((d) => `${dayName(d.date)}: ${cell(d.before)} → ${cell(d.after)}`)
                  .join(' · ')}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
