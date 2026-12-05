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
  missingHours,
  shiftLabel,
  slotsFor,
  totalsOf,
  type Cell,
} from '../../lib/roster'
import { plannedWeeks } from '../../lib/lastWeek'
import { dropHint, type DragSource } from './drag'
import { latestPublications, rosterRows, weekStatus, type RosterData } from './plan'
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
        className: s.shift,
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

  return (
    <div className={s.gridWrap}>
      <table className={dates.length <= 7 ? `${s.grid} ${s.gridWeek}` : s.grid}>
        <caption className={s.caption}>{caption}</caption>
        <thead>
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
                  <span className={p ? s.published : planned.has(monday) ? s.draft : s.notPlanned}>
                    {weekStatus(p, planned.has(monday))}
                  </span>
                </th>
              )
            })}
            <td className={s.totalCol} />
          </tr>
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
                  const draggable = Boolean(drop) && cell.kind === 'shift' && (!moving || isSource)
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
                <td className={s.totalCol}>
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
              const missing = missingHours(coverage(date, plan.assignments, slots))
              const day = `${WEEKDAYS[weekdayOf(date)]} ${shortDate(date)}`
              const unplanned = slots.length > 0 && !isPlanned(date)
              const state = !slots.length
                ? 'closed'
                : unplanned
                  ? 'not planned yet'
                  : missing
                    ? `${missing} trainer-${missing === 1 ? 'hour' : 'hours'} short`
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
  )
}

const warning = (message: string, e: Employee, date: string): Violation => ({
  code: 'LEAVE',
  message,
  employeeId: e.id,
  date,
  severity: 'hard',
})

/** What the symbols in the grid mean. */
export function RosterLegend() {
  return (
    <ul className={s.legend} aria-label="Legend">
      <li>
        <span className={`${s.chip} ${s.off}`}>{CELL.off}</span> day off
      </li>
      <li>
        <span className={`${s.chip} ${s.leave}`}>{CELL.leave}</span> leave
      </li>
      <li>
        <span className={`${s.chip} ${s.away}`}>{CELL.away}</span> away, counts as worked
      </li>
      <li>
        <LockIcon /> locked
      </li>
      <li>
        <WarnIcon hard /> breaks a rule
      </li>
      <li>
        <span className={`${s.chip} ${s.holidaySwatch}`} /> public holiday
      </li>
      <li>
        <span className={`${s.chip} ${s.short}`}>−5</span> trainer-hours short that day
      </li>
    </ul>
  )
}
