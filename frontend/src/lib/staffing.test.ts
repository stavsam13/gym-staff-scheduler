import { describe, expect, it } from 'vitest'
import type { Employee, ShiftType, Slot } from '../api/types.gen'
import seed from '../mocks/seed.json'
import {
  compactDays,
  dayNeed,
  openRange,
  outsideOpening,
  reshapeDay,
  shiftHours,
  suggestName,
  weekCapacity,
  weekNeed,
  type Curve,
} from './staffing'

const curve = seed.staffingCurve as Curve

describe('staffing helpers', () => {
  it('shows weekdays compactly', () => {
    expect(compactDays([0, 1, 2, 3, 4])).toBe('Mon–Fri')
    expect(compactDays([5])).toBe('Sat')
    expect(compactDays([0, 2, 4])).toBe('Mon, Wed, Fri')
    expect(compactDays([0, 1, 5])).toBe('Mon, Tue, Sat')
    expect(compactDays([4, 0, 1, 2, 5])).toBe('Mon–Wed, Fri, Sat')
  })

  it('suggests shift names', () => {
    expect(suggestName('07:00', '15:00', [0, 1, 2, 3, 4])).toBe('07-15')
    expect(suggestName('10:00', '18:00', [5])).toBe('Sat 10-18')
    expect(shiftHours({ start: '16:00', end: '22:00' })).toBe(6)
  })

  it('compares the week’s need with the trainers’ capacity (PRD §13 Q6)', () => {
    expect(dayNeed(curve['0'])).toBe(98)
    expect(weekNeed(curve)).toBe(530)
    expect(weekCapacity(seed.employees as Employee[])).toBe(570)
  })

  it('reshapes opening hours', () => {
    const sat = curve['5'] as Slot[]
    expect(openRange(sat)).toEqual([10, 18])
    const longer = reshapeDay(sat, 9, 19)
    expect(longer.map((s) => s.hour)).toEqual([9, 10, 11, 12, 13, 14, 15, 16, 17, 18])
    expect(longer[0]).toEqual({ hour: 9, minStaff: 5, priority: 'normal' })
    expect(reshapeDay(sat, 12, 14).map((s) => s.hour)).toEqual([12, 13])
    expect(openRange([])).toBeNull()
  })

  it('finds shifts outside opening hours', () => {
    const st: ShiftType = { id: 'x', name: '07-15', start: '07:00', end: '15:00', weekdays: [0, 5, 6] }
    expect(outsideOpening(st, curve)).toEqual([5, 6])
  })
})
