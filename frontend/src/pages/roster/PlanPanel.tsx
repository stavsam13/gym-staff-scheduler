import { useState, type ReactNode } from 'react'
import type { Assignment, GenerateRequest } from '../../api/types.gen'
import { monthName, shortDate } from '../../lib/format'
import { plannedWeeks } from '../../lib/lastWeek'
import { addDays, currentWeek, mondaysOf } from '../../lib/roster'
import { Button, Card } from '../../ui'
import { useWeekBefore } from './useWeekBefore'
import s from './roster.module.css'

type Mode = 'week' | 'rest'
type Start = 'last' | 'fresh'

/** Big radio choices: a title and one line saying what happens. */
function Choices<T extends string>({
  legend,
  name,
  value,
  onChange,
  options,
}: {
  legend: string
  name: string
  value: T
  onChange: (value: T) => void
  options: { id: T; title: ReactNode; hint: ReactNode; disabled?: boolean }[]
}) {
  return (
    <fieldset className={s.choices}>
      <legend>{legend}</legend>
      {options.map((o) => (
        <label
          key={o.id}
          className={[s.choice, value === o.id && s.chosen, o.disabled && s.disabled]
            .filter(Boolean)
            .join(' ')}
        >
          <input
            type="radio"
            name={name}
            value={o.id}
            checked={value === o.id}
            disabled={o.disabled}
            onChange={() => onChange(o.id)}
          />
          <span>
            <strong>{o.title}</strong>
            <span className={s.choiceHint}>{o.hint}</span>
          </span>
        </label>
      ))}
    </fieldset>
  )
}

/**
 * FR-22a: plan one week or every week not planned yet, starting from last week or from
 * scratch, or copy last week as it is. The Month page offers the weeks; the Week page
 * fixes ``week`` to the one on screen.
 */
export function PlanPanel({
  month,
  assignments,
  published,
  today,
  baseVersion,
  week: fixedWeek,
  busy,
  onPlan,
  onCopy,
  onClose,
}: {
  month: string
  assignments: Assignment[]
  published: Map<string, unknown>
  today: string
  /** The version the job builds on, or null when the month has no plan yet. */
  baseVersion: number | null
  week?: string
  busy: boolean
  onPlan: (request: GenerateRequest) => void
  onCopy: (week: string, reference: Assignment[]) => void
  onClose?: () => void
}) {
  const planned = plannedWeeks(assignments)
  const open = mondaysOf(month).filter((w) => !planned.has(w) && !published.has(w))
  const upcoming = open.find((w) => w >= currentWeek(today)) ?? open[0]
  const [mode, setMode] = useState<Mode>('week')
  const [chosen, setChosen] = useState<string | undefined>(fixedWeek ?? upcoming)
  const week = fixedWeek ?? (chosen && open.includes(chosen) ? chosen : upcoming)
  const first = mode === 'rest' || !week ? open[0] : week
  const reference = useWeekBefore(month, first ?? week ?? mondaysOf(month)[0], assignments)
  const hasReference = (reference.shifts?.length ?? 0) > 0
  const [start, setStart] = useState<Start | null>(null)
  const from: Start = start ?? (hasReference ? 'last' : 'fresh')
  if (!week || !first) return null

  const nothingPlanned = planned.size === 0
  const weeks: [string, ...string[]] = mode === 'rest' ? [open[0], ...open.slice(1)] : [week]
  const action =
    mode === 'week'
      ? `Plan the week of ${shortDate(week)}`
      : nothingPlanned && open.length === mondaysOf(month).length
        ? `Plan all of ${monthName(month)}`
        : `Plan ${open.length} weeks`
  const lastWeek = `the week of ${shortDate(reference.monday)}`
  // the whole month the first time: no "only these weeks", so nothing is kept
  const wholeMonth = mode === 'rest' && open.length === mondaysOf(month).length && !baseVersion
  const request: GenerateRequest = {
    ...(baseVersion ? { baseVersion } : {}),
    ...(wholeMonth ? {} : { weeks }),
    followLastWeek: from === 'last',
  }

  return (
    <Card className={s.planPanel}>
      <form
        aria-label="Plan"
        onSubmit={(e) => {
          e.preventDefault()
          onPlan(request)
        }}
      >
        <div className={s.planHead}>
          <div>
            <h2>{fixedWeek ? 'Plan this week' : 'Plan the next weeks'}</h2>
            <p className={s.sub}>
              The planner follows the rules, leave and minimum staffing. Weeks already planned stay
              as they are, and you can change anything afterwards.
            </p>
          </div>
        </div>

        {!fixedWeek && open.length > 1 && (
          <Choices<Mode>
            legend="What to plan"
            name="mode"
            value={mode}
            onChange={setMode}
            options={[
              {
                id: 'week',
                title: (
                  <>
                    One week:{' '}
                    <select
                      aria-label="Week"
                      className={s.inlineSelect}
                      value={week}
                      onChange={(e) => (setChosen(e.target.value), setMode('week'))}
                      onClick={(e) => e.stopPropagation()}
                    >
                      {open.map((w) => (
                        <option key={w} value={w}>
                          {shortDate(w)}–{shortDate(addDays(w, 5))}
                        </option>
                      ))}
                    </select>
                  </>
                ),
                hint: 'Plan, check and publish one week at a time.',
              },
              {
                id: 'rest',
                title: nothingPlanned
                  ? `The whole month (${open.length} weeks)`
                  : `All ${open.length} weeks not planned yet`,
                hint: `${shortDate(open[0])}–${shortDate(addDays(open.at(-1)!, 5))} in one go.`,
              },
            ]}
          />
        )}

        <Choices<Start>
          legend="Start from"
          name="start"
          value={from}
          onChange={setStart}
          options={[
            {
              id: 'last',
              title: 'Last week’s shifts',
              disabled: !hasReference,
              hint:
                reference.shifts === undefined
                  ? 'Looking for last week…'
                  : hasReference
                    ? `Everyone keeps their shift from ${lastWeek} on the same weekday, unless leave or the rules say otherwise.`
                    : `${lastWeek[0].toUpperCase()}${lastWeek.slice(1)} has no shifts to start from.`,
            },
            {
              id: 'fresh',
              title: 'A fresh plan',
              hint: 'The planner decides everything from the rules and the minimum staffing.',
            },
          ]}
        />

        <div className={s.planActions}>
          <Button type="submit" disabled={busy}>
            {action}
          </Button>
          {mode === 'week' && hasReference && (
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => onCopy(week, reference.shifts!)}
            >
              Copy last week as it is
            </Button>
          )}
          {onClose && (
            <Button variant="ghost" onClick={onClose}>
              Not now
            </Button>
          )}
        </div>
        {mode === 'week' && hasReference && (
          <p className={s.hintLine}>
            <strong>Copy last week</strong> puts {lastWeek}’s shifts into this week without the
            planner. You check the warnings and save it yourself.
          </p>
        )}
      </form>
    </Card>
  )
}
