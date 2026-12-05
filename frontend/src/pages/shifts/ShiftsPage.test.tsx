import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { createDb } from '../../mocks/db'
import { renderApp } from '../../test/render'
import { withDb } from '../../test/server'

const group = (hours: number) => screen.getByRole('region', { name: `${hours}h shifts` })

describe('Shift types', () => {
  it('groups shift types by length and relates them to contracts', async () => {
    renderApp('/shifts')
    expect(await screen.findByRole('region', { name: '8h shifts' })).toBeDefined()
    expect(within(group(8)).getByText('For the 11 trainers on 8h contracts.')).toBeDefined()
    expect(within(group(6)).getByText('16-22')).toBeDefined()
    expect(within(group(8)).getByText('Sat 10-18')).toBeDefined()
  })

  it('adds a shift type, naming it from its hours', async () => {
    const db = withDb(createDb())
    const user = userEvent.setup()
    renderApp('/shifts')
    await user.click(await screen.findByRole('button', { name: 'Add shift type' }))
    const form = screen.getByRole('form', { name: 'New shift type' })
    await user.selectOptions(within(form).getByLabelText('Starts'), '09:00')
    await user.selectOptions(within(form).getByLabelText('Ends'), '17:00')
    expect(within(form).getByText('8h shift')).toBeDefined()
    await user.click(within(form).getByRole('button', { name: 'Add' }))
    expect(await within(group(8)).findByText('09-17')).toBeDefined()
    expect(db.shiftTypes.find((t) => t.name === '09-17')?.weekdays).toEqual([0, 1, 2, 3, 4])
  })

  it('checks times and days before saving', async () => {
    const db = withDb(createDb())
    const before = db.shiftTypes.length
    const user = userEvent.setup()
    renderApp('/shifts')
    await user.click(await screen.findByRole('button', { name: 'Add shift type' }))
    const form = screen.getByRole('form', { name: 'New shift type' })
    await user.selectOptions(within(form).getByLabelText('Ends'), '07:00')
    for (const day of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']) {
      await user.click(within(form).getByRole('checkbox', { name: day }))
    }
    await user.click(within(form).getByRole('button', { name: 'Add' }))
    expect(within(form).getByText('Must end after it starts')).toBeDefined()
    expect(within(form).getByText('Pick at least one day')).toBeDefined()
    expect(db.shiftTypes.length).toBe(before)
  })

  it('edits a shift type and warns about closed hours', async () => {
    const db = withDb(createDb())
    const user = userEvent.setup()
    renderApp('/shifts')
    await user.click(await screen.findByRole('button', { name: 'Edit 07-15' }))
    const form = screen.getByRole('form', { name: 'Edit 07-15' })
    await user.click(within(form).getByRole('checkbox', { name: 'Sat' }))
    expect(within(form).getByText(/isn’t open for all of these hours on Sat/)).toBeDefined()
    await user.click(within(form).getByRole('button', { name: 'Save' }))
    expect(await screen.findByText(/outside opening hours on Sat/)).toBeDefined()
    expect(db.shiftTypes.find((t) => t.id === 'm07')?.weekdays).toEqual([0, 1, 2, 3, 4, 5])
  })

  it('asks before deleting', async () => {
    const db = withDb(createDb())
    const user = userEvent.setup()
    renderApp('/shifts')
    await user.click(await screen.findByRole('button', { name: 'Delete 17-23' }))
    await user.click(screen.getByRole('button', { name: 'Delete 17-23' }))
    await screen.findByRole('region', { name: '6h shifts' })
    expect(await within(group(6)).findByText('16-22')).toBeDefined()
    expect(within(group(6)).queryByText('17-23')).toBeNull()
    expect(db.shiftTypes.some((t) => t.id === 'n17')).toBe(false)
  })
})

