/**
 * Where a dragged shift can go, for the mock API, the way the backend's ``drop_targets``
 * works: the same day the target takes it or trades shifts, another day the two trade
 * days. Each change is checked with the (mock) rule checker, so only as good as it.
 */
import type { Assignment, DropResponse, DropTarget, Violation } from '../api/types.gen'
import { shortDate, WEEKDAYS } from '../lib/format'
import { weekdayOf } from '../lib/leave'
import { coverage, missingHours, slotsFor } from '../lib/roster'
import type { MockDb } from './db'
import { fakeCheck } from './fakeCheck'
import { fitShift } from './fakeCover'

const key = (v: Violation) => `${v.code} ${v.employeeId} ${v.date} ${v.message}`
const day = (date: string) => `${WEEKDAYS[weekdayOf(date)]} ${shortDate(date)}`

export function fakeDrops(
  db: MockDb,
  month: string,
  plan: Assignment[],
  date: string,
  employeeId: string,
  dates: string[],
): DropResponse {
  const issues = (list: Assignment[]) => {
    const r = fakeCheck(db, month, list)
    return [...r.hard, ...r.warnings]
  }
  const known = new Set(issues(plan).map(key))
  const at = (id: string, d: string) => plan.find((a) => a.employeeId === id && a.date === d)
  const source = at(employeeId, date)!
  const who = db.employees.find((e) => e.id === employeeId)?.name ?? employeeId
  const shift = (a: { start: string; end: string }) => ({ start: a.start, end: a.end })
  const targets: DropTarget[] = []

  for (const e of db.employees.filter((x) => x.active !== false && x.id !== employeeId)) {
    for (const d of dates) {
      const theirs = at(e.id, d)
      let changes: Assignment[] = []
      let kind: DropTarget['kind'] = 'none'
      let reason: string | null = null
      if (d === date) {
        if (!theirs) {
          kind = 'give'
          changes = [{ employeeId: e.id, date, ...fitShift(db, date, source, e.contractHours) }]
        } else if (theirs.start === source.start && theirs.end === source.end) {
          reason = 'Already works the same shift'
        } else {
          kind = 'swap'
          changes = [
            { employeeId: e.id, date, ...shift(source) },
            { employeeId, date, ...shift(theirs) },
          ]
        }
      } else if (!theirs) reason = `${e.name} has no shift that day to swap`
      else if (at(e.id, date)) reason = `${e.name} already works ${day(date)}`
      else if (at(employeeId, d)) reason = `${who} already works ${day(d)}`
      else {
        kind = 'swap_days'
        changes = [
          { employeeId: e.id, date, ...shift(source) },
          { employeeId, date: d, ...shift(theirs) },
        ]
      }
      if (kind === 'none') {
        targets.push({ employeeId: e.id, date: d, kind, status: 'invalid', reason })
        continue
      }
      const involved = [employeeId, e.id]
      const days = [date, d]
      const trial = [
        ...plan.filter((a) => !(involved.includes(a.employeeId) && days.includes(a.date))),
        ...changes,
      ]
      const fresh = issues(trial).filter((v) => !known.has(key(v)))
      const missing = [...new Set(days)].reduce(
        (sum, x) =>
          sum + missingHours(coverage(x, trial, slotsFor(x, db.staffingCurve, db.overrides))),
        0,
      )
      targets.push({
        employeeId: e.id,
        date: d,
        kind,
        status: fresh.some((v) => v.severity === 'hard') ? 'invalid' : fresh.length ? 'cost' : 'ok',
        newViolations: fresh,
        missingHoursAfter: missing,
        changes,
      })
    }
  }
  return { date, employeeId, targets }
}
