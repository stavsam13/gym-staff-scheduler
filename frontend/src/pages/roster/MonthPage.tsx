import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import type { Publication } from '../../api/types.gen'
import { isoDate, monthName, shortDate, WEEKDAYS } from '../../lib/format'
import { plannedWeeks } from '../../lib/lastWeek'
import { addMonths, weekdayOf } from '../../lib/leave'
import { addDays, currentWeek, mondayOf, mondaysOf, planningDates } from '../../lib/roster'
import { Button, ButtonLink, Card, Notice, PageHeader, QueryState } from '../../ui'
import { FormActions, SelectField } from '../../ui/forms'
import type { Compare } from './useDiff'
import { latestPublications, versionLine } from './plan'
import { CopyNotice, JobNotices, type Finished } from './PlanNotices'
import { PlanPanel } from './PlanPanel'
import { PlanWorkspace } from './PlanWorkspace'
import { useCopyWeek } from './useCopyWeek'
import { useGeneration } from './useGeneration'
import { usePlanEditor } from './usePlanEditor'
import { useRoster } from './useRoster'
import s from './roster.module.css'

/** FR-25: the planning month on the laptop, every trainer and every day. */
export function MonthPage({ today: fixedToday }: { today?: string }) {
  const [today] = useState(() => fixedToday ?? isoDate(new Date()))
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const thisMonth = currentWeek(today).slice(0, 7)
  const month = /^\d{4}-\d{2}$/.test(params.get('month') ?? '') ? params.get('month')! : thisMonth
  const dates = planningDates(month)
  // the first week still to come: the one to check and publish first
  const firstWeek = dates.find((d) => d >= currentWeek(today)) ?? dates[0]
  const roster = useRoster(month, dates[0], dates.at(-1)!)
  const data = roster.data
  const plan = data?.plan
  const editor = usePlanEditor(month, plan)
  const copying = useCopyWeek(month, editor, data)
  const selected = dates.includes(params.get('day') ?? '') ? params.get('day') : null
  const [compare, setCompare] = useState<(Compare & { month: string }) | null>(null)
  const [replanning, setReplanning] = useState(false)
  const [hidden, setHidden] = useState<string | null>(null)
  const [finished, setFinished] = useState<Finished | null>(null)
  const generation = useGeneration(month, (job, base, request) => {
    setFinished({ ...job, month, request })
    if (job.status === 'succeeded' && !request && base !== null && job.planVersion)
      setCompare({ month, from: base, to: job.planVersion })
  })
  const staffed = roster.employees?.some((e) => e.active !== false) ?? false
  const done = finished?.month === month ? finished : null
  const shownCompare = compare?.month === month ? compare : null
  const published = data ? latestPublications(data.publications) : new Map<string, Publication>()
  const planned = plannedWeeks(editor.assignments)
  const openWeeks = mondaysOf(month).filter((w) => !planned.has(w) && !published.has(w))
  const canPlan = Boolean(data) && staffed && openWeeks.length > 0
  const panelOpen = canPlan && hidden !== month && !replanning && !generation.busy && !editor.dirty

  const go = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) next.delete(k)
      else next.set(k, v)
    }
    setParams(next, { replace: true })
  }
  const blocked = editor.dirty || generation.busy
  const plannedWeek = done?.request?.weeks?.length === 1 ? done.request.weeks[0] : null

  return (
    <>
      <PageHeader
        compact
        title="Month"
        description="The whole month at a glance. Click a shift or a week to change it on its week."
        actions={
          <>
            {canPlan && !panelOpen && (
              <Button
                disabled={blocked || replanning}
                title={editor.dirty ? 'Save or discard your changes first' : undefined}
                onClick={() => (setHidden(null), setReplanning(false))}
              >
                Plan…
              </Button>
            )}
            {roster.hasPlan && (
              <Button
                variant="secondary"
                disabled={blocked || replanning}
                title={editor.dirty ? 'Save or discard your changes first' : undefined}
                onClick={() => (setFinished(null), setReplanning(true))}
              >
                Re-plan…
              </Button>
            )}
          </>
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

      {/* the setup ends here: say what the plan is and the one thing to do next */}
      {params.get('first') && data && (
        <Notice tone="success" title="Your first plan is ready">
          The planner filled {monthName(month)}. Check the next week, change what you like, then
          publish it to the team.{' '}
          <Link to={`/week?week=${firstWeek}`}>Open the week of {shortDate(firstWeek)}</Link>
        </Notice>
      )}
      <JobNotices
        month={month}
        generation={generation}
        done={done}
        plan={plan}
        actions={
          plannedWeek && (
            <ButtonLink variant="secondary" to={`/week?week=${plannedWeek}&compare=last`}>
              Open the week of {shortDate(plannedWeek)}
            </ButtonLink>
          )
        }
      />
      {copying.copied && <CopyNotice copied={copying.copied} />}
      {panelOpen && plan && (
        <PlanPanel
          key={month}
          month={month}
          assignments={editor.assignments}
          published={published}
          today={today}
          baseVersion={roster.hasPlan ? plan.version : null}
          busy={generation.busy}
          onPlan={(request) => {
            setFinished(null)
            setCompare(null)
            void generation.generate(request)
          }}
          onCopy={(week, reference) => {
            setFinished(null)
            copying.copy(week, reference)
          }}
          onClose={() => setHidden(month)}
        />
      )}
      {replanning && plan && (
        <ReplanForm
          dates={dates}
          today={today}
          published={published}
          busy={generation.busy}
          onCancel={() => setReplanning(false)}
          onReplan={(fromDate) => {
            setReplanning(false)
            setCompare(null)
            void generation.replan(plan.version, fromDate)
          }}
        />
      )}

      {data === undefined && <QueryState isPending={!roster.error} error={roster.error} />}
      {data && !staffed && (
        <Notice title={`There is no plan for ${monthName(month)} yet.`}>
          Start with your trainers: <Link to="/setup">continue the setup</Link>, it takes a few
          minutes.
        </Notice>
      )}
      {data && (
        <PlanWorkspace
          month={month}
          caption={`Roster for ${monthName(month)}`}
          dates={dates}
          data={data}
          today={today}
          editor={editor}
          selectedDay={selected}
          onSelectDay={(day) => go({ day })}
          compare={shownCompare}
          onCompare={(c) => setCompare(c && { ...c, month })}
          onOpenCell={(c) =>
            navigate(`/week?week=${mondayOf(c.date)}&cell=${c.employeeId}~${c.date}`)
          }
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
