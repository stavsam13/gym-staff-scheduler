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
const todo = (label: string) => screen.getByRole('listitem', { name: label })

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
    // the to-do list: this week waits to be shared, next week to be planned
    expect(within(todo('This week')).getByText('Draft, not shared with the team yet')).toBeDefined()
    expect(within(todo('This week')).getByRole('link', { name: 'Publish' })).toHaveProperty(
      'href',
      expect.stringContaining('/week?week=2027-02-01'),
    )
    expect(within(todo('Next week')).getByText('Not planned yet')).toBeDefined()
    expect(within(todo('Next week')).getByRole('link', { name: 'Plan it' })).toHaveProperty(
      'href',
      expect.stringContaining('/week?week=2027-02-08'),
    )
  })

  it('points to the days below the minimum', async () => {
    const db = withDb(createDb())
    // one trainer on Wednesday: the planned week is short every open day from today
    db.plans['2027-02'] = [
      planVersion(
        db,
        '2027-02',
        [{ employeeId: 'e01', date: '2027-02-03', start: '07:00', end: '15:00' }],
        'edit',
      ),
    ]
    renderApp('/')
    const row = await screen.findByRole('listitem', { name: 'This week' })
    // what to find, in people and hours, and the gap comes before publishing
    expect(
      within(row).getByText(/^Tue 02\/02: \d trainers short 07–.*\(and Wed 03\/02/),
    ).toBeDefined()
    expect(within(row).queryByRole('link', { name: 'Publish' })).toBeNull()
    expect(within(row).getByRole('link', { name: 'Fix Tue 02/02' })).toHaveProperty(
      'href',
      expect.stringContaining('/week?week=2027-02-01&day=2027-02-02'),
    )
  })

  it('looks ahead to the next month to plan near the end of a month', async () => {
    vi.setSystemTime(new Date('2027-02-20T10:00:00'))
    withWeek()
    renderApp('/')
    const row = await screen.findByRole('listitem', { name: 'March 2027' })
    expect(within(row).getByText('Not planned yet')).toBeDefined()
    expect(within(row).getByRole('link', { name: 'Plan' })).toHaveProperty(
      'href',
      expect.stringContaining('/month?month=2027-03'),
    )
  })

  it('says when the week is shared', async () => {
    const db = withWeek()
    db.publications.push(fakePublication(db, db.plans['2027-02'][0], '2027-02-01'))
    renderApp('/')
    expect(
      within(await screen.findByRole('listitem', { name: 'This week' })).getByText(
        '✓ Shared with the team',
      ),
    ).toBeDefined()
  })

  it('says when nothing is planned yet', async () => {
    // a gym already running: last month has a plan, this one not yet
    const db = withDb(createDb())
    db.plans['2027-01'] = [planVersion(db, '2027-01', [], 'edit')]
    renderApp('/')
    expect(await screen.findByText('Today isn’t planned yet.')).toBeDefined()
    expect(within(todo('This week')).getByRole('link', { name: 'Plan it' })).toBeDefined()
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
