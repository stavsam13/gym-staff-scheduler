import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { requestRule, unmetDays } from '../../lib/requests'
import { createDb, type MockDb } from '../../mocks/db'
import { fakeAssignments, planVersion } from '../../mocks/fakePlan'
import { renderApp } from '../../test/render'
import { withDb } from '../../test/server'

const WED = '2027-02-03'

/** February 2027, fully planned by the mock planner. */
function withPlan(): MockDb {
  const db = withDb(createDb())
  const list = fakeAssignments(db, '2027-02')
  db.plans['2027-02'] = [planVersion(db, '2027-02', list, 'generate', null, '2027-02-01T09:00')]
  return db
}

/** Someone on a morning shift on Wednesday. */
const morningOn = (db: MockDb, date: string) => {
  const a = db.plans['2027-02'][0].assignments.find((x) => x.date === date && x.start < '12:00')!
  return { ...a, name: db.employees.find((e) => e.id === a.employeeId)!.name }
}

describe('Change requests (FR-22b)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-02-02T10:00:00') })
    vi.spyOn(window, 'confirm').mockReturnValue(true)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('adds a request from a cell, then re-plans the week to meet it', async () => {
    const db = withPlan()
    const who = morningOn(db, WED)
    const user = userEvent.setup()
    renderApp('/week?week=2027-02-01')
    await user.click(
      await screen.findByRole('button', { name: new RegExp(`^${who.name}, Wed 03/02`) }),
    )
    await user.click(screen.getByRole('button', { name: 'Add a change request' }))

    const form = await screen.findByRole('form', { name: 'New change request' })
    expect(within(form).getByRole('combobox', { name: 'Who' })).toHaveProperty(
      'value',
      who.employeeId,
    )
    expect(within(form).getByRole('combobox', { name: 'Day' })).toHaveProperty('value', WED)
    await user.click(within(form).getByRole('radio', { name: /^No morning shift/ }))
    expect(within(form).getByRole('radio', { name: 'Must' })).toHaveProperty('ariaChecked', 'true')
    await user.click(within(form).getByRole('button', { name: 'Add request' }))

    const panel = screen.getByRole('region', { name: 'Change requests' })
    expect(await within(panel).findByText('✕ Not met yet')).toBeDefined()
    expect(within(panel).getByText(/1 of 1 not met in the plan yet/)).toBeDefined()
    expect(db.rules).toMatchObject([
      {
        employeeId: who.employeeId,
        type: 'AVOID_FAMILY',
        params: { family: 'morning' },
        from: WED,
        to: WED,
        hard: true,
        request: true,
      },
    ])

    await user.click(within(panel).getByRole('button', { name: 'Re-plan this week' }))
    expect(await screen.findByText('The week of 01/02 is re-planned.')).toBeDefined()
    expect(screen.getAllByText(/The change request is met\./).length).toBeGreaterThan(0)
    const after1 = screen.getByRole('region', { name: 'Change requests' })
    expect(await within(after1).findByText('✓ Met')).toBeDefined()
    expect(screen.queryByRole('form', { name: 'New change request' })).toBeNull()
    expect(screen.getByRole('region', { name: 'What the re-plan changed' })).toBeDefined()

    const [v1, v2] = db.plans['2027-02']
    expect(v2.weeks).toEqual(['2027-02-01'])
    const after = v2.assignments.find((a) => a.employeeId === who.employeeId && a.date === WED)
    expect(after === undefined || after.start >= '12:00').toBe(true)
    // the other weeks are as they were
    const later = (list: typeof v1.assignments) => list.filter((a) => a.date > '2027-02-06')
    expect(later(v2.assignments)).toEqual(later(v1.assignments))
  })

  it('adds an every-week day off and removes it again', async () => {
    const db = withPlan()
    const user = userEvent.setup()
    renderApp('/week?week=2027-02-01')
    const panel = await screen.findByRole('region', { name: 'Change requests' })
    expect(within(panel).getByText(/Did a trainer ask for a change/)).toBeDefined()
    await user.click(within(panel).getByRole('button', { name: 'Add a request' }))
    const form = within(panel).getByRole('form', { name: 'New change request' })
    await user.selectOptions(within(form).getByRole('combobox', { name: 'Who' }), 'e02')
    await user.selectOptions(within(form).getByRole('combobox', { name: 'Day' }), '2027-02-05')
    await user.click(within(form).getByRole('radio', { name: 'If possible' }))
    await user.click(within(form).getByRole('checkbox', { name: /Every week \(every Friday\)/ }))
    await user.click(within(form).getByRole('button', { name: 'Add request' }))

    expect(await within(panel).findByText(/Every Friday/)).toBeDefined()
    expect(within(panel).getByText('If possible')).toBeDefined()
    expect(db.rules).toMatchObject([
      { employeeId: 'e02', type: 'NEVER_WEEKDAY', params: { weekdays: [4] }, hard: false },
    ])
    expect(db.rules[0].from).toBeUndefined()

    await user.click(within(panel).getByRole('button', { name: /^Remove request: / }))
    await vi.waitFor(() => expect(db.rules).toHaveLength(0))
  })

  it('opens the request form on the Week page from a cell of the Month', async () => {
    const db = withPlan()
    const who = morningOn(db, WED)
    const user = userEvent.setup()
    renderApp('/month')
    await user.click(
      await screen.findByRole('button', { name: new RegExp(`^${who.name}, Wed 03/02`) }),
    )
    await user.click(screen.getByRole('button', { name: 'Add a change request' }))
    const form = await screen.findByRole('form', { name: 'New change request' })
    expect(screen.getByRole('heading', { name: '01/02–06/02/2027' })).toBeDefined()
    expect(within(form).getByRole('combobox', { name: 'Day' })).toHaveProperty('value', WED)
  })

  it('asks to save or discard unsaved changes before re-planning', async () => {
    const db = withPlan()
    const who = morningOn(db, WED)
    db.rules.push({
      id: 'r1',
      ...requestRule({
        employeeId: who.employeeId,
        date: WED,
        kind: 'dayOff',
        must: true,
        everyWeek: false,
      }),
    })
    const user = userEvent.setup()
    renderApp('/week?week=2027-02-01')
    await user.click(
      await screen.findByRole('button', { name: new RegExp(`^${who.name}, Wed 03/02`) }),
    )
    await user.selectOptions(screen.getByRole('combobox', { name: 'Shift' }), '')
    const panel = screen.getByRole('region', { name: 'Change requests' })
    // taking the shift away by hand meets the request, but it's unsaved
    const after1 = screen.getByRole('region', { name: 'Change requests' })
    expect(await within(after1).findByText('✓ Met')).toBeDefined()
    expect(screen.queryByRole('form', { name: 'New change request' })).toBeNull()
    expect(within(panel).getByRole('button', { name: 'Re-plan this week' })).toHaveProperty(
      'disabled',
      true,
    )
    expect(within(panel).getByText(/Save or discard your changes first/)).toBeDefined()
  })
})

