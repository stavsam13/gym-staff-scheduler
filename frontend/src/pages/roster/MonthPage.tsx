import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { errorMessage } from '../../api/queries'
import type { Job } from '../../api/types.gen'
import { isoDate, monthName, shortDate, WEEKDAYS } from '../../lib/format'
import { addMonths, weekdayOf } from '../../lib/leave'
import { addDays, currentWeek, mondayOf, planningDates } from '../../lib/roster'
import { Button, Card, Notice, PageHeader, QueryState, Spinner } from '../../ui'
import { FormActions, SelectField } from '../../ui/forms'
import type { Compare } from './useDiff'
import { latestPublications, versionLine } from './plan'
import { PlanWorkspace } from './PlanWorkspace'
import { useGeneration } from './useGeneration'
import { usePlanEditor } from './usePlanEditor'
import { useRoster } from './useRoster'
import s from './roster.module.css'

/** FR-25: the planning month on the laptop, every trainer and every day. */
export function MonthPage({ today: fixedToday }: { today?: string }) {
  const [today] = useState(() => fixedToday ?? isoDate(new Date()))
  const [params, setParams] = useSearchParams()
  const thisMonth = currentWeek(today).slice(0, 7)
  const month = /^\d{4}-\d{2}$/.test(params.get('month') ?? '') ? params.get('month')! : thisMonth
  const dates = planningDates(month)
  const roster = useRoster(month, dates[0], dates.at(-1)!)
  const plan = roster.data?.plan ?? (roster.data === null ? null : undefined)
  const editor = usePlanEditor(month, plan)
  const selected = dates.includes(params.get('day') ?? '') ? params.get('day') : null
  const [compare, setCompare] = useState<(Compare & { month: string }) | null>(null)
  const [replanning, setReplanning] = useState(false)
  const [finished, setFinished] = useState<(Job & { month: string }) | null>(null)
  const generation = useGeneration(month, (job, base) => {
    setFinished({ ...job, month })
    if (job.status === 'succeeded' && base !== null && job.planVersion)
      setCompare({ month, from: base, to: job.planVersion })
  })
  const staffed = roster.employees?.some((e) => e.active !== false) ?? false
  const done = finished?.month === month ? finished : null
  const shownCompare = compare?.month === month ? compare : null

  const go = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) next.delete(k)
      else next.set(k, v)
    }
    setParams(next, { replace: true })
  }
  const blocked = editor.dirty || generation.busy

  return (
    <>
      <PageHeader
        title="Month"
        description="The whole planning month: every trainer, every day, and whether each day has enough people."
        actions={
          plan === null && staffed ? (
            <Button disabled={generation.busy} onClick={() => generation.generate()}>
              Generate plan
            </Button>
          ) : plan ? (
            <Button
              variant="secondary"
              disabled={blocked || replanning}
              title={editor.dirty ? 'Save or discard your changes first' : undefined}
              onClick={() => (setFinished(null), setReplanning(true))}
            >
              Re-plan…
            </Button>
          ) : null
        }
      />
      <div className={s.bar}>
        <div>
          <h2>{monthName(month)}</h2>
          <p className={s.sub}>
            {dates.length / 6} weeks, {shortDate(dates[0])}–{shortDate(dates.at(-1)!)}
            {plan && ` · ${versionLine(plan)}`}
          </p>
        </div>
        <div className={s.nav}>
          <Button
            variant="secondary"
            aria-label="Previous month"
            onClick={() => go({ month: addMonths(month, -1), day: null })}
          >
            ‹
          </Button>
          {month !== thisMonth && (
            <Button variant="ghost" onClick={() => go({ month: null, day: null })}>
              This month
            </Button>
          )}
          <Button
            variant="secondary"
            aria-label="Next month"
            onClick={() => go({ month: addMonths(month, 1), day: null })}
          >
            ›
          </Button>
        </div>
      </div>

      {replanning && plan && (
        <ReplanForm
          dates={dates}
          today={today}
          published={latestPublications(roster.data!.publications)}
          busy={generation.busy}
          onCancel={() => setReplanning(false)}
          onReplan={(fromDate) => {
            setReplanning(false)
            setCompare(null)
            void generation.replan(plan.version, fromDate)
          }}
        />
      )}
      {generation.busy && (
        <Notice tone="info">
          <Spinner
            label={
              generation.status === 'running'
                ? `Planning ${monthName(month)}… This usually takes a few seconds.`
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
      {done?.status === 'succeeded' && !shownCompare && (
        <Notice tone="success" title={`Version ${done.planVersion} is ready.`}>
          Check the warnings under the grid, then edit anything you like.
        </Notice>
      )}

      {roster.data === undefined && <QueryState isPending={!roster.error} error={roster.error} />}
      {roster.data === null && !generation.busy && (
        <Notice title={`There is no plan for ${monthName(month)} yet.`}>
          {staffed ? (
            'Generate one: it takes a few seconds, and you can change anything afterwards.'
          ) : (
            <>
              Add your trainers first, on the <Link to="/employees">Employees</Link> page.
            </>
          )}
        </Notice>
      )}
      {roster.data && (
        <PlanWorkspace
          month={month}
          caption={`Roster for ${monthName(month)}`}
          dates={dates}
          data={roster.data}
          today={today}
          editor={editor}
          selectedDay={selected}
          onSelectDay={(day) => go({ day })}
          compare={shownCompare}
          onCompare={(c) => setCompare(c && { ...c, month })}
        />
      )}
    </>
  )
}

/** FR-22: pick the day to re-plan from; what comes before it stays as it is. */
function ReplanForm({
  dates,
  today,
  published,
  busy,
  onCancel,
  onReplan,
}: {
  dates: string[]
  today: string
  published: Map<string, unknown>
  busy: boolean
  onCancel: () => void
  onReplan: (fromDate: string) => void
}) {
  const tomorrow = addDays(today, 1)
  const [from, setFrom] = useState(
    dates.find((d) => d >= tomorrow && !published.has(mondayOf(d))) ??
      dates.find((d) => !published.has(mondayOf(d))) ??
      dates[0],
  )
  return (
    <Card className={s.replan}>
      <form
        aria-label="Re-plan"
        onSubmit={(e) => {
          e.preventDefault()
          onReplan(from)
        }}
      >
        <h2>Re-plan the month</h2>
        <p className={s.sub}>
          Days before the one you pick stay exactly as they are, and so do published weeks and
          locked shifts. From that day on, the planner fills the plan again with today’s trainers,
          leave and limitations, changing as little as it can.
        </p>
        <SelectField label="Re-plan from" value={from} onChange={(e) => setFrom(e.target.value)}>
          {dates.map((d) => (
            <option key={d} value={d}>
              {WEEKDAYS[weekdayOf(d)]} {shortDate(d)}
              {published.has(mondayOf(d)) ? ' (published, stays)' : ''}
            </option>
          ))}
        </SelectField>
        <FormActions>
          <Button type="submit" disabled={busy}>
            Re-plan from {shortDate(from)}
          </Button>
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        </FormActions>
      </form>
    </Card>
  )
}
