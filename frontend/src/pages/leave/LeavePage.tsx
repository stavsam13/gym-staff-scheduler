import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { api } from '../../api/endpoints'
import {
  errorMessage,
  keys,
  useEmployees,
  useHolidays,
  useLeave,
  useLeaveBalances,
  useSave,
  useSettings,
} from '../../api/queries'
import type { Employee, LeaveRecord, PublicHoliday } from '../../api/types.gen'
import { isoDate, monthName, shortDate, WEEKDAYS } from '../../lib/format'
import {
  addMonths,
  clampToYear,
  countLeaveDays,
  daysInMonth,
  LEAVE_TYPES,
  leaveLabel,
  leaveNoun,
  overlaps,
  range,
  weekdayOf,
} from '../../lib/leave'
import { Badge, Button, Card, Notice, PageHeader, QueryState } from '../../ui'
import { Stepper } from '../../ui/forms'
import { LeaveForm, type LeaveDraft } from './LeaveForm'
import s from './leave.module.css'

type Saved = { message: string; warnings: string[] }

/** FR-15: who is off this month, every leave period, and the year's balances. */
export function LeavePage({ today: fixedToday }: { today?: string }) {
  const [today] = useState(() => fixedToday ?? isoDate(new Date()))
  const [params, setParams] = useSearchParams()
  const month = /^\d{4}-\d{2}$/.test(params.get('month') ?? '')
    ? params.get('month')!
    : today.slice(0, 7)
  const year = Number(month.slice(0, 4))
  const employees = useEmployees()
  const leave = useLeave()
  const settings = useSettings()
  const holidays = useHolidays(year)
  const [saved, setSaved] = useState<Saved | null>(null)

  const go = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) next.delete(k)
      else next.set(k, v)
    }
    setParams(next, { replace: true })
  }
  const closeForm = { add: null, edit: null, employee: null, date: null }

  const pending =
    employees.data === undefined || leave.data === undefined || settings.data === undefined
  if (pending) {
    const error = employees.error ?? leave.error ?? settings.error
    return (
      <>
        <PageHeader title="Leave" />
        <QueryState isPending={!error} error={error} />
      </>
    )
  }
  const staff = employees.data!
  const all = leave.data!
  const basis = settings.data!.leaveCountingBasis ?? 5
  const active = staff.filter((e) => e.active !== false)

  let draft: LeaveDraft | null = null
  const editing = all.find((l) => l.id === params.get('edit'))
  if (editing) draft = editing
  else if (params.get('add') && active.length) {
    const date = params.get('date') ?? today
    const employeeId = staff.some((e) => e.id === params.get('employee'))
      ? params.get('employee')!
      : active[0].id
    draft = { employeeId, start: date, end: date, type: 'annual', note: '' }
  }

  return (
    <>
      <PageHeader
        title="Leave"
        description="Who is off, and how many days each trainer has left. Leave always blocks the planner."
        actions={
          !draft &&
          active.length > 0 && (
            <Button onClick={() => (setSaved(null), go({ add: '1' }))}>Add leave</Button>
          )
        }
      />
      {active.length === 0 && (
        <Notice>
          Start with your trainers: <Link to="/setup">continue the setup</Link>, it takes a few
          minutes.
        </Notice>
      )}
      {saved && !draft && (
        <Notice tone={saved.warnings.length ? 'info' : 'success'} title={saved.message}>
          {saved.warnings.length > 0 && (
            <ul className={s.warnings}>
              {saved.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
        </Notice>
      )}
      {draft && (
        <Card className={s.formCard}>
          <LeaveForm
            key={draft.id ?? `${draft.employeeId}-${draft.start}`}
            initial={draft}
            employees={staff}
            allLeave={all}
            basis={basis}
            onCancel={() => go(closeForm)}
            onDone={(message, warnings) => {
              setSaved({ message, warnings })
              go(closeForm)
            }}
          />
        </Card>
      )}

      <section className={s.section} aria-labelledby="month-title">
        <div className={s.monthBar}>
          <h2 id="month-title">{monthName(month)}</h2>
          <div className={s.monthNav}>
            <Button
              variant="secondary"
              aria-label="Previous month"
              onClick={() => go({ month: addMonths(month, -1) })}
            >
              ‹
            </Button>
            {month !== today.slice(0, 7) && (
              <Button variant="ghost" onClick={() => go({ month: null })}>
                This month
              </Button>
            )}
            <Button
              variant="secondary"
              aria-label="Next month"
              onClick={() => go({ month: addMonths(month, 1) })}
            >
              ›
            </Button>
          </div>
        </div>
        <MonthCalendar
          month={month}
          today={today}
          employees={staff}
          leave={all}
          holidays={holidays.data ?? []}
          onAdd={(employee, date) => (
            setSaved(null),
            go({ ...closeForm, add: '1', employee, date })
          )}
          onEdit={(id) => (setSaved(null), go({ ...closeForm, edit: id }))}
        />
        <MonthList
          month={month}
          employees={staff}
          leave={all}
          basis={basis}
          holidays={holidays.data ?? []}
          onEdit={(id) => (setSaved(null), go({ ...closeForm, edit: id }))}
        />
      </section>

      <Balances year={year} employees={staff} basis={basis} />
    </>
  )
}

const nameOf = (employees: Employee[], id: string) =>
  employees.find((e) => e.id === id)?.name ?? '?'

function MonthCalendar({
  month,
  today,
  employees,
  leave,
  holidays,
  onAdd,
  onEdit,
}: {
  month: string
  today: string
  employees: Employee[]
  leave: LeaveRecord[]
  holidays: PublicHoliday[]
  onAdd: (employeeId: string, date: string) => void
  onEdit: (id: string) => void
}) {
  const days = daysInMonth(month)
  const span = { start: days[0], end: days.at(-1)! }
  const inMonth = leave.filter((l) => overlaps(l, span))
  const holidayOn = new Map(holidays.map((h) => [h.date, h]))
  // inactive trainers only appear when they have leave this month
  const rows = employees.filter(
    (e) => e.active !== false || inMonth.some((l) => l.employeeId === e.id),
  )

  return (
    <div className={s.calendarWrap}>
      <table className={s.calendar} aria-label={`Who is off in ${monthName(month)}`}>
        <thead>
          <tr>
            <th scope="col" className={s.nameCol}>
              Trainer
            </th>
            {days.map((day) => {
              const holiday = holidayOn.get(day)
              return (
                <th
                  key={day}
                  scope="col"
                  className={dayClass(day, holiday, today)}
                  title={holiday ? `${holiday.name} (${holiday.localName})` : undefined}
                >
                  <span>{WEEKDAYS[weekdayOf(day)].slice(0, 2)}</span>
                  {Number(day.slice(8))}
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((e) => {
            const theirs = inMonth.filter((l) => l.employeeId === e.id)
            return (
              <tr key={e.id}>
                <th scope="row" className={s.nameCol}>
                  {e.name}
                </th>
                {days.map((day) => {
                  const lv = theirs.find((l) => l.start <= day && day <= l.end)
                  const holiday = holidayOn.get(day)
                  const cls = dayClass(day, holiday, today)
                  if (lv) {
                    const label = `${e.name}: ${leaveNoun(lv.type)} ${range(lv.start, lv.end)}`
                    return (
                      <td key={day} className={cls}>
                        <button
                          type="button"
                          className={`${s.cell} ${s[lv.type ?? 'annual']}`}
                          aria-label={day === lv.start || day === days[0] ? label : undefined}
                          tabIndex={day === lv.start || day === days[0] ? 0 : -1}
                          aria-hidden={day === lv.start || day === days[0] ? undefined : true}
                          title={label}
                          onClick={() => onEdit(lv.id)}
                        />
                      </td>
                    )
                  }
                  if (weekdayOf(day) === 6) return <td key={day} className={cls} />
                  return (
                    <td key={day} className={cls}>
                      <button
                        type="button"
                        className={`${s.cell} ${s.free}`}
                        aria-label={`Add leave for ${e.name} on ${shortDate(day)}`}
                        tabIndex={-1}
                        onClick={() => onAdd(e.id, day)}
                      />
                    </td>
                  )
                })}
              </tr>
            )
          })}
        </tbody>
      </table>
      <ul className={s.legend} aria-label="Legend">
        {LEAVE_TYPES.map((t) => (
          <li key={t.value}>
            <span className={`${s.swatch} ${s[t.value]}`} /> {t.label}
          </li>
        ))}
        <li>
          <span className={`${s.swatch} ${s.holidaySwatch}`} /> Public holiday
        </li>
        <li className={s.dimNote}>Click an empty day to add leave.</li>
      </ul>
    </div>
  )
}

function dayClass(day: string, holiday: PublicHoliday | undefined, today: string) {
  return (
    [weekdayOf(day) === 6 && s.sunday, holiday && s.holiday, day === today && s.today]
      .filter(Boolean)
      .join(' ') || undefined
  )
}

function MonthList({
  month,
  employees,
  leave,
  basis,
  holidays,
  onEdit,
}: {
  month: string
  employees: Employee[]
  leave: LeaveRecord[]
  basis: number
  holidays: PublicHoliday[]
  onEdit: (id: string) => void
}) {
  const days = daysInMonth(month)
  const items = leave
    .filter((l) => overlaps(l, { start: days[0], end: days.at(-1)! }))
    .sort(
      (a, b) =>
        a.start.localeCompare(b.start) ||
        nameOf(employees, a.employeeId).localeCompare(nameOf(employees, b.employeeId)),
    )
  const holidaySet = new Set(holidays.map((h) => h.date))
  if (!items.length) return <p className={s.dimNote}>Nobody is off in {monthName(month)}.</p>
  return (
    <ul className={s.rows} aria-label={`Leave in ${monthName(month)}`}>
      {items.map((l) => {
        const part = clampToYear(l, Number(month.slice(0, 4)))!
        // the year's holidays are loaded, so count inside this year only
        const count = countLeaveDays(part.start, part.end, basis, holidaySet).days
        const name = nameOf(employees, l.employeeId)
        return (
          <li key={l.id} className={s.row}>
            <span className={s.rowName}>{name}</span>
            <span>{range(l.start, l.end)}</span>
            <span className={s.rowMeta}>
              <Badge
                tone={
                  l.type === 'sick'
                    ? 'danger'
                    : (l.type ?? 'annual') === 'annual'
                      ? 'accent'
                      : 'neutral'
                }
              >
                {leaveLabel(l.type)}
              </Badge>
              <span className={s.dimNote}>
                {count} {count === 1 ? 'day' : 'days'}
                {part.start !== l.start || part.end !== l.end ? ` in ${month.slice(0, 4)}` : ''}
              </span>
            </span>
            {l.note ? <span className={s.note}>{l.note}</span> : <span />}
            <Button
              variant="ghost"
              aria-label={`Edit ${name}’s leave ${range(l.start, l.end)}`}
              onClick={() => onEdit(l.id)}
            >
              Edit
            </Button>
          </li>
        )
      })}
    </ul>
  )
}

function Balances({
  year,
  employees,
  basis,
}: {
  year: number
  employees: Employee[]
  basis: number
}) {
  const balances = useLeaveBalances(year)
  const byId = new Map((balances.data ?? []).map((b) => [b.employeeId, b]))
  const rows = employees.filter((e) => {
    const b = byId.get(e.id)
    return e.active !== false || (b && Object.values(b.byType).some(Boolean))
  })
  const anyAllowance = rows.some((e) => byId.get(e.id)?.allowance !== null)
  // with no allowances yet, a row of dashes and zeros says nothing: list who took leave
  const tookLeave = (id: string) => {
    const b = byId.get(id)
    return Boolean(b && (b.used || Object.values(b.byType).some(Boolean)))
  }
  const listed = anyAllowance ? rows : rows.filter((e) => tookLeave(e.id))
  const missing = rows.filter((e) => e.active !== false && byId.get(e.id)?.allowance == null)
  return (
    <section className={s.section} aria-labelledby="balances-title">
      <h2 id="balances-title">Balances {year}</h2>
      {balances.data && missing.length > 0 && (
        <AllowanceForAll
          year={year}
          employees={missing}
          everyone={missing.length === rows.length}
        />
      )}
      {!balances.data ? (
        <QueryState isPending={!balances.error} error={balances.error} />
      ) : (
        <>
          {listed.length === 0 ? (
            <p className={s.dim}>Nobody has taken leave in {year} yet.</p>
          ) : (
            <div className={s.tableWrap}>
              <table className={s.balances} aria-label={`Leave balances ${year}`}>
                <thead>
                  <tr>
                    <th scope="col">Trainer</th>
                    {anyAllowance && <th scope="col">Allowance</th>}
                    <th scope="col">Annual used</th>
                    {anyAllowance && <th scope="col">Left</th>}
                    <th scope="col">Sick</th>
                    <th scope="col">Other</th>
                  </tr>
                </thead>
                <tbody>
                  {listed.map((e) => {
                    const b = byId.get(e.id)
                    if (!b) return null
                    return (
                      <tr key={e.id}>
                        <th scope="row">
                          <Link to={`/employees/${e.id}`}>{e.name}</Link>
                        </th>
                        {anyAllowance && (
                          <td>
                            {b.allowance ?? (
                              <Link
                                to={`/employees/${e.id}`}
                                className={s.setLink}
                                aria-label={`Set ${e.name}’s allowance`}
                              >
                                Set
                              </Link>
                            )}
                          </td>
                        )}
                        <td>{b.used}</td>
                        {anyAllowance && (
                          <td
                            className={b.remaining !== null && b.remaining < 0 ? s.over : undefined}
                          >
                            {b.remaining ?? '–'}
                          </td>
                        )}
                        <td>{b.byType.sick ?? 0}</td>
                        <td>{b.byType.other ?? 0}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
          <p className={s.dimNote}>
            Days counted {basis === 5 ? 'Monday to Friday' : 'Monday to Saturday'} (change it in
            Settings); public holidays inside leave don’t count. Only annual leave uses the
            allowance.
            {anyAllowance && ' A different allowance for one trainer: set it on their page.'}
          </p>
        </>
      )}
    </section>
  )
}

/** One allowance for every trainer who has none yet, instead of setting each by hand. */
function AllowanceForAll({
  year,
  employees,
  everyone,
}: {
  year: number
  employees: Employee[]
  everyone: boolean
}) {
  const [days, setDays] = useState(20)
  const save = useSave(
    () =>
      Promise.all(
        employees.map((e) =>
          api.employees.put({ ...e, leaveAllowance: { ...e.leaveAllowance, [year]: days } }),
        ),
      ),
    [keys.employees, keys.leaveBalance],
  )
  return (
    <form
      className={s.allowanceAll}
      aria-label="Annual-leave allowance"
      onSubmit={(ev) => {
        ev.preventDefault()
        save.mutate(undefined)
      }}
    >
      <span>
        {everyone
          ? `How many days of annual leave does each trainer get in ${year}?`
          : `${employees.length} ${employees.length === 1 ? 'trainer has' : 'trainers have'} no allowance for ${year} yet.`}
      </span>
      <Stepper label="Days per year" value={days} onChange={setDays} max={60} />
      <Button type="submit" variant="secondary" disabled={save.isPending}>
        {everyone
          ? 'Set for everyone'
          : `Set for ${employees.length === 1 ? 'them' : `these ${employees.length}`}`}
      </Button>
      {save.error && <span className={s.over}>{errorMessage(save.error)}</span>}
    </form>
  )
}
