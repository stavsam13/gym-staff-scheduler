import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { copyWeek, differencesFromLastWeek, plannedWeeks } from '../../lib/lastWeek'
import { createDb, type MockDb } from '../../mocks/db'
import { fakeAssignments, planVersion } from '../../mocks/fakePlan'
import { renderApp } from '../../test/render'
import { withDb } from '../../test/server'

/** February 2027 v1 with only its first week (01/02–06/02) planned. */
function withFirstWeek(): MockDb {
  const db = withDb(createDb())
  const week1 = fakeAssignments(db, '2027-02', [], 0, { weeks: ['2027-02-01'] })
  db.plans['2027-02'] = [planVersion(db, '2027-02', week1, 'generate', null, '2027-02-01T09:00')]
  return db
}

describe('Week by week (FR-22a)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-02-03T10:00:00') })
    vi.spyOn(window, 'confirm').mockReturnValue(true)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('plans the next week from last week on the Month page', async () => {
    const db = withFirstWeek()
    const user = userEvent.setup()
    renderApp('/month')
    const form = await screen.findByRole('form', { name: 'Plan' })
    expect(within(form).getByRole('radio', { name: /One week/ })).toHaveProperty('checked', true)
    expect(within(form).getByRole('combobox', { name: 'Week' })).toHaveProperty(
      'value',
      '2027-02-08',
    )
    const last = within(form).getByRole('radio', { name: /Last week’s shifts/ })
    await vi.waitFor(() => expect(last).toHaveProperty('checked', true))
    expect(within(form).getByText(/from the week of 01\/02 on the same weekday/)).toBeDefined()

    await user.click(within(form).getByRole('button', { name: 'Plan the week of 08/02' }))
    expect(await screen.findByText('The week of 08/02 is planned.')).toBeDefined()
    expect((await screen.findAllByText(/Started from the week of 01\/02/)).length).toBeGreaterThan(
      0,
    )
    const v2 = db.plans['2027-02'][1]
    expect(v2.weeks).toEqual(['2027-02-08'])
    expect(v2.followLastWeek).toBe(true)
    expect([...plannedWeeks(v2.assignments)].sort()).toEqual(['2027-02-01', '2027-02-08'])
    expect(screen.getByRole('link', { name: 'Open the week of 08/02' })).toHaveProperty(
      'href',
      expect.stringContaining('/week?week=2027-02-08&compare=last'),
    )
    // the panel moves on to the next week not planned yet
    expect(
      within(await screen.findByRole('form', { name: 'Plan' })).getByRole('combobox', {
        name: 'Week',
      }),
    ).toHaveProperty('value', '2027-02-15')
  })

  it('plans the rest of the month in one go, keeping the planned week', async () => {
    const db = withFirstWeek()
    const user = userEvent.setup()
    renderApp('/month')
    const form = await screen.findByRole('form', { name: 'Plan' })
    await user.click(within(form).getByRole('radio', { name: /All 3 weeks not planned yet/ }))
    await user.click(within(form).getByRole('radio', { name: /A fresh plan/ }))
    await user.click(within(form).getByRole('button', { name: 'Plan 3 weeks' }))
    expect(await screen.findByText('3 weeks are planned.')).toBeDefined()
    const [v1, v2] = db.plans['2027-02']
    const week1 = (list: typeof v1.assignments) => list.filter((a) => a.date <= '2027-02-06')
    expect(week1(v2.assignments)).toEqual(week1(v1.assignments))
    expect(plannedWeeks(v2.assignments).size).toBe(4)
    expect(screen.queryByRole('form', { name: 'Plan' })).toBeNull()
  })

  it('copies last week as it is on the Week page, then compares with it', async () => {
    const db = withFirstWeek()
    // Manos (e01) is on leave on Wednesday of the week being planned
    db.leave.push({
      id: 'l1',
      employeeId: 'e01',
      type: 'annual',
      start: '2027-02-10',
      end: '2027-02-10',
    })
    const manosWorkedWednesday = db.plans['2027-02'][0].assignments.some(
      (a) => a.employeeId === 'e01' && a.date === '2027-02-03',
    )
    const user = userEvent.setup()
    renderApp('/week?week=2027-02-08')
    expect(await screen.findByRole('heading', { name: 'Plan this week' })).toBeDefined()
    expect(screen.getByRole('columnheader', { name: 'Not planned yet' })).toBeDefined()

    await user.click(await screen.findByRole('button', { name: 'Copy last week as it is' }))
    expect(await screen.findByText(/^Copied the week of 01\/02 into this week: \d+ shifts\.$/))
    if (manosWorkedWednesday) expect(screen.getByText('Manos, Wed 10/02: on leave')).toBeDefined()
    // nothing is saved yet, and the panel steps aside while the copy is unsaved
    expect(db.plans['2027-02']).toHaveLength(1)
    expect(screen.queryByRole('form', { name: 'Plan' })).toBeNull()
    const bar = screen.getByRole('region', { name: 'Edit the plan' })
    await user.click(within(bar).getByRole('button', { name: 'Save as version 2' }))
    await vi.waitFor(() => expect(db.plans['2027-02']).toHaveLength(2))

    await user.click(await screen.findByRole('button', { name: 'Compare with last week' }))
    const panel = screen.getByRole('region', { name: 'Different from last week' })
    if (manosWorkedWednesday)
      expect(within(panel).getByText(/Wed 10\/02: \d\d–\d\d → ΡΕΠΟ/)).toBeDefined()
    else expect(within(panel).getByText(/same shifts as in the week of 01\/02/)).toBeDefined()
  })

  it('starts a month with no plan by copying the last week of the month before', async () => {
    const db = withDb(createDb())
    db.plans['2027-01'] = [
      planVersion(db, '2027-01', fakeAssignments(db, '2027-01'), 'generate', null),
    ]
    const user = userEvent.setup()
    renderApp('/week?week=2027-02-01')
    await user.click(await screen.findByRole('button', { name: 'Copy last week as it is' }))
    const bar = await screen.findByRole('region', { name: 'Edit the plan' })
    await user.click(within(bar).getByRole('button', { name: 'Save as version 1' }))
    await vi.waitFor(() => expect(db.plans['2027-02']).toHaveLength(1))
    expect(db.plans['2027-02'][0].basedOn).toBeNull()
    expect(db.plans['2027-02'][0].assignments.length).toBeGreaterThan(0)
  })
})