describe('requestRule and unmetDays', () => {
  const base = { employeeId: 'e01', date: WED, must: false, everyWeek: false }

  it('stores each request as a limitation', () => {
    expect(requestRule({ ...base, kind: 'dayOff' })).toMatchObject({
      type: 'UNAVAILABLE_DATE',
      from: WED,
      to: WED,
      hard: false,
      weight: 100,
      request: true,
    })
    expect(requestRule({ ...base, kind: 'noNights', everyWeek: true })).toMatchObject({
      type: 'AVOID_FAMILY',
      params: { family: 'night', onWeekdays: [2] },
    })
    expect(requestRule({ ...base, kind: 'shift', shift: '09:00-17:00' })).toMatchObject({
      type: 'PINNED_ASSIGNMENT',
      hard: true,
      params: { date: WED, start: '09:00', end: '17:00' },
    })
  })

  it('finds the days the plan does not meet', () => {
    const rule = { id: 'r', ...requestRule({ ...base, kind: 'noMornings', everyWeek: true }) }
    const dates = ['2027-02-03', '2027-02-10']
    const plan = [
      { employeeId: 'e01', date: '2027-02-03', start: '15:00', end: '23:00' },
      { employeeId: 'e01', date: '2027-02-10', start: '07:00', end: '15:00' },
    ]
    expect(unmetDays(rule, plan, dates)).toEqual(['2027-02-10'])
  })
})
