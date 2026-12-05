import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { isoDate, monthName, shortDate } from '../../lib/format'
import { weekdayOf } from '../../lib/leave'
import { addDays, currentWeek, weekDates } from '../../lib/roster'
import { Button, Notice, PageHeader, QueryState } from '../../ui'
import type { Compare } from './useDiff'
import { latestPublications, versionLine, weekStatus } from './plan'
import { PlanWorkspace } from './PlanWorkspace'
import { usePlanEditor } from './usePlanEditor'
import { useRoster } from './useRoster'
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
  const plan = roster.data?.plan ?? (roster.data === null ? null : undefined)
  const editor = usePlanEditor(month, plan)
  const [compare, setCompare] = useState<(Compare & { week: string }) | null>(null)
  const selected = dates.includes(params.get('day') ?? '') ? params.get('day') : null
  const publication = roster.data
    ? latestPublications(roster.data.publications).get(week)
    : undefined

  const go = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) next.delete(k)
      else next.set(k, v)
    }
    setParams(next, { replace: true })
  }

  return (
    <>
      <PageHeader title="Week" description="The week you publish and share with the trainers." />
      <div className={s.bar}>
        <div>
          <h2>
            {shortDate(dates[0])}–{shortDate(dates[5])}/{dates[5].slice(0, 4)}
          </h2>
          <p className={s.sub}>
            {roster.data && (
              <>
                <span className={publication ? s.published : s.draft}>
                  {weekStatus(publication)}
                </span>
                {' · '}
                {versionLine(roster.data.plan)} of{' '}
              </>
            )}
            <Link to={`/month?month=${month}`}>{monthName(month)}</Link>
          </p>
        </div>
        <div className={s.nav}>
          <Button
            variant="secondary"
            aria-label="Previous week"
            onClick={() => go({ week: addDays(week, -7), day: null })}
          >
            ‹
          </Button>
          {week !== thisWeek && (
            <Button variant="ghost" onClick={() => go({ week: null, day: null })}>
              This week
            </Button>
          )}
          <Button
            variant="secondary"
            aria-label="Next week"
            onClick={() => go({ week: addDays(week, 7), day: null })}
          >
            ›
          </Button>
        </div>
      </div>

      {roster.data === undefined && <QueryState isPending={!roster.error} error={roster.error} />}
      {roster.data === null && (
        <Notice title={`There is no plan for this week yet.`}>
          It belongs to the <Link to={`/month?month=${month}`}>{monthName(month)}</Link> plan:
          generate it on the Month page.
        </Notice>
      )}
      {roster.data && (
        <PlanWorkspace
          month={month}
          caption={`Roster for the week of ${shortDate(week)}`}
          dates={dates}
          data={roster.data}
          today={today}
          editor={editor}
          selectedDay={selected}
          onSelectDay={(day) => go({ day })}
          compare={compare?.week === week ? compare : null}
          onCompare={(c) => setCompare(c && { ...c, week })}
        />
      )}
    </>
  )
}
