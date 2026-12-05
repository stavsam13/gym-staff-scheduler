import { fireEvent, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDb, type MockDb } from '../../mocks/db'
import { fakeAssignments, planVersion } from '../../mocks/fakePlan'
import { renderApp } from '../../test/render'
import { withDb } from '../../test/server'

const WED = '2027-02-03'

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

const cellOf = (name: string, day: string) =>
  screen.getByRole('button', { name: new RegExp(`^${name}, ${day}`) })

/** Pick up ``name``'s Wednesday shift with "Swap or cover", as on a phone. */
async function pickUp(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(await screen.findByRole('button', { name: new RegExp(`^${name}, Wed 03/02`) }))
  await user.click(screen.getByRole('button', { name: 'Swap or cover' }))
  const bar = screen.getByRole('region', { name: 'Edit the plan' })
  expect(within(bar).getByText(new RegExp(`^Moving ${name}’s shift, Wed 03/02`))).toBeDefined()
  // the cells are checked: each says what a drop there does
  await screen.findAllByRole('button', { name: /Drop here/ })
  return bar
}

describe('Drag a shift to swap or give it away (FR-21)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-02-02T10:00:00') })
    vi.spyOn(window, 'confirm').mockReturnValue(true)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('swaps shifts on the same day by tapping, and undoes it', async () => {
    const db = withPlan()
    const sick = firstOn(db, WED)
    const user = userEvent.setup()
    renderApp('/week?week=2027-02-01')
    await pickUp(user, sick.name)

    const swap = screen
      .getAllByRole('button', { name: /Drop here: swap shifts with/ })
      .find((b) => b.getAttribute('aria-label')!.includes('Wed 03/02'))!
    const other = swap.getAttribute('aria-label')!.split(',')[0]
    await user.click(swap)
    expect(
      await screen.findByText(`${sick.name} and ${other} swap shifts on Wed 03/02.`),
    ).toBeDefined()
    expect(screen.getByText('2 unsaved changes', { exact: false })).toBeDefined()
    expect(cellOf(sick.name, 'Wed 03/02').getAttribute('aria-label')).not.toContain(
      `${sick.start}–${sick.end}`,
    )

    const notice = screen.getByText(/swap shifts on Wed/).closest('[role="status"]') as HTMLElement
    await user.click(within(notice).getByRole('button', { name: 'Undo' }))
    expect(screen.queryByRole('region', { name: 'Edit the plan' })).toBeNull()
    expect(cellOf(sick.name, 'Wed 03/02').getAttribute('aria-label')).toContain(
      `${sick.start}–${sick.end}`,
    )
  })

  it('swaps days with someone and saves it', async () => {
    const db = withPlan()
    const sick = firstOn(db, WED)
    const user = userEvent.setup()
    renderApp('/week?week=2027-02-01')
    await pickUp(user, sick.name)

    const swap = screen.getAllByRole('button', { name: /Drop here: swap days with/ })[0]
    const label = swap.getAttribute('aria-label')!
    const other = label.split(',')[0]
    const otherId = db.employees.find((e) => e.name === other)!.id
    const otherDate = db.plans['2027-02'][0].assignments.find(
      (a) => a.employeeId === otherId && label.includes(a.date.slice(8) + '/02'),
    )!
    await user.click(swap)
    expect(await screen.findByText(new RegExp(`^${sick.name} and ${other} swap: `))).toBeDefined()

    const bar = screen.getByRole('region', { name: 'Edit the plan' })
    expect(within(bar).getByText('4 unsaved changes', { exact: false })).toBeDefined()
    await user.click(within(bar).getByRole('button', { name: 'Save as version 2' }))
    await vi.waitFor(() => expect(db.plans['2027-02']).toHaveLength(2))
    const saved = db.plans['2027-02'][1].assignments
    const at = (id: string, date: string) =>
      saved.find((a) => a.employeeId === id && a.date === date)
    expect(at(otherId, WED)).toMatchObject({ start: sick.start, end: sick.end })
    expect(at(sick.employeeId, otherDate.date)).toMatchObject({
      start: otherDate.start,
      end: otherDate.end,
    })
    expect(at(sick.employeeId, WED)).toBeUndefined()
    expect(at(otherId, otherDate.date)).toBeUndefined()
  })

  it('says why a grey cell can’t take the shift, and keeps it picked up', async () => {
    const db = withPlan()
    const sick = firstOn(db, WED)
    const user = userEvent.setup()
    renderApp('/week?week=2027-02-01')
    const bar = await pickUp(user, sick.name)

    const grey = screen.getAllByRole('button', { name: /Can’t drop here/ })[0]
    await user.click(grey)
    expect(within(bar).getByText(/^Not possible: /)).toBeDefined()
    expect(within(bar).getByText(/^Moving /)).toBeDefined()
    await user.click(within(bar).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByText(/^Moving /)).toBeNull()
    expect(db.plans['2027-02']).toHaveLength(1)
  })

  it('shows a tip about dragging once, until it is dismissed', async () => {
    withPlan()
    window.localStorage.removeItem('tip.drag')
    const user = userEvent.setup()
    const { unmount } = renderApp('/week?week=2027-02-01')
    await user.click(await screen.findByRole('button', { name: 'Got it' }))
    expect(screen.queryByText(/drag a shift onto another trainer/)).toBeNull()
    unmount()
    renderApp('/week?week=2027-02-01')
    await screen.findByRole('table')
    expect(screen.queryByText(/drag a shift onto another trainer/)).toBeNull()
  })

  it('gives the shift away with the mouse', async () => {
    const db = withPlan()
    const sick = firstOn(db, WED)
    renderApp('/week?week=2027-02-01')
    const source = await screen.findByRole('button', {
      name: new RegExp(`^${sick.name}, Wed 03/02`),
    })
    const dataTransfer = { setData: () => {}, effectAllowed: '' }
    fireEvent.dragStart(source, { dataTransfer })
    const give = (
      await screen.findAllByRole('button', { name: /Drop here: .* takes the shift/ })
    )[0]
    const other = give.getAttribute('aria-label')!.split(',')[0]
    fireEvent.dragOver(give.closest('td')!, { dataTransfer })
    fireEvent.drop(give.closest('td')!, { dataTransfer })
    fireEvent.dragEnd(source, { dataTransfer })
    expect(
      await screen.findByText(
        new RegExp(`^${other} works Wed 03/02 .* instead of ${sick.name}\\.`),
      ),
    ).toBeDefined()
    expect(screen.queryByText(/^Moving /)).toBeNull()
  })
})
