import type { Employee } from '../../api/types.gen'
import { hour, longDate } from '../../lib/format'
import { coverage, missingHours, slotsFor } from '../../lib/roster'
import { Button } from '../../ui'
import type { RosterData } from './plan'
import s from './roster.module.css'

/** One day hour by hour: the minimum, who is on duty, and where it falls short (FR-25). */
export function DayCoverage({
  date,
  data,
  onClose,
  onFindCover,
}: {
  date: string
  data: RosterData
  onClose: () => void
  /** "Who can cover?" for the short hours (FR-21). */
  onFindCover?: () => void
}) {
  const slots = slotsFor(date, data.curve, data.overrides)
  const hours = coverage(date, data.plan.assignments, slots)
  const names = new Map(data.employees.map((e: Employee) => [e.id, e.name]))
  const missing = missingHours(hours)
  const title = `${longDate(new Date(`${date}T12:00:00`))} hour by hour`

  return (
    <section className={s.day} aria-label={title}>
      <div className={s.dayBar}>
        <div>
          <h2>{title}</h2>
          <p>
            {!slots.length
              ? 'The gym is closed.'
              : missing
                ? `${missing} trainer-${missing === 1 ? 'hour' : 'hours'} short of the minimum.`
                : 'Every hour has its minimum.'}
          </p>
        </div>
        <span className={s.saveActions}>
          {missing > 0 && onFindCover && (
            <Button variant="secondary" onClick={onFindCover}>
              Find someone
            </Button>
          )}
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
        </span>
      </div>
      {slots.length > 0 && (
        <div className={s.dayWrap}>
          <table className={s.dayTable}>
            <thead>
              <tr>
                <th scope="col">Hour</th>
                <th scope="col">Minimum</th>
                <th scope="col">On duty</th>
                <th scope="col">Who</th>
              </tr>
            </thead>
            <tbody>
              {hours.map((h) => {
                const short = h.onDuty.length < h.required
                return (
                  <tr key={h.hour} className={short ? s.shortRow : undefined}>
                    <th scope="row">
                      {hour(h.hour)}–{hour(h.hour + 1)}
                      {h.priority === 'peak' && <span className={s.peak}>peak</span>}
                    </th>
                    <td>{h.required}</td>
                    <td>
                      {h.onDuty.length}
                      {short && (
                        <span className={s.missing}> ({h.onDuty.length - h.required})</span>
                      )}
                    </td>
                    <td className={s.who}>
                      {h.onDuty.map((id) => names.get(id) ?? id).join(', ') || '—'}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
