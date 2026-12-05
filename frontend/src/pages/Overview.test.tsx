import { fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDb, type MockDb } from '../mocks/db'
import { fakeAssignments, fakePublication, planVersion } from '../mocks/fakePlan'
import { renderApp } from '../test/render'
import { withDb } from '../test/server'

/** February 2027 v1 with its first week planned. */
function withWeek(): MockDb {
  const db = withDb(createDb())
  const list = fakeAssignments(db, '2027-02', [], 0, { weeks: ['2027-02-01'] })
  db.plans['2027-02'] = [planVersion(db, '2027-02', list, 'generate', null, '2027-02-01T09:00')]
  return db
}

const card = (label: string) => screen.getByText(label, { selector: 'span' }).closest('section')!

describe('Overview: today and this week (PRD §6.8)', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-02-02T10:00:00') }))
  afterEach(() => vi.useRealTimers())

  it('shows who works today and that the week is not shared yet', async () => {
    const db = withWeek()
    renderApp('/')
    expect(await screen.findByText('Today')).toBeDefined()
    const today = card('Today')
    const first = db.plans['2027-02'][0].assignments.find((a) => a.date === '2027-02-02')!
    const name = db.employees.find((e) => e.id === first.employeeId)!.name
    expect(within(today).getAllByText(name).length).toBeGreaterThan(0)
    expect(within(today).getByRole('heading', { name: 'Morning' })).toBeDefined()
    expect(
      within(card('This week')).getByText('Planned, not shared with the team yet.'),
    ).toBeDefined()
    expect(within(card('This week')).getByRole('link', { name: 'Open and publish' })).toBeDefined()
    expect(within(card('February 2027')).getByText('1 of 4 weeks planned.')).toBeDefined()
  })

  it('says when the week is shared', async () => {
    const db = withWeek()
    db.publications.push(fakePublication(db, db.plans['2027-02'][0], '2027-02-01'))
    renderApp('/')
    expect(await screen.findByText('Shared with the team (version 1).')).toBeDefined()
  })

  it('says when nothing is planned yet', async () => {
    withDb(createDb())
    renderApp('/')
    expect(await screen.findByText('Today isn’t planned yet.')).toBeDefined()
    expect(within(card('This week')).getByRole('link', { name: 'Plan this week' })).toBeDefined()
  })
})

describe('Swipe between weeks (FR-26)', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-02-02T10:00:00') }))
  afterEach(() => vi.useRealTimers())

  const swipe = (el: Element, dx: number) => {
    fireEvent.touchStart(el, { touches: [{ clientX: 200, clientY: 100 }] })
    fireEvent.touchEnd(el, { changedTouches: [{ clientX: 200 + dx, clientY: 105 }] })
  }

  it('moves to the next and previous week', async () => {
    withWeek()
    renderApp('/week?week=2027-02-01')
    const grid = await screen.findByRole('table')
    swipe(grid, -120)
    expect(await screen.findByRole('heading', { name: /08\/02/ })).toBeDefined()
    swipe(screen.getByRole('table'), 120)
    expect(await screen.findByRole('heading', { name: /01\/02/ })).toBeDefined()
  })

  it('ignores short or up-and-down swipes', async () => {
    withWeek()
    renderApp('/week?week=2027-02-01')
    const grid = await screen.findByRole('table')
    swipe(grid, -30)
    fireEvent.touchStart(grid, { touches: [{ clientX: 200, clientY: 100 }] })
    fireEvent.touchEnd(grid, { changedTouches: [{ clientX: 120, clientY: 300 }] })
    expect(screen.queryByRole('heading', { name: /08\/02/ })).toBeNull()
  })
})
