import { describe, expect, it } from 'vitest'
import type { Assignment, Slot } from '../api/types.gen'
import {
  cellOf,
  coverage,
  currentWeek,
  gapText,
  missingHours,
  peakMissing,
  mondaysOf,
  planningDates,
  shiftLabel,
  slotsFor,
  totalsOf,
} from './roster'

const a = (employeeId: string, date: string, start: string, end: string): Assignment => ({
  employeeId,
  date,
  start,
  end,
})

describe('roster', () => {
  it('builds planning months from the weeks whose Monday is in the month (D21)', () => {
    expect(mondaysOf('2027-02')).toEqual(['2027-02-01', '2027-02-08', '2027-02-15', '2027-02-22'])
    const december = planningDates('2026-12')
    expect(december[0]).toBe('2026-12-07')
    expect(december.at(-1)).toBe('2027-01-02')
    expect(december).toHaveLength(24)
    expect(planningDates('2027-03')).toHaveLength(30)
  })

  it('shows the week a day is in, and the next one on a Sunday', () => {
    expect(currentWeek('2027-02-10')).toBe('2027-02-08')
    expect(currentWeek('2027-02-08')).toBe('2027-02-08')
    expect(currentWeek('2027-02-14')).toBe('2027-02-15')
  })

  it('labels shifts like the manager writes them', () => {
    expect(shiftLabel('07:00', '15:00')).toBe('07–15')
    expect(shiftLabel('07:30', '15:30')).toBe('07:30–15:30')
  })

  it('counts an hour only when a shift spans all of it, like the checker', () => {
    const slots: Slot[] = [
      { hour: 7, minStaff: 2 },
      { hour: 8, minStaff: 1 },
      { hour: 15, minStaff: 1 },
    ]
    const day = [a('e1', '2027-02-01', '07:00', '15:00'), a('e2', '2027-02-01', '07:30', '15:30')]
    const hours = coverage('2027-02-01', day, slots)
    expect(hours.map((h) => h.onDuty)).toEqual([['e1'], ['e1', 'e2'], []])
    expect(missingHours(hours)).toBe(2)
  })

  it('uses a date override before the weekday curve', () => {
    const curve = { '0': [{ hour: 7, minStaff: 3 }] }
    expect(slotsFor('2027-02-01', curve)).toHaveLength(1)
    expect(slotsFor('2027-02-01', curve, [{ date: '2027-02-01', closed: true }])).toEqual([])
    expect(
      slotsFor('2027-02-01', curve, [{ date: '2027-02-01', slots: [{ hour: 9, minStaff: 1 }] }]),
    ).toEqual([{ hour: 9, minStaff: 1 }])
  })

  it('tells shift, leave, away and day off apart', () => {
    const shifts = [a('e1', '2027-02-02', '07:00', '15:00')]
    const leave = [{ id: 'l', employeeId: 'e1', start: '2027-02-01', end: '2027-02-03' }]
    const rules = [
      {
        id: 'r',
        employeeId: 'e2',
        type: 'UNAVAILABLE_DATE' as const,
        from: '2027-02-01',
        params: { away: true },
      },
    ]
    expect(cellOf('e1', '2027-02-02', shifts, leave, rules).kind).toBe('shift')
    expect(cellOf('e1', '2027-02-01', shifts, leave, rules).kind).toBe('leave')
    expect(cellOf('e2', '2027-02-01', shifts, leave, rules).kind).toBe('away')
    expect(cellOf('e2', '2027-02-02', shifts, leave, rules).kind).toBe('off')
    expect(totalsOf('e1', ['2027-02-02'], shifts)).toEqual({ hours: 8, days: 1 })
  })
})

describe('gapText', () => {
  const hour = (h: number, required: number, onDuty: number) => ({
    hour: h,
    required,
    priority: 'normal' as const,
    onDuty: Array.from({ length: onDuty }, (_, i) => `e${i}`),
  })

  it('says how many trainers are missing and when, in one stretch per gap', () => {
    const day = [hour(9, 2, 2), hour(10, 3, 2), hour(11, 3, 2), hour(18, 4, 2), hour(19, 4, 2)]
    expect(gapText(day)).toBe('1 trainer short 10–12, 2 short 18–20')
    expect(peakMissing(day)).toBe(2)
    expect(missingHours(day)).toBe(6)
  })

  it('is empty when every hour has its minimum', () => {
    expect(gapText([hour(9, 2, 3)])).toBe('')
    expect(peakMissing([hour(9, 2, 3)])).toBe(0)
  })
})
