import type { ReactNode } from 'react'
import { errorMessage } from '../../api/queries'
import { Link } from 'react-router'
import type { GenerateRequest, Job, PlanVersion, PublicHoliday } from '../../api/types.gen'
import { monthName, shortDate } from '../../lib/format'
import { dayName, type Skipped } from '../../lib/lastWeek'
import { addDays } from '../../lib/roster'
import { Notice, Spinner } from '../../ui'
import s from './roster.module.css'

export interface Finished extends Job {
  month: string
  request: GenerateRequest | null
}

export interface Copied {
  month: string
  week: string
  count: number
  skipped: Skipped[]
  /** Public holidays in the week that the gym is still open on. */
  holidays: PublicHoliday[]
}

const span = (weeks: string[] | null | undefined, month: string) =>
  !weeks?.length
    ? monthName(month)
    : weeks.length === 1
      ? `the week of ${shortDate(weeks[0])}`
      : `${weeks.length} weeks`

const capital = (text: string) => text[0].toUpperCase() + text.slice(1)

/** Planning progress and its outcome, the same on the Month and the Week page. */
export function JobNotices({
  month,
  generation,
  done,
  plan,
  actions,
}: {
  month: string
  generation: { busy: boolean; status: string | null; weeks: string[] | null; error: unknown }
  done: Finished | null
  plan: PlanVersion | undefined
  /** Buttons or links under the success message, e.g. "Open the week". */
  actions?: ReactNode
}) {
  const weeks = done?.request?.weeks
  const fresh = plan && done && plan.version === done.planVersion ? plan : undefined
  const notes = fresh?.result?.explanations ?? []
  const lastWeekNote = notes.find((e) => e.startsWith('Started from'))
  const replanNote = notes.find((e) => e.startsWith('Re-planned'))
  const requestNote = notes.find((e) => /change requests? (is|are) met/.test(e))
  return (
    <>
      {generation.busy && (
        <Notice tone="info">
          <Spinner
            label={
              generation.status === 'running'
                ? `Planning ${span(generation.weeks, month)}… This usually takes a few seconds.`
                : 'Waiting for the planner…'
            }
          />
        </Notice>
      )}
      {generation.error !== null && (
        <Notice tone="error" title="Couldn’t start the planner.">
          {errorMessage(generation.error)}
        </Notice>
      )}
      {done?.status === 'failed' && (
        <Notice tone="error" title="The planner couldn’t make a plan.">
          {done.error}
        </Notice>
      )}
      {done?.status === 'succeeded' && (
        <Notice
          tone="success"
          title={
            done.kind === 'replan'
              ? `Version ${done.planVersion} is ready.`
              : `${capital(span(weeks, month))} ${(weeks?.length ?? 1) > 1 ? 'are' : 'is'} ${replanNote ? 're-planned' : 'planned'}.`
          }
        >
          {replanNote && (
            <>
              {replanNote
                .replace(/^Re-planned [^:]+: /, '')
                .replace(/^./, (c) => c.toUpperCase())}{' '}
            </>
          )}
          {requestNote && <>{requestNote} </>}
          {lastWeekNote && <>{lastWeekNote} </>}
          Check the warnings under the grid, then change anything you like.
          {actions && <div className={s.noticeActions}>{actions}</div>}
        </Notice>
      )}
    </>
  )
}

/** What "Copy last week" did, while the copy is still unsaved. */
export function CopyNotice({ copied }: { copied: Copied }) {
  const { week, count, skipped, holidays } = copied
  return (
    <Notice
      tone="info"
      title={`Copied the week of ${shortDate(addDays(week, -7))} into this week: ${count} ${count === 1 ? 'shift' : 'shifts'}.`}
    >
      Nothing is saved yet. Check the warnings, change what you need, then save it.
      {holidays.length > 0 && (
        <p className={s.holidayNote}>
          {holidays.map((h) => `${dayName(h.date)} (${h.name})`).join(' and ')}{' '}
          {holidays.length === 1 ? 'is a public holiday' : 'are public holidays'} and still{' '}
          {holidays.length === 1 ? 'has' : 'have'} last week’s shifts. If the gym closes or opens
          shorter hours, set it on <Link to="/shifts">Shifts &amp; staffing</Link>.
        </p>
      )}
      {skipped.length > 0 && (
        <>
          {' '}
          Left out because they no longer fit:
          <ul className={s.skipped}>
            {skipped.map((x) => (
              <li key={`${x.employeeId} ${x.date}`}>
                {x.name}, {dayName(x.date)}: {x.reason}
              </li>
            ))}
          </ul>
        </>
      )}
    </Notice>
  )
}
