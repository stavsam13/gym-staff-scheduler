import type { AssignmentChange } from '../../api/types.gen'
import { shortDate, WEEKDAYS } from '../../lib/format'
import { weekdayOf } from '../../lib/leave'
import { CELL, shiftLabel } from '../../lib/roster'
import { Button, QueryState } from '../../ui'
import { useDiff, type Compare } from './useDiff'
import s from './roster.module.css'

const cell = (label: string | null) => {
  if (!label) return CELL.off
  const [start, end] = label.split('-')
  return shiftLabel(start, end)
}

/** What changed between two versions, person by person (FR-22). */
export function ChangesPanel({
  month,
  compare,
  dates,
  onClose,
}: {
  month: string
  compare: Compare
  dates: string[]
  onClose: () => void
}) {
  const diff = useDiff(month, compare)
  const inView = new Set(dates)
  const changes = (diff.data?.changes ?? []).filter((c) => inView.has(c.date))
  const byPerson = new Map<string, AssignmentChange[]>()
  for (const c of changes) byPerson.set(c.name, [...(byPerson.get(c.name) ?? []), c])
  const title = compare.title ?? `What changed from version ${compare.from} to ${compare.to}`

  return (
    <section className={s.changes} aria-label={title}>
      <div className={s.dayBar}>
        <div>
          <h2>{title}</h2>
          {diff.data && (
            <p>
              {changes.length === 0
                ? 'Nothing changed on these days.'
                : `${changes.length} ${changes.length === 1 ? 'shift' : 'shifts'} for ${byPerson.size} ${byPerson.size === 1 ? 'trainer' : 'trainers'}, outlined in the grid.`}
            </p>
          )}
        </div>
        <Button variant="ghost" onClick={onClose}>
          Close
        </Button>
      </div>
      <QueryState isPending={diff.isPending} error={diff.error} />
      {byPerson.size > 0 && (
        <ul className={s.changeList}>
          {[...byPerson].map(([name, list]) => (
            <li key={name}>
              <strong>{name}</strong>
              <span>
                {list
                  .map(
                    (c) =>
                      `${WEEKDAYS[weekdayOf(c.date)]} ${shortDate(c.date)} ${cell(c.before)} → ${cell(c.after)}`,
                  )
                  .join(' · ')}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
