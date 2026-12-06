import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { createDb } from '../../mocks/db'
import { renderApp } from '../../test/render'
import { withDb } from '../../test/server'

const trainers = () => screen.getByRole('list', { name: 'Trainers' })

describe('Employees list', () => {
  it('lists trainers with their hours and limitations', async () => {
    const db = withDb(createDb())
    db.rules.push({ id: 'r1', employeeId: 'e14', type: 'FAMILY_ONLY', params: { family: 'night' } })
    renderApp('/employees')
    expect(await screen.findByText('15 trainers: 11 × 8h, 2 × 7h, 2 × 6h.')).toBeDefined()
    const row = (await within(trainers()).findByRole('link', { name: 'Stelios' })).closest('li')!
    expect(within(row).getByText('6h × 5')).toBeDefined()
    expect(await within(row).findByText('Nights only')).toBeDefined()
  })

  it('finds trainers by name, ignoring accents and inactive people', async () => {
    const db = withDb(createDb())
    db.employees[1].active = false // Daphne
    const user = userEvent.setup()
    renderApp('/employees')
    await user.type(await screen.findByLabelText('Find a trainer'), 'ΕΛΕ')
    expect(screen.getByText('No trainer matches “ΕΛΕ”.')).toBeDefined()
    await user.clear(screen.getByLabelText('Find a trainer'))
    await user.type(screen.getByLabelText('Find a trainer'), 'le')
    expect(within(trainers()).getAllByRole('link', { name: /^(Eleni|Lena)$/ })).toHaveLength(2)
    expect(within(trainers()).queryByRole('link', { name: 'Daphne' })).toBeNull()
    await user.clear(screen.getByLabelText('Find a trainer'))
    await user.click(screen.getByRole('switch', { name: 'Show inactive (1)' }))
    expect(within(trainers()).getByRole('link', { name: 'Daphne' })).toBeDefined()
  })

  it('quick-adds a pasted list and skips names already there', async () => {
    const db = withDb(createDb())
    const user = userEvent.setup()
    renderApp('/employees')
    await user.click(await screen.findByRole('button', { name: 'Quick-add several' }))
    const form = screen.getByRole('form', { name: 'Quick-add trainers' })
    await user.click(within(form).getByLabelText('Name 1'))
    await user.paste('Ζωή\nMANOS\nIris 7\nZoe 6')
    expect((within(form).getByLabelText('Name 3') as HTMLInputElement).value).toBe('Iris')
    expect((within(form).getByLabelText('Hours a day 3') as HTMLSelectElement).value).toBe('7')
    expect(within(form).getByText('Already added')).toBeDefined() // MANOS = Manos
    await user.click(within(form).getByRole('button', { name: 'Add 3 trainers' }))
    expect(await within(form).findByText('Added 3 trainers, skipped 1 already in the list.')).toBeDefined()
    expect(db.employees.map((e) => e.name).slice(-3)).toEqual(['Ζωή', 'Iris', 'Zoe'])
    expect(db.employees.find((e) => e.name === 'Zoe')?.contractHours).toBe(6)
    expect(await screen.findByText('18 trainers: 12 × 8h, 3 × 7h, 3 × 6h.')).toBeDefined()
  })

  it('adds one trainer and opens their page', async () => {
    withDb(createDb({ withStaff: false }))
    const user = userEvent.setup()
    const { router } = renderApp('/employees')
    expect(await screen.findByText(/No trainers yet/)).toBeDefined()
    // with nobody yet, the page offers the ways in instead of a blank list
    expect(screen.getByRole('button', { name: /Import my Excel sheet/ })).toBeDefined()
    await user.click(screen.getByRole('button', { name: 'Or add one trainer with all the details' }))
    const form = screen.getByRole('form', { name: 'New trainer' })
    await user.type(within(form).getByLabelText('Name'), 'Alpha')
    await user.selectOptions(within(form).getByLabelText('Hours a day'), '7')
    await user.click(within(form).getByRole('button', { name: 'Add' }))
    expect(await screen.findByRole('heading', { name: 'Alpha' })).toBeDefined()
    expect(router.state.location.pathname).toMatch(/^\/employees\/m/)
    expect(screen.getByText(/7 hours a day, 5 days a week/)).toBeDefined()
  })
})

describe('Trainer page', () => {
  it('edits details and the leave allowance', async () => {
    const db = withDb(createDb())
    const user = userEvent.setup()
    renderApp('/employees/e03')
    const form = await screen.findByRole('form', { name: 'Trainer details' })
    const year = new Date().getFullYear()
    await user.type(within(form).getByLabelText(`Annual leave ${year} (days)`), '22')
    await user.type(within(form).getByLabelText('Internal note'), 'Mornings only')
    await user.click(within(form).getByRole('button', { name: 'Save' }))
    expect(await within(form).findByText('Saved.')).toBeDefined()
    const fotis = db.employees.find((e) => e.id === 'e03')!
    expect(fotis.leaveAllowance).toEqual({ [year]: 22 })
    expect(fotis.note).toBe('Mornings only')
    expect(await screen.findByText('22')).toBeDefined() // the leave card
  })

  it('asks before removing a trainer and their data', async () => {
    const db = withDb(createDb())
    db.rules.push({ id: 'r1', employeeId: 'e02', type: 'NOT_WITH', params: { otherEmployeeId: 'e03' } })
    const user = userEvent.setup()
    const { router } = renderApp('/employees/e03')
    await user.click(await screen.findByRole('button', { name: 'Remove Fotis…' }))
    await user.click(screen.getByRole('button', { name: 'Yes, remove Fotis' }))
    expect(await screen.findByText('14 trainers: 10 × 8h, 2 × 7h, 2 × 6h.')).toBeDefined()
    expect(router.state.location.pathname).toBe('/employees')
    expect(db.rules).toEqual([])
  })

  it('shows not found for an unknown trainer', async () => {
    renderApp('/employees/nope')
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeDefined()
  })
})

