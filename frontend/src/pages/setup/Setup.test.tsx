import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDb } from '../../mocks/db'
import { renderApp } from '../../test/render'
import { withDb } from '../../test/server'

const sheet = () =>
  new File(['fake sheet bytes'], 'week.xlsx', {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })

describe('First-run setup (§6.9)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-02-03T10:00:00') })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('sets up an empty gym from the Excel sheet and makes the first plan', async () => {
    const db = withDb(createDb({ withStaff: false }))
    const user = userEvent.setup()
    // a new manager starts on the setup itself
    renderApp('/')
    expect(await screen.findByText('0 of 5 done')).toBeDefined()

    // 1. the pre-filled gym
    expect(await screen.findByRole('heading', { name: 'Does this look like your gym?' }))
    expect(screen.getByText(/Mon–Fri 07:00–23:00/)).toBeDefined()
    await user.click(screen.getByRole('button', { name: 'Looks right' }))

    // 2. trainers from the sheet
    await user.click(await screen.findByRole('button', { name: /Import my Excel sheet/ }))
    await user.upload(screen.getByLabelText('Your weekly Excel sheet'), sheet())
    const form = await screen.findByRole('form', { name: 'Import preview' })
    expect(within(form).getByText(/The week of 25\/01–30\/01: 5 trainers, 24 shifts/)).toBeDefined()
    // leave Vasso out, fix Sofia's name, and accept the suggested limitation
    await user.click(within(form).getByRole('checkbox', { name: 'Add Vasso' }))
    const sofia = within(form).getByRole('textbox', { name: 'Name of Sofia' })
    await user.clear(sofia)
    await user.type(sofia, 'Sophia')
    const nights = within(form).getByRole('checkbox', { name: /Nikos only worked nights/ })
    expect(nights).toHaveProperty('checked', false)
    await user.click(nights)
    expect(within(form).getByText(/Thanos rests only 8h/)).toBeDefined()
    await user.click(within(form).getByRole('button', { name: 'Add 4 trainers and save' }))

    expect(await screen.findByText(/^Added 4 trainers, kept the week of 25\/01 as history/))
    expect(db.employees.map((e) => e.name).sort()).toEqual(['Manos', 'Nikos', 'Sophia', 'Thanos'])
    expect(db.history).toHaveLength(1)
    expect(db.history[0].assignments).toHaveLength(19) // Vasso's 5 shifts left out
    expect(db.leave).toHaveLength(1)
    expect(db.rules).toMatchObject([{ type: 'FAMILY_ONLY', params: { family: 'night' } }])
    expect(screen.getByText('4 trainers', { selector: 'strong' })).toBeDefined()
    await user.click(screen.getByRole('button', { name: 'Next' }))

    // 3. limitations: Nikos has the one from the sheet
    expect(await screen.findByRole('heading', { name: /Can anyone not work/ })).toBeDefined()
    expect(screen.getByRole('link', { name: 'Limitations of Nikos' }).textContent).toBe('Edit')
    await user.click(screen.getByRole('button', { name: 'Next' }))

    // 4. leave
    expect(await screen.findByRole('heading', { name: /on leave, now or soon/ })).toBeDefined()
    await user.click(screen.getByRole('button', { name: 'Next' }))

    // 5. the first plan, then the month
    await user.click(await screen.findByRole('button', { name: 'Plan February 2027' }))
    expect(
      await screen.findByRole('table', { name: 'Roster for February 2027' }, { timeout: 5000 }),
    ).toBeDefined()
    expect(db.plans['2027-02']).toHaveLength(1)
    // the setup ends by saying what to do next, and its progress bar is gone
    expect(screen.getByText('Your first plan is ready')).toBeDefined()
    expect(screen.getByRole('link', { name: /^Open the week of / })).toBeDefined()
    expect(screen.queryByRole('complementary', { name: 'Setup progress' })).toBeNull()
  })

  it('keeps the progress on every page until the first plan, and picks up where it stopped', async () => {
    withDb(createDb())
    const user = userEvent.setup()
    renderApp('/setup')
    // trainers are in already: 1 of 5, and the setup opens on the first step not done
    expect(await screen.findByText('1 of 5 done')).toBeDefined()
    await user.click(await screen.findByRole('button', { name: 'Looks right' }))
    expect(await screen.findByText('2 of 5 done')).toBeDefined()
    await user.click(await screen.findByRole('button', { name: 'Next' }))
    expect(await screen.findByRole('heading', { name: /Can anyone not work/ })).toBeDefined()

    // off to change something elsewhere: the bar leads back to the next step
    await user.click(screen.getAllByRole('link', { name: 'Leave' })[0])
    const bar = await screen.findByRole('complementary', { name: 'Setup progress' })
    expect(within(bar).getByText(/2 of 5 done/)).toBeDefined()
    await user.click(within(bar).getByRole('link', { name: 'Continue: Limitations →' }))
    expect(await screen.findByRole('heading', { name: /Can anyone not work/ })).toBeDefined()

    // the Overview shows the same progress instead of the to-do list
    await user.click(screen.getAllByRole('link', { name: 'Overview' })[0])
    expect(await screen.findByRole('heading', { name: 'Finish setting up' })).toBeDefined()
    expect(screen.getByRole('link', { name: 'Continue: Limitations' })).toBeDefined()
  })

  it('lets every step be skipped and revisited', async () => {
    withDb(createDb({ withStaff: false }))
    const user = userEvent.setup()
    renderApp('/setup?step=3')
    expect(await screen.findByText('Add your trainers first.')).toBeDefined()
    await user.click(screen.getByRole('button', { name: 'Skip for now' }))
    expect(await screen.findByRole('heading', { name: /on leave, now or soon/ })).toBeDefined()
    await user.click(screen.getByRole('button', { name: 'Skip for now' }))
    expect(await screen.findByText('The planner needs trainers first.')).toBeDefined()
    await user.click(screen.getByRole('button', { name: 'Add trainers' }))
    expect(await screen.findByRole('heading', { name: 'Who works at the gym?' })).toBeDefined()
    await user.click(screen.getByRole('button', { name: /Your gym$/ }))
    expect(await screen.findByRole('heading', { name: 'Does this look like your gym?' }))
  })
})

describe('Import from Excel on the Employees page (FR-31)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-02-03T10:00:00') })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('matches trainers already in the app instead of adding them again', async () => {
    const db = withDb(createDb())
    const before = db.employees.length
    const user = userEvent.setup()
    renderApp('/employees')
    await user.click(await screen.findByRole('button', { name: 'Import from Excel' }))
    await user.upload(screen.getByLabelText('Your weekly Excel sheet'), sheet())
    const form = await screen.findByRole('form', { name: 'Import preview' })
    expect(within(form).getByText('Already in the app')).toBeDefined()
    expect(within(form).queryByRole('textbox', { name: 'Name of Manos' })).toBeNull()
    await user.click(within(form).getByRole('button', { name: 'Add 4 trainers and save' }))
    expect(await screen.findByText(/^Added 4 trainers, matched 1 already in the app/))
    expect(db.employees).toHaveLength(before + 4)
    expect(db.employees.filter((e) => e.name === 'Manos')).toHaveLength(1)
  })

  it('says when a sheet can’t be read', async () => {
    withDb(createDb())
    const user = userEvent.setup()
    renderApp('/employees?add=excel')
    await user.upload(
      await screen.findByLabelText('Your weekly Excel sheet'),
      new File([], 'empty.xlsx'),
    )
    expect(await screen.findByText('That sheet couldn’t be read')).toBeDefined()
  })
})
