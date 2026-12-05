import { describe, expect, it } from 'vitest'
import seed from '../mocks/seed.json'
import type { Employee, Slot } from '../api/types.gen'
import { contractMix, longDate, monthName, openingHours, planningMonth, shortDate } from './format'

describe('format', () => {
  it('writes dates as dd/mm', () => {
    expect(shortDate('2027-02-01')).toBe('01/02')
    expect(longDate(new Date(2027, 1, 1))).toBe('Monday 01/02/2027')
  })

  it('summarises opening hours from the staffing curve', () => {
    expect(openingHours(seed.staffingCurve as Record<string, Slot[]>)).toEqual([
      'Mon–Fri 07:00–23:00',
      'Sat 10:00–18:00',
      'Sun closed',
    ])
  })

  it('summarises contract hours', () => {
    expect(contractMix(seed.employees as Employee[])).toBe('11 × 8h, 2 × 7h, 2 × 6h')
  })

  it('puts a day in the month of its week’s Monday', () => {
    expect(planningMonth(new Date(2027, 2, 3))).toBe('2027-03') // Wed 3 March
    expect(planningMonth(new Date(2027, 4, 1))).toBe('2027-04') // Sat 1 May: week of Mon 26 April
    expect(monthName('2027-02')).toBe('February 2027')
  })
})
