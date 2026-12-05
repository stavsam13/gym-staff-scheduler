import { describe, expect, it } from 'vitest'
import type { Rule } from '../api/types.gen'
import { describeRule, hardByDefaultFor, isHard, ruleDates } from './rules'

const rule = (type: Rule['type'], params: Rule['params'] = {}, extra: Partial<Rule> = {}): Rule => ({
  id: 'r1',
  employeeId: 'e1',
  type,
  params,
  ...extra,
})

describe('rules in plain words', () => {
  it('describes each kind of limitation', () => {
    const names = (id: string) => ({ e2: 'Daphne' })[id] ?? id
    expect(describeRule(rule('FAMILY_ONLY', { family: 'morning' }))).toBe('Mornings only')
    expect(describeRule(rule('FAMILY_ONLY', { family: 'night' }))).toBe('Nights only')
    expect(describeRule(rule('ALLOWED_SHIFTS', { shifts: ['16:00-22:00', '17:00-23:00'] }))).toBe(
      'Only 16:00–22:00 or 17:00–23:00',
    )
    expect(describeRule(rule('NEVER_WEEKDAY', { weekdays: [5] }))).toBe('Never on Saturday')
    expect(describeRule(rule('NEVER_WEEKDAY', { weekdays: [0, 4] }))).toBe('Never on Mon, Fri')
    expect(describeRule(rule('FIXED_DAY_OFF', { weekday: 2 }))).toBe('Day off every Wednesday')
    expect(describeRule(rule('UNAVAILABLE_DATE', { away: false }, { from: '2027-02-01' }))).toBe(
      'Can’t work 01/02',
    )
    expect(
      describeRule(rule('UNAVAILABLE_DATE', { away: true }, { from: '2027-02-01', to: '2027-02-03' })),
    ).toBe('Away 01/02–03/02 (counts as worked)')
    expect(describeRule(rule('MAX_NIGHTS_WEEK', { max: 3 }))).toBe('At most 3 nights a week')
    expect(describeRule(rule('NOT_WITH', { otherEmployeeId: 'e2' }), names)).toBe('Not with Daphne')
  })

  it('knows which limitations are hard by default (from the solver)', () => {
    expect(hardByDefaultFor('NEVER_WEEKDAY')).toBe(true)
    expect(hardByDefaultFor('FIXED_DAY_OFF')).toBe(false)
    expect(isHard(rule('FIXED_DAY_OFF'))).toBe(false)
    expect(isHard(rule('FIXED_DAY_OFF', {}, { hard: true }))).toBe(true)
  })

  it('shows date ranges', () => {
    expect(ruleDates(rule('FAMILY_ONLY', {}, { from: '2027-01-04' }))).toBe('from 04/01')
    expect(ruleDates(rule('FAMILY_ONLY', {}, { from: '2027-01-04', to: '2027-01-31' }))).toBe(
      '04/01–31/01',
    )
    expect(ruleDates(rule('FAMILY_ONLY'))).toBe('')
  })
})
