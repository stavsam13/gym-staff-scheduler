import type { ReactNode } from 'react'
import { Link } from 'react-router'
import type { DropTarget, Employee, Violation } from '../../api/types.gen'
import { shortDate, WEEKDAYS } from '../../lib/format'
import { leaveNoun, weekdayOf } from '../../lib/leave'
import {
  addDays,
  CELL,
  mondayOf,
  cellOf,
  coverage,
  gapText,
  peakMissing,
  shiftLabel,
  slotsFor,
  totalsOf,
  type Cell,
} from '../../lib/roster'
import { plannedWeeks } from '../../lib/lastWeek'
import { dropHint, type DragSource } from './drag'
import {
  latestPublications,
  legendItems,
  rosterRows,
  weekStatus,
  type LegendItem,
  type RosterData,
} from './plan'
import s from './roster.module.css'

const LockIcon = () => (
  <svg className={s.icon} viewBox="0 0 16 16" role="img" aria-label="locked">
    <rect x="3" y="7" width="10" height="7" rx="1.5" fill="currentColor" />
    <path d="M5 7V5a3 3 0 0 1 6 0v2" fill="none" stroke="currentColor" strokeWidth="1.6" />
  </svg>
)

const WarnIcon = ({ hard }: { hard: boolean }) => (
  <svg
    className={`${s.icon} ${hard ? s.hard : s.soft}`}
    viewBox="0 0 16 16"
    role="img"
    aria-label="warning"
  >
    <path d="M8 1.5 15 14H1Z" fill="currentColor" />
    <path d="M8 6v4M8 11.5v.5" stroke="#000" strokeWidth="1.6" strokeLinecap="round" />
  </svg>
)

function cellText(cell: Cell): { text: string; title: string; className: string } {
  switch (cell.kind) {
    case 'shift':
      return {
        text: shiftLabel(cell.assignment.start, cell.assignment.end),
        title: `${cell.assignment.start}–${cell.assignment.end}`,
        // mornings and evenings read apart at a glance
        className: `${s.shift} ${cell.assignment.start < '12:00' ? s.morning : s.evening}`,
      }
    case 'leave':
      return { text: CELL.leave, title: leaveNoun(cell.leave.type), className: s.leave }
    case 'away':
      return { text: CELL.away, title: 'away, counts as worked', className: s.away }
    case 'off':
      return { text: CELL.off, title: 'day off', className: s.off }
  }
}

/**
 * Trainers × days (FR-25/26): week separators with each week's status, shifts, ΡΕΠΟ,
 * ΑΔΕΙΑ and AWAY with lock and warning icons, totals, and a coverage row whose days
 * open the hour-by-hour breakdown.
 */