describe('Limitations tab', () => {
  it('adds a must and a wish, in plain words', async () => {
    const db = withDb(createDb())
    const user = userEvent.setup()
    renderApp('/employees/e12?tab=limitations')
    expect(await screen.findByText('No limitations: Lena can work any shift.')).toBeDefined()

    await user.click(screen.getByRole('button', { name: 'Add limitation' }))
    let form = screen.getByRole('form', { name: 'New limitation' })
    await user.selectOptions(within(form).getByLabelText('Limitation'), 'NEVER_WEEKDAY')
    await user.click(within(form).getByRole('button', { name: 'Add' }))
    const list = screen.getByRole('list', { name: 'Limitations' })
    expect(await within(list).findByText('Never on Saturday')).toBeDefined()
    expect(within(list).getByText('Must')).toBeDefined()

    await user.click(screen.getByRole('button', { name: 'Add limitation' }))
    form = screen.getByRole('form', { name: 'New limitation' })
    await user.selectOptions(within(form).getByLabelText('Limitation'), 'FIXED_DAY_OFF')
    expect((within(form).getByRole('switch', { name: /Must/ }) as HTMLInputElement).checked).toBe(false)
    await user.selectOptions(within(form).getByLabelText('Day off'), '0')
    await user.selectOptions(within(form).getByLabelText('How much it matters'), '30')
    await user.click(within(form).getByRole('button', { name: 'Add' }))
    expect(await within(list).findByText('Day off every Monday')).toBeDefined()
    expect(within(list).getByText('Wish: a lot')).toBeDefined()
    expect(screen.getByRole('tab', { name: 'Limitations (2)' })).toBeDefined()

    expect(db.rules.map((r) => [r.type, r.hard, r.weight])).toEqual([
      ['NEVER_WEEKDAY', null, 10],
      ['FIXED_DAY_OFF', null, 30],
    ])
  })

  it('offers only shifts that match the contract and checks the form', async () => {
    const db = withDb(createDb())
    const user = userEvent.setup()
    renderApp('/employees/e14?tab=limitations') // Stelios, 6h
    await user.click(await screen.findByRole('button', { name: 'Add limitation' }))
    const form = screen.getByRole('form', { name: 'New limitation' })
    await user.selectOptions(within(form).getByLabelText('Limitation'), 'ALLOWED_SHIFTS')
    expect(await within(form).findAllByRole('checkbox')).toHaveLength(2)
    await user.click(within(form).getByRole('button', { name: 'Add' }))
    expect(within(form).getByText('Pick at least one shift')).toBeDefined()
    await user.click(within(form).getByRole('checkbox', { name: '17:00–23:00' }))
    await user.click(within(form).getByRole('button', { name: 'Add' }))
    expect(await screen.findByText('Only 17:00–23:00')).toBeDefined()
    expect(db.rules[0].params).toEqual({ shifts: ['17:00-23:00'] })
  })

  it('records a date someone can’t work, and edits it', async () => {
    const db = withDb(createDb())
    const user = userEvent.setup()
    renderApp('/employees/e05?tab=limitations')
    await user.click(await screen.findByRole('button', { name: 'Add limitation' }))
    let form = screen.getByRole('form', { name: 'New limitation' })
    await user.selectOptions(within(form).getByLabelText('Limitation'), 'UNAVAILABLE_DATE')
    await user.click(within(form).getByRole('button', { name: 'Add' }))
    expect(within(form).getByText('Pick the first day')).toBeDefined()
    await user.type(within(form).getByLabelText('First day'), '2027-02-17')
    await user.click(within(form).getByRole('button', { name: 'Add' }))
    expect(await screen.findByText('Can’t work 17/02')).toBeDefined()

    await user.click(screen.getByRole('button', { name: 'Edit Can’t work 17/02' }))
    form = screen.getByRole('form', { name: 'Edit Can’t work 17/02' })
    await user.click(within(form).getByRole('switch', { name: /Away/ }))
    await user.click(within(form).getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Away 17/02 (counts as worked)')).toBeDefined()
    expect(db.rules).toHaveLength(1)
    expect(db.rules[0]).toMatchObject({ from: '2027-02-17', to: null, params: { away: true } })
  })

  it('shows pair rules on both trainers’ pages', async () => {
    const db = withDb(createDb())
    const user = userEvent.setup()
    renderApp('/employees/e02?tab=limitations')
    await user.click(await screen.findByRole('button', { name: 'Add limitation' }))
    const form = screen.getByRole('form', { name: 'New limitation' })
    await user.selectOptions(within(form).getByLabelText('Limitation'), 'NOT_WITH')
    await user.selectOptions(within(form).getByLabelText('Not with'), 'e03')
    await user.click(within(form).getByRole('button', { name: 'Add' }))
    expect(await screen.findByText('Not with Fotis')).toBeDefined()
    expect(db.rules[0]).toMatchObject({ employeeId: 'e02', params: { otherEmployeeId: 'e03' } })

    await user.click(screen.getByRole('link', { name: '← All trainers' }))
    await user.click(await screen.findByRole('link', { name: 'Fotis' }))
    await user.click(await screen.findByRole('tab', { name: /^Limitations/ }))
    const others = await screen.findByRole('list', { name: 'Limitations from others' })
    expect(within(others).getByText('Daphne: not with Fotis')).toBeDefined()
  })
})
