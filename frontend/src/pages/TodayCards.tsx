import { isoDate, monthName, shortDate, WEEKDAYS } from '../lib/format'
import { plannedWeeks } from '../lib/lastWeek'
import { weekdayOf } from '../lib/leave'
import { unshared } from '../lib/publication'
import {
  addDays,
  coverage,
  currentWeek,
  gapText,
  mondaysOf,
  planningDates,
  shiftLabel,
  slotsFor,
  weekDates,
} from '../lib/roster'
import { todayOf } from '../lib/today'
import { ButtonLink, Card, QueryState } from '../ui'
import { latestPublications, type RosterData } from './roster/plan'
import { useRoster } from './roster/useRoster'
import s from './pages.module.css'

/**
 * The Overview's first cards (PRD §6.8): who works today, and a short to-do list of what
 * needs the manager: this week and next week, then the next month to plan.
 */
export function TodayCards({ today }: { today: Date }) {
  const date = isoDate(today)
  const week = currentWeek(date)
  const next = addDays(week, 7)
  // the month to look ahead to: the one two weeks from now
  const ahead = currentWeek(addDays(date, 14)).slice(0, 7)
  const aheadDates = planningDates(ahead)
  const dates = weekDates(week)
  const thisRoster = useRoster(week.slice(0, 7), dates[0], dates[5])
  const nextRoster = useRoster(next.slice(0, 7), next, addDays(next, 5))
  const aheadRoster = useRoster(ahead, aheadDates[0], aheadDates.at(-1)!)
  const error = thisRoster.error ?? nextRoster.error ?? aheadRoster.error
  if (!thisRoster.data || !nextRoster.data || !aheadRoster.data)
    return <QueryState isPending={!error} error={error} />

  const data = thisRoster.data
  const t = todayOf(date, { ...data, assignments: data.plan.assignments })
  const slots = slotsFor(date, data.curve, data.overrides)
  // a column for the part of the day the gym is open, or that has people in it
  const hasMorning = t.mornings.length > 0 || slots.some((x) => x.hour < 12)
  const hasEvening = t.nights.length > 0 || slots.some((x) => x.hour >= 18)
  const person = (p: { name: string; shift: { start: string; end: string } }) => (
    <li key={p.name}>
      <span>{p.name}</span>
      <span className={s.dim}>{shiftLabel(p.shift.start, p.shift.end)}</span>
    </li>
  )
  const column = (title: string, people: typeof t.mornings) => (
    <div>
      <h3>{title}</h3>
      <ul className={s.people}>
        {people.length ? people.map(person) : <li className={s.dim}>Nobody</li>}
      </ul>
    </div>
  )

  const aheadPlanned = plannedWeeks(aheadRoster.data.plan.assignments)
  const aheadWeeks = mondaysOf(ahead)
  const aheadDone = aheadWeeks.filter((w) => aheadPlanned.has(w)).length
  const showAhead = aheadDone < aheadWeeks.length && ahead !== next.slice(0, 7)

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
            <p className={t.short ? s.warn : s.ok}>{t.short || '✓ Every hour has its minimum'}</p>
            <div className={hasMorning && hasEvening ? s.shifts : undefined}>
              {hasMorning && column('Morning', t.mornings)}
              {hasEvening && column('Evening', t.nights)}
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
          <ButtonLink variant="secondary" to={`/week?week=${week}&day=${date}`}>
            Someone can’t come?
          </ButtonLink>
        )}
      </Card>

      <Card>
        <span className={s.label}>To do</span>
        <ul className={s.todo}>
          <WeekTodo label="This week" week={week} data={data} today={date} />
          <WeekTodo label="Next week" week={next} data={nextRoster.data} today={date} />
          {showAhead && (
            <li aria-label={monthName(ahead)}>
              <div>
                <strong>{monthName(ahead)}</strong>
                <span className={s.dim}>
                  {aheadDone === 0
                    ? 'Not planned yet'
                    : `${aheadDone} of ${aheadWeeks.length} weeks planned`}
                </span>
              </div>
              <ButtonLink variant="secondary" to={`/month?month=${ahead}`}>
                Plan
              </ButtonLink>
            </li>
          )}
        </ul>
      </Card>
    </div>
  )
}

/** One week of the to-do list: where it stands and the one thing to do next. */
function WeekTodo({
  label,
  week,
  data,
  today,
}: {
  label: string
  week: string
  data: RosterData
  today: string
}) {
  const dates = weekDates(week)
  const assignments = data.plan.assignments
  const planned = plannedWeeks(assignments).has(week)
  const pub = latestPublications(data.publications).get(week)
  const changes = pub ? unshared(pub, assignments).length : 0
  // days still to come that are below the minimum: past days can't be fixed
  const gapsOn = (d: string) =>
    gapText(coverage(d, assignments, slotsFor(d, data.curve, data.overrides)))
  const short = planned ? dates.filter((d) => d >= today && gapsOn(d)) : []
  const link = `/week?week=${week}`
  // on the week's last day, next week is the one that matters: no yellow button here
  const ending = today >= dates[5]
  const day = (d: string) => `${WEEKDAYS[weekdayOf(d)]} ${shortDate(d)}`

  const [status, action, to, urgent]: [string, string, string, boolean] = !planned
    ? ['Not planned yet', 'Plan it', link, true]
    : !pub
      ? ['Draft, not shared with the team yet', 'Publish', link, true]
      : changes
        ? [
            `Changed since you shared it: ${changes} ${changes === 1 ? 'change' : 'changes'}`,
            'Publish changes',
            link,
            true,
          ]
        : ['✓ Shared with the team', 'Open', link, false]
  // a gap comes before sharing: fix it first, publishing stays one click away on the week
  const fix = short.length > 0 && !ending

  return (
    <li aria-label={label}>
      <div>
        <strong>
          {label} · {shortDate(dates[0])}–{shortDate(dates[5])}
        </strong>
        <span className={urgent ? undefined : s.ok}>{status}</span>
        {short.length > 0 && (
          <span className={s.warn}>
            {day(short[0])}: {gapsOn(short[0])}
            {short.length > 1 && ` (and ${short.slice(1).map(day).join(', ')})`}
          </span>
        )}
      </div>
      {fix ? (
        <ButtonLink to={`${link}&day=${short[0]}`}>Fix {day(short[0])}</ButtonLink>
      ) : (
        <ButtonLink variant={urgent && !ending ? 'primary' : 'secondary'} to={to}>
          {action}
        </ButtonLink>
      )}
    </li>
  )
}