describe('copyWeek and differencesFromLastWeek', () => {
  const db = createDb()
  const ctx = { ...db, curve: db.staffingCurve }
  const shift = (employeeId: string, date: string, start = '07:00', end = '15:00') => ({
    employeeId,
    date,
    start,
    end,
  })

  it('moves shifts a week on and leaves out what no longer fits', () => {
    const leave = [{ id: 'l', employeeId: 'e02', start: '2027-02-09', end: '2027-02-09' }]
    const { assignments, skipped } = copyWeek(
      [
        shift('e01', '2027-02-01'),
        shift('e02', '2027-02-02'),
        shift('e03', '2027-02-03', '07:00', '11:00'),
      ],
      '2027-02-08',
      { ...ctx, leave },
    )
    expect(assignments).toEqual([shift('e01', '2027-02-08')])
    expect(skipped.map((x) => x.reason)).toEqual(['on leave', 'contract is now 8h'])
  })

  it('lists the days that differ from the same weekday last week', () => {
    const reference = [shift('e01', '2027-02-01'), shift('e02', '2027-02-02')]
    const now = [shift('e01', '2027-02-08', '15:00', '23:00'), shift('e02', '2027-02-09')]
    expect(differencesFromLastWeek(now, reference, '2027-02-08')).toEqual([
      { employeeId: 'e01', date: '2027-02-08', before: '07:00-15:00', after: '15:00-23:00' },
    ])
  })
})
