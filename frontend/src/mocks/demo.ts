/**
 * Extra data for `pnpm dev` only, so the Month and Week views have something to show
 * before Generate exists (3g): a little leave, a plan for this planning month and the
 * next, and this month's past weeks published. Tests build their own data instead.
 */
import { addDays, mondayOf, mondaysOf } from '../lib/roster'
import { addMonths } from '../lib/leave'
import type { MockDb } from './db'
import { fakePlan, fakePublication } from './fakePlan'

export function addDemoData(db: MockDb, today: string): void {
  if (db.employees.length < 3) return
  const monday = mondayOf(today)
  const [a, b] = [db.employees[1], db.employees[4]]
  db.leave.push(
    {
      id: 'demo1',
      employeeId: a.id,
      type: 'annual',
      start: addDays(monday, 1),
      end: addDays(monday, 3),
      note: '',
    },
    {
      id: 'demo2',
      employeeId: b.id,
      type: 'sick',
      start: addDays(monday, 7),
      end: addDays(monday, 7),
      note: '',
    },
  )
  const month = mondayOf(today).slice(0, 7)
  for (const m of [month, addMonths(month, 1)]) db.plans[m] = [fakePlan(db, m)]
  const plan = db.plans[month][0]
  plan.assignments[0].locked = true
  for (const week of mondaysOf(month).filter((w) => w < monday))
    db.publications.push(fakePublication(db, plan, week))
}
