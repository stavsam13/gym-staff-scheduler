import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PlanVersion } from '../../api/types.gen'
import { planningDates } from '../../lib/roster'
import { createDb, type MockDb } from '../../mocks/db'
import { fakePlan } from '../../mocks/fakePlan'
import { renderApp } from '../../test/render'
import { withDb } from '../../test/server'

/** February 2027 v1: Manos works Mon 01/02 07–15 and Tue 09/02 15–23. */
function withPlan(): MockDb {
  const db = withDb(createDb())
  const plan: PlanVersion = {
    month: '2027-02',
    version: 1,
    basedOn: null,
    source: 'generate',
    createdAt: '2027-02-09T14:05:00',
    dates: planningDates('2027-02'),
    assignments: [
      { employeeId: 'e01', date: '2027-02-01', start: '07:00', end: '15:00' },
      { employeeId: 'e01', date: '2027-02-09', start: '15:00', end: '23:00' },
    ],
    result: { violations: [] },
  }
  db.plans['2027-02'] = [plan]
  return db
}

const cellButton = (name: RegExp) => screen.findByRole('button', { name })
const editBar = () => screen.getByRole('region', { name: 'Edit the plan' })

describe('Generating and editing a plan', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-02-10T10:00:00') })
    vi.spyOn(window, 'confirm').mockReturnValue(true)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('generates the first plan of a month', async () => {
    const db = withDb(createDb())
    const user = userEvent.setup()
    renderApp('/month')
    const form = await screen.findByRole('form', { name: 'Plan' })
    // nothing before February to start from: "Last week’s shifts" is off
    expect(await within(form).findByText(/has no shifts to start from/)).toBeDefined()
    expect(within(form).getByRole('radio', { name: /Last week’s shifts/ })).toHaveProperty(
      'disabled',
      true,
    )
    await user.click(within(form).getByRole('radio', { name: /The whole month \(4 weeks\)/ }))
    await user.click(within(form).getByRole('button', { name: 'Plan all of February 2027' }))
    expect(await screen.findByText('February 2027 is planned.')).toBeDefined()
    expect(await screen.findByRole('table', { name: 'Roster for February 2027' })).toBeDefined()
    expect(db.plans['2027-02']).toHaveLength(1)
    expect(screen.getByRole('heading', { name: 'Warnings' })).toBeDefined()
    expect(screen.getByText('Made by the mock API’s simple fill, not the real planner.'))
  })

  it('edits a cell, warns live, and saves it as the next version', async () => {
    const db = withPlan()
    const user = userEvent.setup()
    renderApp('/week?week=2027-02-08')
    await user.click(await cellButton(/^Petros, Wed 10\/02: day off/))
    const shift = within(editBar()).getByLabelText('Shift')
    expect(within(editBar()).getByText('Petros · Wed 10/02')).toBeDefined()
    await user.selectOptions(shift, '07:00-15:00')
    expect(within(editBar()).getByText('1 unsaved change')).toBeDefined()

    // Manos: 15–23 on Tue 09/02, then 07–15 on Wed 10/02 is only 8h of rest
    await user.click(await cellButton(/^Manos, Wed 10\/02/))
    await user.selectOptions(within(editBar()).getByLabelText('Shift'), '07:00-15:00')
    expect(await within(editBar()).findByText('the plan breaks 1 rule')).toBeDefined()
    const warnings = screen.getByRole('region', { name: 'Warnings' })
    expect(
      within(warnings).getByText(
        'Manos rests only 8h between Tue 09/02 (15:00-23:00) and Wed 10/02 (07:00-15:00)',
      ),
    ).toBeDefined()

    // lock Manos's Tuesday, then save anyway: warnings never block
    await user.click(await cellButton(/^Manos, Tue 09\/02/))
    await user.click(within(editBar()).getByRole('switch', { name: /Locked/ }))
    expect(within(editBar()).getByText('3 unsaved changes')).toBeDefined()
    await user.click(within(editBar()).getByRole('button', { name: 'Save as version 2' }))

    const changes = await screen.findByRole('region', { name: 'Saved as version 2: what changed' })
    expect(await within(changes).findAllByText('Wed 10/02 ΡΕΠΟ → 07–15')).toHaveLength(2)
    expect(within(changes).getByText('2 shifts for 2 trainers, outlined in the grid.'))
    const v2 = db.plans['2027-02'][1]
    expect(v2).toMatchObject({ version: 2, basedOn: 1, source: 'edit' })
    expect(
      v2.assignments.find((a) => a.employeeId === 'e01' && a.date === '2027-02-09'),
    ).toMatchObject({
      locked: true,
    })
    expect(screen.getByText(/Version 2, edited/)).toBeDefined()
    expect(screen.queryByRole('region', { name: 'Edit the plan' })).toBeNull()
  })

  it('discards unsaved changes', async () => {
    const db = withPlan()
    const user = userEvent.setup()
    renderApp('/week?week=2027-02-01')
    await user.click(await cellButton(/^Manos, Mon 01\/02/))
    await user.selectOptions(within(editBar()).getByLabelText('Shift'), '')
    expect(within(editBar()).getByText('1 unsaved change')).toBeDefined()
    await user.click(within(editBar()).getByRole('button', { name: 'Discard' }))
    await user.click(within(editBar()).getByRole('button', { name: 'Done' }))
    expect(screen.queryByRole('region', { name: 'Edit the plan' })).toBeNull()
    expect(db.plans['2027-02']).toHaveLength(1)
  })

  it('keeps the Month read-only: a click opens the shift on its week', async () => {
    withPlan()
    const user = userEvent.setup()
    renderApp('/month')
    await user.click(await cellButton(/^Manos, Tue 09\/02/))
    expect(await screen.findByRole('heading', { name: '08/02–13/02/2027' })).toBeDefined()
    expect(within(editBar()).getByText('Manos · Tue 09/02')).toBeDefined()
  })

  it('re-plans from a day and shows what changed', async () => {
    const db = withDb(createDb())
    db.plans['2027-02'] = [fakePlan(db, '2027-02', '2027-02-01T08:00:00')]
    db.leave.push({ id: 'l1', employeeId: 'e01', start: '2027-02-15', end: '2027-02-27' })
    const user = userEvent.setup()
    renderApp('/month')
    await user.click(await screen.findByRole('button', { name: 'Re-plan…' }))
    const form = screen.getByRole('form', { name: 'Re-plan' })
    expect(within(form).getByLabelText('Re-plan from')).toHaveProperty('value', '2027-02-11')
    await user.selectOptions(within(form).getByLabelText('Re-plan from'), '2027-02-15')
    await user.click(within(form).getByRole('button', { name: 'Re-plan from 15/02' }))

    const changes = await screen.findByRole('region', {
      name: 'What changed from version 1 to 2',
    })
    expect(await within(changes).findByText('Manos')).toBeDefined()
    const [v1, v2] = db.plans['2027-02']
    expect(v2).toMatchObject({ source: 'replan', basedOn: 1 })
    const before = (p: PlanVersion) => p.assignments.filter((a) => a.date < '2027-02-15')
    expect(before(v2)).toEqual(before(v1))
    expect(v2.assignments.filter((a) => a.employeeId === 'e01' && a.date >= '2027-02-15')).toEqual(
      [],
    )
    await user.click(within(changes).getByRole('button', { name: 'Close' }))
    expect(screen.getByRole('button', { name: 'What changed in version 2' })).toBeDefined()
  })
})
