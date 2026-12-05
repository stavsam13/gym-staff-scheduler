import { isoDate, monthName, shortDate } from '../lib/format'
import { plannedWeeks } from '../lib/lastWeek'
import { unshared } from '../lib/publication'
import { currentWeek, mondaysOf, shiftLabel, weekDates } from '../lib/roster'
import { todayOf } from '../lib/today'
import { ButtonLink, Card, QueryState } from '../ui'
import { latestPublications } from './roster/plan'
import { useRoster } from './roster/useRoster'
import s from './pages.module.css'

/** The Overview's first cards: today, this week and this month at a glance (PRD §6.8). */
export function TodayCards({ today }: { today: Date }) {
  const date = isoDate(today)
  const week = currentWeek(date)
  const month = week.slice(0, 7)
  const dates = weekDates(week)
  const roster = useRoster(month, dates[0], dates[5])
  const data = roster.data
  if (!data) return <QueryState isPending={!roster.error} error={roster.error} />

  const assignments = data.plan.assignments
  const t = todayOf(date, { ...data, assignments })
  const planned = plannedWeeks(assignments)
  const pub = latestPublications(data.publications).get(week)
  const pending = pub ? unshared(pub, assignments).length : 0
  const weeks = mondaysOf(month)
  const done = weeks.filter((w) => planned.has(w)).length
  const weekLink = `/week?week=${week}`
  const person = (p: { name: string; shift: { start: string; end: string } }) => (
    <li key={p.name}>
      <span>{p.name}</span>
      <span className={s.dim}>{shiftLabel(p.shift.start, p.shift.end)}</span>
    </li>
  )

  return (
    <div className={s.todayGrid}>
      <Card>
        <span className={s.label}>Today</span>
        {!t.open ? (
          <p>The gym is closed today.</p>
        ) : !t.planned ? (
          <p>Today isn’t planned yet.</p>
        ) : (
          <>
            <p className={t.short ? s.warn : s.ok}>
              {t.short
                ? `${t.short} trainer-${t.short === 1 ? 'hour' : 'hours'} short`
                : '✓ Every hour has its minimum'}
            </p>
            <div className={s.shifts}>
              <div>
                <h3>Morning</h3>
                <ul className={s.people}>
                  {t.mornings.length ? t.mornings.map(person) : <li className={s.dim}>Nobody</li>}
                </ul>
              </div>
              <div>
                <h3>Evening</h3>
                <ul className={s.people}>
                  {t.nights.length ? t.nights.map(person) : <li className={s.dim}>Nobody</li>}
                </ul>
              </div>
            </div>
          </>
        )}
        {t.off.length > 0 && (
          <p className={s.dim}>
            Off today:{' '}
            {t.off.map((o) => `${o.name} (${o.why === 'leave' ? 'leave' : 'away'})`).join(', ')}
          </p>
        )}
        {t.open && t.planned && (
          <ButtonLink variant="secondary" to={`${weekLink}&day=${date}`}>
            Someone can’t come?
          </ButtonLink>
        )}
      </Card>

      <Card>
        <span className={s.label}>This week</span>
        <h2>
          {shortDate(dates[0])}–{shortDate(dates[5])}
        </h2>
        <p>
          {!planned.has(week)
            ? 'Not planned yet.'
            : !pub
              ? 'Planned, not shared with the team yet.'
              : pending
                ? `Version ${pub.version} is shared, but the plan has ${pending} ${pending === 1 ? 'change' : 'changes'} since.`
                : `Shared with the team (version ${pub.version}).`}
        </p>
        <ButtonLink
          variant={!planned.has(week) || !pub || pending ? 'primary' : 'secondary'}
          to={weekLink}
        >
          {!planned.has(week)
            ? 'Plan this week'
            : !pub || pending
              ? 'Open and publish'
              : 'Open the week'}
        </ButtonLink>
      </Card>

      <Card>
        <span className={s.label}>{monthName(month)}</span>
        <p>
          {done === 0
            ? 'No week planned yet.'
            : done === weeks.length
              ? `All ${weeks.length} weeks are planned.`
              : `${done} of ${weeks.length} weeks planned.`}
        </p>
        <ButtonLink variant={done === 0 ? 'primary' : 'secondary'} to={`/month?month=${month}`}>
          {done === 0 ? 'Plan the month' : 'Open the month'}
        </ButtonLink>
      </Card>
    </div>
  )
}
