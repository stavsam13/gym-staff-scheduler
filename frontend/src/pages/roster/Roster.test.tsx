import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PlanVersion } from '../../api/types.gen'
import { planningDates } from '../../lib/roster'
import { createDb, type MockDb } from '../../mocks/db'
import { fakePublication } from '../../mocks/fakePlan'
import { renderApp } from '../../test/render'
import { withDb } from '../../test/server'

/** February 2027: four weeks, 01/02–27/02. Manos works Monday 01/02, locked. */
function withPlan(): MockDb {
  const db = withDb(createDb())
  const plan: PlanVersion = {
    month: '2027-02',
    version: 2,
    basedOn: 1,
    source: 'edit',
    createdAt: '2027-02-09T14:05:00',
    dates: planningDates('2027-02'),
    assignments: [
      { employeeId: 'e01', date: '2027-02-01', start: '07:00', end: '15:00', locked: true },
      { employeeId: 'e01', date: '2027-02-09', start: '15:00', end: '23:00' },
      { employeeId: 'e03', date: '2027-02-04', start: '13:00', end: '21:00' },
    ],
    result: {
      violations: [
        {
          code: 'REST',
          message: 'Less than 11 hours of rest before this shift',
          employeeId: 'e03',
          date: '2027-02-04',
          severity: 'hard',
        },
      ],
    },
  }
  db.plans['2027-02'] = [{ ...plan, version: 1, source: 'generate' }, plan]
  db.leave.push({
    id: 'l1',
    employeeId: 'e02',
    type: 'annual',
    start: '2027-02-02',
    end: '2027-02-03',
  })
  db.rules.push({
    id: 'r1',
    employeeId: 'e04',
    type: 'UNAVAILABLE_DATE',
    from: '2027-02-05',
    params: { away: true },
  })
  db.employees[0].leaveAllowance = { '2027': 20 }
  db.publications.push(fakePublication(db, plan, '2027-02-01'))
  db.publications[0].publishedAt = '2027-02-06T09:00:00'
  return db
}

const row = (name: string) => screen.getByRole('link', { name }).closest('tr')!
const cell = (name: string, index: number) => row(name).querySelectorAll('td')[index]

describe('Month and Week views', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-02-10T10:00:00') })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows the month’s newest version as trainers × days', async () => {
    withPlan()
    renderApp('/month')
    expect(await screen.findByRole('table', { name: 'Roster for February 2027' })).toBeDefined()
    expect(
      screen.getByText('4 weeks, 01/02–27/02 · Version 2, edited 09/02 at 14:05'),
    ).toBeDefined()
    expect(
      screen.getAllByRole('columnheader', { name: /^Published v1 · 06\/02.*open/ }),
    ).toHaveLength(1)
    expect(screen.getAllByRole('columnheader', { name: /^Draft.*open/ })).toHaveLength(1)
    // weeks with no shift at all are not planned yet: blank, with no coverage alarm
    expect(screen.getAllByRole('columnheader', { name: /^Not planned yet.*open/ })).toHaveLength(2)
    expect(cell('Manos', 12).textContent).toBe('')
    expect(
      screen.getByRole('button', { name: 'Coverage Mon 15/02: not planned yet' }),
    ).toBeDefined()

    const monday = cell('Manos', 0)
    expect(monday.textContent).toBe('07–15')
    expect(within(monday).getByRole('img', { name: 'locked' })).toBeDefined()
    expect(cell('Manos', 1).textContent).toBe('ΡΕΠΟ')
    expect(row('Manos').querySelector('td:last-child')!.textContent).toBe('16h2d')
    expect(row('Manos').querySelector('th')!.textContent).toBe('Manos20d')

    expect(cell('Daphne', 1).textContent).toBe('ΑΔΕΙΑ')
    expect(cell('Giorgos', 4).textContent).toBe('AWAY')
    const rest = cell('Fotis', 3)
    expect(within(rest).getByRole('img', { name: 'warning' })).toBeDefined()
    expect(rest.getAttribute('title')).toContain('Less than 11 hours of rest')
  })

  it('opens a day hour by hour from the coverage row', async () => {
    withPlan()
    const user = userEvent.setup()
    renderApp('/month')
    const coverage = await screen.findByRole('button', {
      name: /^Coverage Mon 01\/02: \d trainers? short 07–/,
    })
    await user.click(coverage)
    const day = screen.getByRole('region', { name: 'Monday 01/02/2027 hour by hour' })
    expect(
      within(day).getByText(/^\d trainers? short 07–\d\d(, \d short \d\d–\d\d)*\.$/),
    ).toBeDefined()
    const first = within(day).getByRole('rowheader', { name: '07:00–08:00' }).closest('tr')!
    expect([...first.querySelectorAll('td')].map((td) => td.textContent)).toEqual([
      '3',
      '1 (-2)',
      'Manos',
    ])
    await user.click(within(day).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('region', { name: /hour by hour/ })).toBeNull()
  })

  it('says when a month has no plan, and moves between months', async () => {
    withPlan()
    const user = userEvent.setup()
    renderApp('/month')
    await screen.findByRole('table', { name: 'Roster for February 2027' })
    await user.click(screen.getByRole('button', { name: 'Next month' }))
    expect(await screen.findByText('5 weeks, 01/03–03/04 · No plan yet')).toBeDefined()
    expect(screen.getAllByRole('columnheader', { name: /^Not planned yet/ })).toHaveLength(5)
    expect(screen.getByRole('form', { name: 'Plan' })).toBeDefined()
    await user.click(screen.getByRole('button', { name: 'This month' }))
    expect(await screen.findByRole('table', { name: 'Roster for February 2027' })).toBeDefined()
  })

  it('shows this week, its status, and moves between weeks', async () => {
    withPlan()
    const user = userEvent.setup()
    renderApp('/week')
    expect(await screen.findByRole('heading', { name: '08/02–13/02/2027' })).toBeDefined()
    expect(await screen.findByRole('table', { name: 'Roster for the week of 08/02' })).toBeDefined()
    expect(cell('Manos', 1).textContent).toBe('15–23')
    expect(row('Manos').querySelector('td:last-child')!.textContent).toBe('8h1d')
    expect(screen.getByText('Draft, not shared yet')).toBeDefined()

    await user.click(screen.getByRole('button', { name: 'Previous week' }))
    expect(await screen.findByRole('heading', { name: '01/02–06/02/2027' })).toBeDefined()
    expect(await screen.findByText('Published v1 · 06/02')).toBeDefined()
    // further back: a week that is over and was never planned isn't offered for planning
    await user.click(screen.getByRole('button', { name: 'Previous week' }))
    expect(await screen.findByRole('heading', { name: '25/01–30/01/2027' })).toBeDefined()
    expect(await screen.findByText('This week is over.')).toBeDefined()
    expect(screen.queryByRole('heading', { name: 'Plan this week' })).toBeNull()

    await user.click(screen.getByRole('button', { name: 'This week' }))
    await user.click(screen.getByRole('button', { name: 'Next week' }))
    await user.click(screen.getByRole('button', { name: 'Next week' }))
    await user.click(screen.getByRole('button', { name: 'Next week' }))
    expect(await screen.findByRole('heading', { name: '01/03–06/03/2027' })).toBeDefined()
    expect(screen.getByText('Not planned yet')).toBeDefined()
    expect(screen.getByRole('heading', { name: 'Plan this week' })).toBeDefined()
  })
})
