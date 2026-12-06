import { useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { isoDate, monthName, shortDate } from '../../lib/format'
import { plannedWeeks } from '../../lib/lastWeek'
import { weekdayOf } from '../../lib/leave'
import { addDays, coverage, currentWeek, peakMissing, slotsFor, weekDates } from '../../lib/roster'
import { useSwipe } from '../../lib/useSwipe'
import { Button, Notice, PageHeader, QueryState } from '../../ui'
import type { Compare } from './useDiff'
import { latestPublications, versionLine } from './plan'
import { CopyNotice, JobNotices, type Finished } from './PlanNotices'
import { PlanPanel } from './PlanPanel'
import { PlanWorkspace } from './PlanWorkspace'
import { PublishPanel } from './PublishPanel'
import { RequestsPanel, type RequestStart } from './RequestsPanel'
import { useCopyWeek } from './useCopyWeek'
import { useGeneration } from './useGeneration'
import { usePlanEditor } from './usePlanEditor'
import { useWeekBefore } from './useWeekBefore'
import { useRoster } from './useRoster'
import { weekState } from './weekState'
import s from './roster.module.css'

const MONDAY = /^\d{4}-\d{2}-\d{2}$/

/** FR-26: one Mon–Sat week, the unit that gets published and shared. */
export function WeekPage({ today: fixedToday }: { today?: string }) {
  const [today] = useState(() => fixedToday ?? isoDate(new Date()))
  const [params, setParams] = useSearchParams()
  const thisWeek = currentWeek(today)
  const asked = params.get('week') ?? ''
  const week = MONDAY.test(asked) && weekdayOf(asked) === 0 ? asked : thisWeek
  const month = week.slice(0, 7)
  const dates = weekDates(week)
  const roster = useRoster(month, dates[0], dates[5])
  const data = roster.data
  const plan = data?.plan
  const editor = usePlanEditor(month, plan)
  const copying = useCopyWeek(month, editor, data)
  const reference = useWeekBefore(month, week, editor.assignments)
  const [compare, setCompare] = useState<(Compare & { week: string }) | null>(null)
  // "Different from last week" is open by default once a week starts from last week
  const [vsLast, setVsLast] = useState<{ week: string; open: boolean } | null>(null)
  const lastOpen = vsLast?.week === week ? vsLast.open : params.get('compare') === 'last'
  const [finished, setFinished] = useState<Finished | null>(null)
  // "Add a change request" from a cell here or on the Month page (?request=id~date)
  const [requestStart, setRequestStart] = useState<
    (RequestStart & { n: number; used?: boolean }) | null
  >(() => {
    const [employeeId, date] = (params.get('request') ?? '').split('~')
    return employeeId && dates.includes(date) ? { employeeId, date, n: 0 } : null
  })
  // a cell clicked on the Month opens here, ready to change (?cell=id~date)
  const [initialCell] = useState(() => {
    const [employeeId, date] = (params.get('cell') ?? '').split('~')
    return employeeId && dates.includes(date) ? { employeeId, date } : null
  })
  // read when the job ends, so a ref: the callback was made before the click
  const replanning = useRef(false)
  const generation = useGeneration(month, (job, _base, request) => {
    setFinished({ ...job, month, request })
    if (job.status === 'succeeded' && request?.followLastWeek && request.weeks)
      setVsLast({ week: request.weeks[0], open: true })
    // after a re-plan for change requests, show what it changed
    if (job.status === 'succeeded' && replanning.current && request?.baseVersion && request.weeks)
      setCompare({
        from: request.baseVersion,
        to: job.planVersion!,
        title: 'What the re-plan changed',
        week: request.weeks[0],
      })
    replanning.current = false
  })
  const done = finished?.request?.weeks?.[0] === week ? finished : null
  const selected = dates.includes(params.get('day') ?? '') ? params.get('day') : null
  const published = data ? latestPublications(data.publications) : new Map()
  const publication = published.get(week)
  const planned = plannedWeeks(editor.assignments).has(week)
  const staffed = roster.employees?.some((e) => e.active !== false) ?? false
  const status = weekState(publication, planned, editor.assignments, editor.dirty)
  // days still below the minimum: fixing them comes before publishing, so Publish isn't yellow
  const gaps = data
    ? dates.filter(
        (d) =>
          d >= today &&
          peakMissing(coverage(d, editor.assignments, slotsFor(d, data.curve, data.overrides))) > 0,
      ).length
    : 0
  // a week that is over can be looked at (and corrected), but not planned or asked about
  const past = dates[5] < today
  const showPanel =
    Boolean(data) &&
    staffed &&
    !past &&
    !planned &&
    !publication &&
    !generation.busy &&
    !editor.dirty

  const go = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) next.delete(k)
      else next.set(k, v)
    }
    setParams(next, { replace: true })
  }

  // FR-26: on a phone, swipe the grid to the next or previous week
  const swipe = useSwipe(
    () => go({ week: addDays(week, 7), day: null, compare: null }),
    () => go({ week: addDays(week, -7), day: null, compare: null }),
  )

  return (
    <>
      <PageHeader
        title="Week"
        description="The week you publish and share with the trainers."
        compact
      />
      <div className={s.bar}>
        <div>
          <h2>
            {shortDate(dates[0])}–{shortDate(dates[5])}/{dates[5].slice(0, 4)}
          </h2>
          <p className={s.sub}>
            {data && <span className={`${s.statusPill} ${status.className}`}>{status.label}</span>}
            {data && planned && <> {versionLine(data.plan)} of </>}
            {(!data || !planned) && ' '}
            <Link to={`/month?month=${month}`}>{monthName(month)}</Link>
          </p>
        </div>
        <div className={s.nav}>
          <Button
            variant="secondary"
            aria-label="Previous week"
            onClick={() => go({ week: addDays(week, -7), day: null, compare: null })}
          >
            ‹
          </Button>
          {week !== thisWeek && (
            <Button variant="ghost" onClick={() => go({ week: null, day: null, compare: null })}>
              This week
            </Button>
          )}
          <Button
            variant="secondary"
            className={s.navNext}
            aria-label="Next week"
            onClick={() => go({ week: addDays(week, 7), day: null, compare: null })}
          >
            ›
          </Button>
          {data && planned && (
            <Button
              variant={status.upToDate || gaps ? 'secondary' : 'primary'}
              className={s.navWide}
              onClick={() =>
                document
                  .getElementById('publish')
                  ?.scrollIntoView?.({ block: 'start', behavior: 'smooth' })
              }
            >
              {status.upToDate ? 'Share' : publication ? 'Publish changes' : 'Publish'}
            </Button>
          )}
        </div>
      </div>

      <JobNotices
        month={month}
        generation={generation}
        done={done}
        plan={plan}
        actions={
          <Button
            variant="secondary"
            onClick={() => go({ week: addDays(week, 7), day: null, compare: null })}
          >
            Go to the next week ›
          </Button>
        }
      />
      {copying.copied && <CopyNotice copied={copying.copied} />}
      {showPanel && plan && (
        <PlanPanel
          key={week}
          month={month}
          week={week}
          assignments={editor.assignments}
          published={published}
          today={today}
          baseVersion={roster.hasPlan ? plan.version : null}
          busy={generation.busy}
          onPlan={(request) => {
            setFinished(null)
            void generation.generate(request)
          }}
          onCopy={(w, shifts) => {
            setFinished(null)
            copying.copy(w, shifts)
          }}
        />
      )}

      {data && staffed && past && !planned && (
        <Notice title="This week is over.">
          It wasn’t planned in the app, so there is nothing to show. Every week you plan here stays
          here to look back on.
        </Notice>
      )}
      {data && staffed && plan && !past && (
        <RequestsPanel
          key={`requests ${week} ${requestStart?.n ?? ''}`}
          week={week}
          dates={dates}
          data={data}
          assignments={editor.assignments}
          planned={planned}
          canReplan={roster.hasPlan && !editor.dirty}
          replanHint={
            editor.dirty ? 'Save or discard your changes first, then re-plan.' : undefined
          }
          busy={generation.busy}
          start={
            requestStart && !requestStart.used && dates.includes(requestStart.date)
              ? requestStart
              : null
          }
          onDone={() => {
            // the panel remounts when the plan reloads: don't open the form again
            setRequestStart((r) => r && { ...r, used: true })
            if (params.get('request')) go({ request: null })
          }}
          onReplan={() => {
            setFinished(null)
            setCompare(null)
            replanning.current = true
            void generation.generate({ baseVersion: plan.version, weeks: [week] })
          }}
        />
      )}

      {data === undefined && <QueryState isPending={!roster.error} error={roster.error} />}
      {data && !staffed && (
        <Notice title="There is no plan for this week yet.">
          Start with your trainers: <Link to="/setup">continue the setup</Link>, it takes a few
          minutes.
        </Notice>
      )}
      {data && (
        <div {...swipe}>
          <PlanWorkspace
            month={month}
            caption={`Roster for the week of ${shortDate(week)}`}
            dates={dates}
            data={data}
            today={today}
            editor={editor}
            selectedDay={selected}
            onSelectDay={(day) => go({ day })}
            compare={compare?.week === week ? compare : null}
            onCompare={(c) => setCompare(c && { ...c, week })}
            lastWeek={{ monday: reference.monday, shifts: reference.shifts, open: lastOpen }}
            onLastWeek={(open) => {
              setVsLast({ week, open })
              if (!open && params.get('compare')) go({ compare: null })
            }}
            onRequest={(c) => setRequestStart((r) => ({ ...c, n: (r?.n ?? 0) + 1 }))}
            initialCell={initialCell}
          />
          <p className={s.swipeHint}>Swipe the grid left or right for the next or previous week.</p>
        </div>
      )}
      {data && planned && (
        <PublishPanel
          key={`publish ${week}`}
          month={month}
          week={week}
          data={data}
          assignments={editor.assignments}
          dirty={editor.dirty}
          gaps={gaps}
          problems={
            (editor.violations ?? data.plan.result?.violations ?? []).filter(
              (v) => v.severity === 'hard' && (!v.date || dates.includes(v.date)),
            ).length
          }
        />
      )}
    </>
  )
}
