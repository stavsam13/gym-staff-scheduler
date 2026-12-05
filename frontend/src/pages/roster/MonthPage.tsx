import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { isoDate, monthName, shortDate } from '../../lib/format'
import { addMonths } from '../../lib/leave'
import { currentWeek, planningDates } from '../../lib/roster'
import { Button, Notice, PageHeader, QueryState } from '../../ui'
import { DayCoverage } from './DayCoverage'
import { RosterGrid, RosterLegend } from './RosterGrid'
import { versionLine } from './plan'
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
  const selected = dates.includes(params.get('day') ?? '') ? params.get('day') : null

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
      <PageHeader
        title="Month"
        description="The whole planning month: every trainer, every day, and whether each day has enough people."
      />
      <div className={s.bar}>
        <div>
          <h2>{monthName(month)}</h2>
          <p className={s.sub}>
            {dates.length / 6} weeks, {shortDate(dates[0])}–{shortDate(dates.at(-1)!)}
            {roster.data && ` · ${versionLine(roster.data.plan)}`}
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

      {roster.data === undefined && <QueryState isPending={!roster.error} error={roster.error} />}
      {roster.data === null && (
        <Notice title={`There is no plan for ${monthName(month)} yet.`}>
          {roster.employees?.some((e) => e.active !== false) ? (
            'Generating one from here comes in the next update (3g).'
          ) : (
            <>
              Add your trainers first, on the <Link to="/employees">Employees</Link> page.
            </>
          )}
        </Notice>
      )}
      {roster.data && (
        <>
          <RosterGrid
            caption={`Roster for ${monthName(month)}`}
            dates={dates}
            data={roster.data}
            today={today}
            selectedDay={selected}
            onSelectDay={(day) => go({ day })}
          />
          <RosterLegend />
          {selected && (
            <DayCoverage date={selected} data={roster.data} onClose={() => go({ day: null })} />
          )}
        </>
      )}
    </>
  )
}
