import { describe, expect, it } from 'vitest'
import { addMonths, clampToYear, countLeaveDays, daysInMonth, overlapping, range } from './leave'

describe('leave days (FR-13)', () => {
  it('counts working days on the basis and skips public holidays', () => {
    // Fri 12/03/2027 – Fri 19/03/2027, Clean Monday on 15/03
    const holidays = new Set(['2027-03-15'])
    expect(countLeaveDays('2027-03-12', '2027-03-19', 5, holidays)).toEqual({
      days: 5,
      holidays: 1,
    })
    expect(countLeaveDays('2027-03-12', '2027-03-19', 6, holidays)).toEqual({
      days: 6,
      holidays: 1,
    })
    expect(countLeaveDays('2027-03-13', '2027-03-14', 5, new Set())).toEqual({
      days: 0,
      holidays: 0,
    })
  })

  it('splits leave at the year boundary', () => {
    expect(clampToYear({ start: '2026-12-28', end: '2027-01-04' }, 2027)).toEqual({
      start: '2027-01-01',
      end: '2027-01-04',
    })
    expect(clampToYear({ start: '2026-12-28', end: '2026-12-30' }, 2027)).toBeNull()
  })

  it('finds the same trainer’s overlapping leave only', () => {
    const all = [
      { id: 'a', employeeId: 'e1', start: '2027-02-01', end: '2027-02-05' },
      { id: 'b', employeeId: 'e2', start: '2027-02-01', end: '2027-02-05' },
    ]
    const draft = { employeeId: 'e1', start: '2027-02-05', end: '2027-02-08' }
    expect(overlapping(draft, all).map((l) => l.id)).toEqual(['a'])
    expect(overlapping({ ...draft, id: 'a' }, all)).toEqual([])
  })
})

describe('dates', () => {
  it('walks months and writes ranges as the manager does', () => {
    expect(addMonths('2026-12', 1)).toBe('2027-01')
    expect(addMonths('2027-01', -1)).toBe('2026-12')
    expect(daysInMonth('2028-02')).toHaveLength(29)
    expect(range('2027-02-17', '2027-02-17')).toBe('17/02')
    expect(range('2027-02-01', '2027-02-05')).toBe('01/02–05/02')
    expect(range('2026-12-28', '2027-01-04')).toBe('28/12/2026–04/01/2027')
  })
})
