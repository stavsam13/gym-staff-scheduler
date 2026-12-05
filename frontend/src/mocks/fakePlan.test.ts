import { describe, expect, it } from 'vitest'
import { hoursOf, mondayOf } from '../lib/roster'
import { createDb } from './db'
import { fakePlan } from './fakePlan'

describe('the mock API’s stand-in planner', () => {
  it('respects leave, days per week and shift length', () => {
    const db = createDb()
    db.leave.push({ id: 'l1', employeeId: 'e02', start: '2027-02-01', end: '2027-02-05' })
    const plan = fakePlan(db, '2027-02')
    expect(plan.dates).toHaveLength(24)
    expect(
      plan.assignments.filter((a) => a.employeeId === 'e02' && a.date <= '2027-02-05'),
    ).toEqual([])
    for (const e of db.employees) {
      const mine = plan.assignments.filter((a) => a.employeeId === e.id)
      expect(mine.every((a) => hoursOf(a) === e.contractHours)).toBe(true)
      const perWeek = new Map<string, number>()
      for (const a of mine) perWeek.set(mondayOf(a.date), (perWeek.get(mondayOf(a.date)) ?? 0) + 1)
      expect(Math.max(...perWeek.values())).toBeLessThanOrEqual(e.daysPerWeek ?? 5)
    }
    expect(plan.result?.summary).toHaveLength(db.employees.length)
  })
})