export function RosterGrid({
  caption,
  dates,
  data,
  today,
  selectedDay,
  onSelectDay,
  activeCell,
  onCellClick,
  changed,
  drop,
  weekLinks = false,
}: {
  caption: string
  dates: string[]
  data: RosterData
  today: string
  selectedDay: string | null
  onSelectDay: (date: string | null) => void
  /** "employeeId date" of the cell being edited. */
  activeCell?: string | null
  /** Makes the cells buttons that open the editor (3g). */
  onCellClick?: (employeeId: string, date: string) => void
  /** "employeeId date" keys to highlight: unsaved edits, or what a new version changed. */
  changed?: Set<string>
  /** Drag a shift onto another cell (or tap one while picking): see ``drag.ts``. */
  drop?: {
    source: DragSource | null
    /** ``null`` while the cells are being checked. */
    targets: Map<string, DropTarget> | null
    onStart: (employeeId: string, date: string) => void
    onDrop: (employeeId: string, date: string) => void
    onEnd: () => void
  }
  /** Each week's status opens that week (Month). */
  weekLinks?: boolean
}) {
  const names = new Map(data.employees.map((e) => [e.id, e.name]))
  const moving = drop?.source ?? null
  const { plan, leave, rules } = data
  const rows = rosterRows(data.employees, plan, dates)
  const holidays = new Map(data.holidays.map((h) => [h.date, h]))
  const published = latestPublications(data.publications)
  const balances = new Map((data.balances ?? []).map((b) => [b.employeeId, b]))
  const weeks = dates.filter((d, i) => i === 0 || weekdayOf(d) === 0)
  const planned = plannedWeeks(plan.assignments)
  const isPlanned = (date: string) => planned.has(mondayOf(date))
  const daysIn = (monday: string) =>
    dates.filter((d) => d >= monday && d <= addDays(monday, 6)).length

  const warnings = new Map<string, Violation[]>()
  for (const v of plan.result?.violations ?? []) {
    if (!v.employeeId || !v.date) continue
    const key = `${v.employeeId} ${v.date}`
    warnings.set(key, [...(warnings.get(key) ?? []), v])
  }

  const dayClass = (date: string) =>
    [
      weekdayOf(date) === 0 && date !== dates[0] && s.weekStart,
      holidays.has(date) && s.holiday,
      date === today && s.today,
    ]
      .filter(Boolean)
      .join(' ')

  const legend = legendItems(data, dates)
  // the coverage row and the totals add theirs as they are drawn
  for (const date of dates)
    if (
      isPlanned(date) &&
      peakMissing(coverage(date, plan.assignments, slotsFor(date, data.curve, data.overrides)))
    )
      legend.add('short')

  return (
    <>
      <div className={s.gridWrap}>
        <table className={dates.length <= 7 ? `${s.grid} ${s.gridWeek}` : s.grid}>
          <caption className={s.caption}>{caption}</caption>
          <thead>
            {/* one week: its status is next to the dates above the grid */}
            {weeks.length > 1 && (
              <tr>
                <td className={s.nameCol} />
                {weeks.map((monday) => {
                  const p = published.get(monday)
                  return (
                    <th
                      key={monday}
                      scope="colgroup"
                      colSpan={daysIn(monday)}
                      className={`${s.weekHead} ${monday !== dates[0] ? s.weekStart : ''}`}
                    >
                      {weekLinks ? (
                        <Link
                          to={`/week?week=${monday}`}
                          className={p ? s.published : planned.has(monday) ? s.draft : s.notPlanned}
                        >
                          {weekStatus(p, planned.has(monday))}
                          <span className={s.openWeek}>{' · open ›'}</span>
                        </Link>
                      ) : (
                        <span
                          className={p ? s.published : planned.has(monday) ? s.draft : s.notPlanned}
                        >
                          {weekStatus(p, planned.has(monday))}
                        </span>
                      )}
                    </th>
                  )
                })}
                <td className={s.totalCol} />
              </tr>
            )}
            <tr>
              <th scope="col" className={s.nameCol}>
                Trainer
              </th>
              {dates.map((date) => {
                const holiday = holidays.get(date)
                return (
                  <th
                    key={date}
                    scope="col"
                    className={dayClass(date)}
                    title={holiday ? `${holiday.name} (${holiday.localName})` : undefined}
                  >
                    {WEEKDAYS[weekdayOf(date)]}
                    <span>{shortDate(date)}</span>
                  </th>
                )
              })}
              <th scope="col" className={s.totalCol}>
                Total
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((e) => {
              const totals = totalsOf(e.id, dates, plan.assignments)
              const contract = contractNote(e, dates, data, isPlanned)
              if (contract) legend.add('contract')
              const balance = balances.get(e.id)
              return (
                <tr key={e.id}>
                  <th scope="row" className={s.nameCol}>
                    <Link to={`/employees/${e.id}`}>{e.name}</Link>
                    {balance?.remaining != null && (
                      <span
                        className={balance.remaining < 0 ? `${s.balance} ${s.over}` : s.balance}
                        title={`${balance.remaining} of ${balance.allowance} annual-leave days left in ${balance.year}`}
                      >
                        {balance.remaining}d
                      </span>
                    )}
                  </th>
                  {dates.map((date) => {
                    const cell = cellOf(e.id, date, plan.assignments, leave, rules)
                    // a day off in a week with no plan is not a decision yet: leave it blank
                    const blank = cell.kind === 'off' && !isPlanned(date)
                    const { text, title, className } = blank
                      ? { text: '', title: 'not planned yet', className: s.unplanned }
                      : cellText(cell)
                    const notes = [...(warnings.get(`${e.id} ${date}`) ?? [])]
                    if (cell.kind === 'shift' && !notes.some((n) => n.code === 'ON_LEAVE')) {
                      const offCell = cellOf(e.id, date, [], leave, rules)
                      if (offCell.kind === 'leave')
                        notes.push(warning(`Works on ${leaveNoun(offCell.leave.type)}`, e, date))
                      if (offCell.kind === 'away')
                        notes.push(warning('Works on an away day', e, date))
                    }
                    const locked = cell.kind === 'shift' && cell.assignment.locked
                    const k = `${e.id} ${date}`
                    const isSource = moving?.employeeId === e.id && moving.date === date
                    const target = moving && !isSource ? drop?.targets?.get(k) : undefined
                    const checking = moving !== null && !isSource && drop?.targets === null
                    const dropState = !moving
                      ? null
                      : isSource
                        ? s.dragSource
                        : checking
                          ? s.dropWait
                          : target?.status === 'ok'
                            ? s.dropOk
                            : target?.status === 'cost'
                              ? s.dropCost
                              : s.dropNo
                    const label = [
                      `${e.name}, ${WEEKDAYS[weekdayOf(date)]} ${shortDate(date)}: ${title}`,
                      locked && 'locked',
                      ...notes.map((n) => n.message),
                      moving && !isSource && !checking && dropHint(target, names),
                    ]
                      .filter(Boolean)
                      .join('. ')
                    // the dragged cell stays draggable while it is held, so the drag isn't cut short
                    const draggable =
                      Boolean(drop) && cell.kind === 'shift' && (!moving || isSource)
                    const content = (
                      <>
                        <span className={s.cellText}>{text}</span>
                        {(locked || notes.length > 0) && (
                          <span className={s.icons}>
                            {locked && <LockIcon />}
                            {notes.length > 0 && (
                              <WarnIcon hard={notes.some((n) => n.severity === 'hard')} />
                            )}
                          </span>
                        )}
                      </>
                    )
                    const classes = [
                      className,
                      dayClass(date),
                      changed?.has(k) && s.changed,
                      activeCell === k && s.active,
                      dropState,
                    ]
                      .filter(Boolean)
                      .join(' ')
                    return (
                      <td
                        key={date}
                        className={classes}
                        title={label}
                        onDragOver={(ev) => {
                          // a drop is allowed on anything not known to be impossible
                          if (moving && !isSource && (checking || target?.status !== 'invalid'))
                            ev.preventDefault()
                        }}
                        onDrop={(ev) => {
                          ev.preventDefault()
                          if (moving && !isSource) drop?.onDrop(e.id, date)
                        }}
                      >
                        {onCellClick ? (
                          <button
                            type="button"
                            className={s.cellButton}
                            aria-label={label}
                            aria-pressed={activeCell === k}
                            onClick={() => onCellClick(e.id, date)}
                            draggable={draggable || undefined}
                            onDragStart={
                              draggable && !moving
                                ? (ev) => {
                                    ev.dataTransfer.effectAllowed = 'move'
                                    ev.dataTransfer.setData('text/plain', k)
                                    drop?.onStart(e.id, date)
                                  }
                                : undefined
                            }
                            onDragEnd={draggable ? () => drop?.onEnd() : undefined}
                          >
                            {content}
                          </button>
                        ) : (
                          content
                        )}
                      </td>
                    )
                  })}
                  <td
                    className={contract ? `${s.totalCol} ${s.totalOff}` : s.totalCol}
                    title={contract ?? undefined}
                  >
                    <strong>{totals.hours}h</strong>
                    <span>{totals.days}d</span>
                  </td>
                </tr>
              )
            })}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" className={s.nameCol}>
                Coverage
              </th>
              {dates.map((date) => {
                const slots = slotsFor(date, data.curve, data.overrides)
                const hours = coverage(date, plan.assignments, slots)
                const missing = peakMissing(hours)
                const day = `${WEEKDAYS[weekdayOf(date)]} ${shortDate(date)}`
                const unplanned = slots.length > 0 && !isPlanned(date)
                const state = !slots.length
                  ? 'closed'
                  : unplanned
                    ? 'not planned yet'
                    : missing
                      ? gapText(hours)
                      : 'every hour covered'
                return (
                  <td key={date} className={dayClass(date)}>
                    <button
                      type="button"
                      className={[
                        s.coverage,
                        unplanned ? s.unplanned : missing ? s.short : s.full,
                        selectedDay === date && s.selected,
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      aria-pressed={selectedDay === date}
                      aria-label={`Coverage ${day}: ${state}`}
                      title={state}
                      onClick={() => onSelectDay(selectedDay === date ? null : date)}
                    >
                      {!slots.length || unplanned ? '–' : missing ? `−${missing}` : '✓'}
                    </button>
                  </td>
                )
              })}
              <td className={s.totalCol} />
            </tr>
          </tfoot>
        </table>
      </div>
      <RosterLegend show={legend} />
    </>
  )
}

/**
 * Why a trainer's week total is worth a look: more days than their contract, or fewer
 * with no leave to explain it. ``null`` when it's as expected, so the total stays quiet.
 * Only for a single planned week: a month mixes weeks.
 */
function contractNote(
  e: Employee,
  dates: string[],
  data: RosterData,
  isPlanned: (date: string) => boolean,
): string | null {
  const { leave, rules } = data
  const assignments = data.plan.assignments
  if (dates.length > 7 || !isPlanned(dates[0])) return null
  const worked = new Set(
    assignments.filter((a) => a.employeeId === e.id && dates.includes(a.date)).map((a) => a.date),
  ).size
  const absent = dates.filter((d) => {
    const kind = cellOf(e.id, d, [], leave, rules).kind
    return kind === 'leave' || kind === 'away'
  }).length
  // a closed day (a holiday) is a day nobody can work
  const open = dates.filter((d) => slotsFor(d, data.curve, data.overrides).length > 0).length
  const expected = Math.min(e.daysPerWeek ?? 5, open)
  const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`
  if (worked > expected) return `${days(worked - expected)} more than the contract`
  if (worked + absent < expected)
    return `${days(expected - worked - absent)} fewer than the contract`
  return null
}

const warning = (message: string, e: Employee, date: string): Violation => ({
  code: 'LEAVE',
  message,
  employeeId: e.id,
  date,
  severity: 'hard',
})

/** What the symbols in the grid mean: only the ones on screen. */
export function RosterLegend({ show }: { show: Set<LegendItem> }) {
  const items: [LegendItem, ReactNode][] = [
    [
      'morning',
      <>
        <span className={`${s.chip} ${s.morning}`}>07–15</span> morning
      </>,
    ],
    [
      'evening',
      <>
        <span className={`${s.chip} ${s.evening}`}>15–23</span> evening
      </>,
    ],
    [
      'off',
      <>
        <span className={`${s.chip} ${s.off}`}>{CELL.off}</span> day off
      </>,
    ],
    [
      'leave',
      <>
        <span className={`${s.chip} ${s.leave}`}>{CELL.leave}</span> leave
      </>,
    ],
    [
      'away',
      <>
        <span className={`${s.chip} ${s.away}`}>{CELL.away}</span> away, counts as worked
      </>,
    ],
    [
      'locked',
      <>
        <LockIcon /> locked
      </>,
    ],
    [
      'warning',
      <>
        <WarnIcon hard /> breaks a rule
      </>,
    ],
    [
      'holiday',
      <>
        <span className={`${s.chip} ${s.holidaySwatch}`} /> public holiday
      </>,
    ],
    [
      'short',
      <>
        <span className={`${s.chip} ${s.short}`}>−1</span> trainers short at the busiest moment
        (press it for the hours)
      </>,
    ],
    [
      'contract',
      <>
        <span className={`${s.chip} ${s.totalOff}`}>48h</span> total off the contract
      </>,
    ],
  ]
  const shown = items.filter(([k]) => show.has(k))
  if (!shown.length) return null
  return (
    <ul className={s.legend} aria-label="Legend">
      {shown.map(([k, node]) => (
        <li key={k}>{node}</li>
      ))}
    </ul>
  )
}
