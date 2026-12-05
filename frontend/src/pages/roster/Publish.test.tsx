import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Publication } from '../../api/types.gen'
import { rosterRows, unshared } from '../../lib/publication'
import { createDb, type MockDb } from '../../mocks/db'
import { fakeAssignments, fakePublication, planVersion } from '../../mocks/fakePlan'
import { renderApp } from '../../test/render'
import { withDb } from '../../test/server'

const WED = '2027-02-03'

/** February 2027 v1 with its first week planned. */
function withWeek(): MockDb {
  const db = withDb(createDb())
  const list = fakeAssignments(db, '2027-02', [], 0, { weeks: ['2027-02-01'] })
  db.plans['2027-02'] = [planVersion(db, '2027-02', list, 'generate', null, '2027-02-01T09:00')]
  return db
}

const panel = () => screen.getByRole('region', { name: 'Publish and share' })

describe('Publish and share (FR-27, FR-28)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-02-02T10:00:00') })
    vi.spyOn(window, 'confirm').mockReturnValue(true)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('publishes the first version of a week', async () => {
    const db = withWeek()
    const user = userEvent.setup()
    renderApp('/week?week=2027-02-01')
    expect(await screen.findByRole('heading', { name: 'Publish this week' })).toBeDefined()
    await user.click(within(panel()).getByRole('button', { name: 'Publish this week' }))
    expect(await screen.findByText('Published version 1 of the week of 01/02.')).toBeDefined()
    expect(db.publications).toHaveLength(1)
    const pub = db.publications[0]
    expect(Object.keys(pub.names)).toEqual(db.employees.map((e) => e.id))
    expect(pub.planVersion).toBe(1)
    expect(await screen.findByRole('heading', { name: 'Shared with the team' })).toBeDefined()
    for (const name of ['Download the picture', 'Print', 'Download CSV'])
      expect(within(panel()).getByRole('button', { name })).toBeDefined()
    expect(screen.getAllByText(/^Published v1 · /).length).toBeGreaterThan(0)
  })

  it('lists what changed since the last share and publishes it again', async () => {
    const db = withWeek()
    db.publications.push(fakePublication(db, db.plans['2027-02'][0], '2027-02-01'))
    const shift = db.plans['2027-02'][0].assignments.find((a) => a.date === WED)!
    const name = db.employees.find((e) => e.id === shift.employeeId)!.name
    const user = userEvent.setup()
    renderApp('/week?week=2027-02-01')
    expect(await screen.findByRole('heading', { name: 'Shared with the team' })).toBeDefined()

    await user.click(await screen.findByRole('button', { name: new RegExp(`^${name}, Wed 03/02`) }))
    await user.selectOptions(screen.getByRole('combobox', { name: 'Shift' }), '')
    expect(await within(panel()).findByText('Save or discard your changes first.')).toBeDefined()
    expect(within(panel()).getByRole('button', { name: 'Publish version 2' })).toHaveProperty(
      'disabled',
      true,
    )
    const bar = screen.getByRole('region', { name: 'Edit the plan' })
    await user.click(within(bar).getByRole('button', { name: 'Save as version 2' }))

    expect(await screen.findByText('Not shared yet: 1 change')).toBeDefined()
    const label = `Wed 03/02 ${shift.start.slice(0, 2)}–${shift.end.slice(0, 2)} → ΡΕΠΟ`
    expect(within(panel()).getByText(label)).toBeDefined()
    await user.click(within(panel()).getByRole('button', { name: 'Publish version 2' }))
    expect(await screen.findByText('Published version 2.')).toBeDefined()
    expect(screen.getByText('Changed since version 1: tell these people')).toBeDefined()
    expect(db.publications[1]).toMatchObject({ version: 2, planVersion: 2 })
    expect(db.publications[1].changesSincePrevious).toEqual([
      expect.objectContaining({ employeeId: shift.employeeId, date: WED, after: null }),
    ])
    // the earlier version can still be shared
    await user.click(within(panel()).getByText('Earlier versions (1)'))
    expect(within(panel()).getByRole('button', { name: 'Download CSV (version 1)' })).toBeDefined()
  })

  it('downloads the CSV and prints the roster', async () => {
    const db = withWeek()
    db.publications.push(fakePublication(db, db.plans['2027-02'][0], '2027-02-01'))
    const made: Blob[] = []
    URL.createObjectURL = vi.fn((b: Blob) => (made.push(b), 'blob:x'))
    URL.revokeObjectURL = vi.fn()
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined)
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
    const user = userEvent.setup()
    renderApp('/week?week=2027-02-01')
    await screen.findByRole('heading', { name: 'Shared with the team' })

    await user.click(within(panel()).getByRole('button', { name: 'Download CSV' }))
    await vi.waitFor(() => expect(made).toHaveLength(1))
    const csv = await made[0].text()
    expect(csv.split('\n')[0]).toBe('date,weekday,employee,shift,start,end')
    expect(csv.split('\n')).toHaveLength(1 + db.employees.length * 6 + 1)

    await user.click(within(panel()).getByRole('button', { name: 'Print' }))
    expect(print).toHaveBeenCalled()
    const paper = document.querySelector('.printHost')!
    expect(paper.textContent).toContain('Week 01/02–06/02/2027')
    expect(paper.querySelectorAll('tbody tr')).toHaveLength(db.employees.length)
  })

  it('says when the week breaks a rule, and still publishes', async () => {
    const db = withWeek()
    const first = db.plans['2027-02'][0].assignments[0]
    // the same person twice on one day breaks a rule
    db.plans['2027-02'][0] = planVersion(
      db,
      '2027-02',
      [...db.plans['2027-02'][0].assignments, { ...first, start: '15:00', end: '23:00' }],
      'generate',
    )
    const user = userEvent.setup()
    renderApp('/week?week=2027-02-01')
    expect(
      await within(await screen.findByRole('region', { name: 'Publish and share' })).findByText(
        /The week breaks \d+ rules?/,
      ),
    ).toBeDefined()
    await user.click(within(panel()).getByRole('button', { name: 'Publish anyway' }))
    expect(await screen.findByText('Published version 1 of the week of 01/02.')).toBeDefined()
  })
})

