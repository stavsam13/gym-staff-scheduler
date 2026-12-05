import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDb, type MockDb } from '../../mocks/db'
import { fakeAssignments, planVersion } from '../../mocks/fakePlan'
import { fakeCover } from '../../mocks/fakeCover'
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

const firstOn = (db: MockDb, date: string) => {
  const a = db.plans['2027-02'][0].assignments.find((x) => x.date === date)!
  return { ...a, name: db.employees.find((e) => e.id === a.employeeId)!.name }
}

describe('Who can cover? (FR-21)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-02-02T10:00:00') })
    vi.spyOn(window, 'confirm').mockReturnValue(true)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('finds a replacement for a sick call and puts it in the plan', async () => {
    const db = withPlan()
    const sick = firstOn(db, WED)
    const user = userEvent.setup()
    renderApp('/week?week=2027-02-01')
    await user.click(
      await screen.findByRole('button', { name: new RegExp(`^${sick.name}, Wed 03/02`) }),
    )
    await user.click(screen.getByRole('button', { name: 'Who can cover?' }))
    const panel = screen.getByRole('region', {
      name: new RegExp(`^Who can cover ${sick.name}, Wed 03/02`),
    })
    // most cover is a swap, so the panel starts there
    expect(within(panel).getByRole('radio', { name: `${sick.name} wants to swap` })).toHaveProperty(
      'ariaChecked',
      'true',
    )
    await user.click(within(panel).getByRole('radio', { name: `${sick.name} can’t come` }))
    const uses = await within(panel).findAllByRole('button', { name: /^Use / })
    const pick = uses[0].getAttribute('aria-label')!.replace('Use ', '')
    await user.click(uses[0])

    expect(screen.queryByRole('region', { name: /^Who can cover/ })).toBeNull()
    expect(
      await screen.findByText(new RegExp(`^${pick} covers ${sick.name} on Wed 03/02`)),
    ).toBeDefined()
    const bar = screen.getByRole('region', { name: 'Edit the plan' })
    await user.click(within(bar).getByRole('button', { name: 'Save as version 2' }))
    await vi.waitFor(() => expect(db.plans['2027-02']).toHaveLength(2))
    const wed = db.plans['2027-02'][1].assignments.filter((a) => a.date === WED)
    const pickId = db.employees.find((e) => e.name === pick)!.id
    expect(wed.some((a) => a.employeeId === sick.employeeId)).toBe(false)
    expect(wed.find((a) => a.employeeId === pickId)).toMatchObject({
      start: sick.start,
      end: sick.end,
    })
  })

  it('suggests swaps when the trainer only wants to swap', async () => {
    const db = withPlan()
    const who = firstOn(db, WED)
    const user = userEvent.setup()
    renderApp('/week?week=2027-02-01')
    await user.click(
      await screen.findByRole('button', { name: new RegExp(`^${who.name}, Wed 03/02`) }),
    )
    await user.click(screen.getByRole('button', { name: 'Who can cover?' }))
    const panel = screen.getByRole('region', { name: /^Who can cover/ })
    await user.click(within(panel).getByRole('radio', { name: `${who.name} wants to swap` }))
    const uses = await within(panel).findAllByRole('button', { name: /^Use / })
    expect(within(panel).getAllByText(new RegExp(`· ${who.name} takes their`)).length).toBe(
      uses.length,
    )
    const pick = uses[0].getAttribute('aria-label')!.replace('Use ', '')
    await user.click(uses[0])
    expect(await screen.findByText(`${pick} and ${who.name} swap shifts on Wed 03/02.`))
    expect(screen.getByText(/2 unsaved changes/)).toBeDefined()
  })

  it('finds someone for a short day from its hour-by-hour view', async () => {
    const db = withDb(createDb())
    // one trainer on Wednesday only: the day is short
    db.plans['2027-02'] = [
      planVersion(
        db,
        '2027-02',
        [{ employeeId: 'e01', date: WED, start: '07:00', end: '15:00' }],
        'edit',
      ),
    ]
    const user = userEvent.setup()
    renderApp('/week?week=2027-02-01')
    await user.click(
      await screen.findByRole('button', { name: /^Coverage Wed 03\/02: \d+ trainer-hours short/ }),
    )
    await user.click(screen.getByRole('button', { name: 'Find someone' }))
    const panel = screen.getByRole('region', { name: /^Who can work Wed 03\/02/ })
    expect(within(panel).getByRole('combobox')).toBeDefined()
    expect((await within(panel).findAllByRole('button', { name: /^Use / })).length).toBeGreaterThan(
      0,
    )
    expect(within(panel).queryByRole('radio')).toBeNull()
  })
})

describe('fakeCover', () => {
  it('leaves out someone on leave unless asked to show everyone', () => {
    const db = createDb()
    const plan = [{ employeeId: 'e01', date: WED, start: '07:00', end: '15:00' }]
    db.leave.push({ id: 'l', employeeId: 'e02', start: WED, end: WED })
    const q = { date: WED, start: '07:00', end: '15:00', assigneeId: 'e01', markUnavailable: true }
    const hidden = fakeCover(db, '2027-02', plan, q).candidates
    expect(hidden.some((c) => c.employeeId === 'e02')).toBe(false)
    const all = fakeCover(db, '2027-02', plan, { ...q, showAll: true }).candidates
    const e02 = all.find((c) => c.employeeId === 'e02')!
    expect(e02.status).toBe('invalid')
    expect(e02.newViolations?.map((v) => v.code)).toContain('ON_LEAVE')
  })
})
