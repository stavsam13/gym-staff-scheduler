import type { Violation } from '../../api/types.gen'
import { shortDate, WEEKDAYS } from '../../lib/format'
import { weekdayOf } from '../../lib/leave'
import { plannedWeeks } from '../../lib/lastWeek'
import { coverage, missingHours, mondayOf, slotsFor } from '../../lib/roster'
import { Button } from '../../ui'
import type { RosterData } from './plan'
import s from './roster.module.css'

const day = (iso: string) => `${WEEKDAYS[weekdayOf(iso)]} ${shortDate(iso)}`

/**
 * What the checker says about the plan on screen (FR-20, FR-23): rules broken first,
 * then what is worth a look, then the days below the minimum. Nothing here blocks.
 */
export function PlanWarnings({
  dates,
  data,
  assignments,
  violations,
  onShowCell,
  onShowDay,
  onFindCover,
  edited = false,
}: {
  dates: string[]
  data: RosterData
  assignments: RosterData['plan']['assignments']
  violations: Violation[] | undefined
  onShowCell?: (employeeId: string, date: string) => void
  onShowDay: (date: string) => void
  /** "Find someone" for a day below the minimum; left out where the plan can't change. */
  onFindCover?: (date: string) => void
  edited?: boolean
}) {
  const inView = new Set(dates)
  const shown = (violations ?? []).filter((v) => !v.date || inView.has(v.date))
  const hard = shown.filter((v) => v.severity === 'hard')
  // understaffing is listed day by day under "Below the minimum" already
  const other = shown.filter((v) => v.severity !== 'hard' && v.code !== 'UNDERSTAFFED')
  const planned = plannedWeeks(assignments)
  const anyPlanned = dates.some((d) => planned.has(mondayOf(d)))
  const short = dates
    .filter((d) => planned.has(mondayOf(d)))
    .map((d) => ({
      date: d,
      missing: missingHours(coverage(d, assignments, slotsFor(d, data.curve, data.overrides))),
    }))
    .filter((d) => d.missing > 0)
  // the planner's notes describe the saved version, not unsaved edits
  // and only make sense next to a plan: none for weeks not planned yet
  const notes = edited || !anyPlanned ? [] : (data.plan.result?.explanations ?? [])

  const list = (items: Violation[]) => (
    <ul className={s.warnList}>
      {items.map((v, i) => (
        <li key={`${v.code}-${v.employeeId}-${v.date}-${i}`}>
          <span>{v.message}</span>
          {onShowCell &&
            v.employeeId &&
            v.date &&
            data.employees.some((e) => e.id === v.employeeId) && (
              <Button variant="ghost" onClick={() => onShowCell(v.employeeId!, v.date!)}>
                Show
              </Button>
            )}
        </li>
      ))}
    </ul>
  )

  return (
    <section className={s.warnings} aria-labelledby="warnings-title">
      <h2 id="warnings-title">Warnings</h2>
      {!anyPlanned && <p className={s.dim}>Nothing planned yet.</p>}
      {anyPlanned && violations === undefined && <p className={s.dim}>Checking…</p>}
      {anyPlanned && violations !== undefined && !hard.length && !other.length && !short.length && (
        <p className={s.dim}>No rule is broken and every hour has its minimum.</p>
      )}
      {hard.length > 0 && (
        <>
          <h3>Breaks a rule ({hard.length})</h3>
          {list(hard)}
        </>
      )}
      {other.length > 0 && (
        <>
          <h3>Worth a look ({other.length})</h3>
          {list(other)}
        </>
      )}
      {short.length > 0 && (
        <>
          <h3>
            Below the minimum ({short.length} {short.length === 1 ? 'day' : 'days'})
          </h3>
          <ul className={s.shortList}>
            {short.map((d) => (
              <li key={d.date}>
                <button type="button" className={s.linkButton} onClick={() => onShowDay(d.date)}>
                  {day(d.date)}
                </button>{' '}
                <span className={s.missing}>
                  {d.missing} trainer-{d.missing === 1 ? 'hour' : 'hours'} short
                </span>
                {onFindCover && (
                  <Button
                    variant="ghost"
                    aria-label={`Find someone for ${day(d.date)}`}
                    onClick={() => onFindCover(d.date)}
                  >
                    Find someone
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {notes.length > 0 && (
        <>
          <h3>From the planner</h3>
          <ul className={s.notes}>
            {notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}