describe('rosterRows and unshared', () => {
  const pub: Publication = {
    weekStart: '2027-02-01',
    version: 2,
    month: '2027-02',
    planVersion: 3,
    publishedAt: '2027-02-01T09:00:00Z',
    dates: ['2027-02-01', '2027-02-02', '2027-02-03'],
    assignments: [{ employeeId: 'a', date: '2027-02-01', start: '07:00', end: '15:00' }],
    names: { b: 'Beta', a: 'Alpha' },
    leave: { b: ['2027-02-01'] },
    away: { a: ['2027-02-03'] },
    changesSincePrevious: [
      { employeeId: 'a', name: 'Alpha', date: '2027-02-01', before: null, after: '07:00-15:00' },
    ],
  }

  it('keeps the team order and shows shifts, leave, away and days off', () => {
    const rows = rosterRows(pub)
    expect(rows.map((r) => r.name)).toEqual(['Beta', 'Alpha'])
    expect(rows[0].cells.map((c) => c.text)).toEqual(['ΑΔΕΙΑ', 'ΡΕΠΟ', 'ΡΕΠΟ'])
    expect(rows[1].cells.map((c) => [c.text, c.changed])).toEqual([
      ['07–15', true],
      ['ΡΕΠΟ', false],
      ['AWAY', false],
    ])
  })

  it('finds the plan’s changes since the publication', () => {
    expect(unshared(pub, pub.assignments)).toEqual([])
    const now = [{ employeeId: 'a', date: '2027-02-01', start: '15:00', end: '23:00' }]
    expect(unshared(pub, now)).toEqual([
      expect.objectContaining({ name: 'Alpha', before: '07:00-15:00', after: '15:00-23:00' }),
    ])
  })
})