describe('Staffing', () => {
  it('shows the week’s need against the trainers’ capacity', async () => {
    renderApp('/shifts?tab=staffing')
    expect(await screen.findByText('530')).toBeDefined()
    expect(await screen.findByText('570')).toBeDefined()
    expect(screen.getByText(/Only 40 spare/)).toBeDefined()
    expect(screen.getByText(/Monday needs/).textContent).toBe('Monday needs 98 person-hours.')
  })

  it('edits hourly minimums and saves', async () => {
    const db = withDb(createDb())
    const user = userEvent.setup()
    renderApp('/shifts?tab=staffing')
    const save = await screen.findByRole('button', { name: 'Save staffing' })
    expect((save as HTMLButtonElement).disabled).toBe(true)
    await user.click(screen.getByRole('button', { name: 'More: Minimum 07:00–08:00' }))
    expect(screen.getByText(/Monday needs/).textContent).toBe('Monday needs 99 person-hours.')
    await user.selectOptions(screen.getByLabelText('Priority 22:00–23:00'), 'normal')
    await user.click(save)
    expect(await screen.findByText('Staffing saved.')).toBeDefined()
    expect(db.staffingCurve['0'][0]).toEqual({ hour: 7, minStaff: 4, priority: 'low' })
    expect(db.staffingCurve['0'].at(-1)?.priority).toBe('normal')
    expect(db.staffingCurve['1'][0].minStaff).toBe(3) // other days untouched
  })

  it('changes opening hours and copies a weekday to Mon–Fri', async () => {
    const db = withDb(createDb())
    const user = userEvent.setup()
    renderApp('/shifts?tab=staffing')
    await user.selectOptions(await screen.findByLabelText('Opens'), '8')
    expect(screen.queryByText('07:00–08:00')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Copy Mon to Mon–Fri' }))
    await user.click(screen.getByRole('tab', { name: 'Sun' }))
    await user.click(screen.getByRole('switch', { name: /Open on Sunday/ }))
    await user.click(screen.getByRole('button', { name: 'Save staffing' }))
    await screen.findByText('Staffing saved.')
    for (const day of ['0', '1', '2', '3', '4']) expect(db.staffingCurve[day][0].hour).toBe(8)
    expect(db.staffingCurve['6'].map((slot) => slot.hour)).toEqual([
      7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22,
    ])
  })
})

describe('Special days', () => {
  it('adds a closed day and a short day, then removes one', async () => {
    const db = withDb(createDb())
    const user = userEvent.setup()
    renderApp('/shifts?tab=special')
    expect(await screen.findByText('No special days coming up.')).toBeDefined()

    await user.click(screen.getByRole('button', { name: 'Add special day' }))
    let form = screen.getByRole('form', { name: 'New special day' })
    const date = within(form).getByLabelText('Date')
    await user.clear(date)
    await user.type(date, '2099-12-25')
    await user.click(within(form).getByRole('button', { name: 'Add' }))
    expect(await screen.findByText('Friday 25/12/2099')).toBeDefined()

    await user.click(screen.getByRole('button', { name: 'Add special day' }))
    form = screen.getByRole('form', { name: 'New special day' })
    const date2 = within(form).getByLabelText('Date')
    await user.clear(date2)
    await user.type(date2, '2099-12-24')
    await user.selectOptions(within(form).getByLabelText('The gym is'), 'hours')
    await user.selectOptions(within(form).getByLabelText('Closes'), '14')
    await user.click(within(form).getByRole('button', { name: 'Add' }))
    expect(await screen.findByText('Open 10:00–14:00 · at least 3 people')).toBeDefined()
    expect(db.overrides.find((o) => o.date === '2099-12-24')?.slots).toHaveLength(4)

    await user.click(screen.getByRole('button', { name: 'Remove Friday 25/12/2099' }))
    await screen.findByText('Thursday 24/12/2099')
    expect(screen.queryByText('Friday 25/12/2099')).toBeNull()
    expect(db.overrides).toHaveLength(1)
  })
})
