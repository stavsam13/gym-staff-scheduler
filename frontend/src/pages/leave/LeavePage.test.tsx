import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDb } from '../../mocks/db'
import { renderApp } from '../../test/render'
import { withDb } from '../../test/server'

const balanceRow = (name: string) =>
  within(screen.getByRole('table', { name: 'Leave balances 2027' }))
    .getByRole('link', { name })
    .closest('tr')!

const cells = (row: HTMLElement) => [...row.querySelectorAll('td')].map((td) => td.textContent)

async function fillDates(form: HTMLElement, first: string, last: string) {
  const user = userEvent.setup()
  await user.clear(within(form).getByLabelText('First day'))
  await user.type(within(form).getByLabelText('First day'), first)
  await user.clear(within(form).getByLabelText('Last day'))
  await user.type(within(form).getByLabelText('Last day'), last)
}

describe('Leave page', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-02-10T10:00:00') })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows the month and every trainer’s balance', async () => {
    const db = withDb(createDb())
    db.employees[1].leaveAllowance = { '2027': 20 } // Daphne
    renderApp('/leave')
    expect(await screen.findByRole('heading', { name: 'February 2027' })).toBeDefined()
    expect(screen.getByText('Nobody is off in February 2027.')).toBeDefined()
    expect(screen.getByRole('table', { name: 'Who is off in February 2027' })).toBeDefined()
    expect(await screen.findByRole('table', { name: 'Leave balances 2027' })).toBeDefined()
    expect(cells(balanceRow('Daphne')).slice(0, 3)).toEqual(['20', '0', '20'])
    expect(within(balanceRow('Fotis')).getByRole('link', { name: 'Set Fotis’s allowance' }))
  })

  it('sets one allowance for everyone who has none, in one go', async () => {
    const db = withDb(createDb())
    db.employees[1].leaveAllowance = { '2027': 25 } // Daphne keeps hers
    const user = userEvent.setup()
    renderApp('/leave')
    const form = await screen.findByRole('form', { name: 'Annual-leave allowance' })
    expect(within(form).getByText('14 trainers have no allowance for 2027 yet.')).toBeDefined()
    await user.click(within(form).getByRole('button', { name: 'More: Days per year' }))
    await user.click(within(form).getByRole('button', { name: 'Set for these 14' }))
    await vi.waitFor(() =>
      expect(screen.queryByRole('form', { name: 'Annual-leave allowance' })).toBeNull(),
    )
    expect(db.employees[0].leaveAllowance).toEqual({ '2027': 21 })
    expect(db.employees[1].leaveAllowance).toEqual({ '2027': 25 })
    expect(cells(balanceRow('Fotis')).slice(0, 3)).toEqual(['21', '0', '21'])
  })

  it('adds leave, showing the days it costs before saving', async () => {
    const db = withDb(createDb())
    db.employees[1].leaveAllowance = { '2027': 20 }
    const user = userEvent.setup()
    renderApp('/leave')
    await user.click(await screen.findByRole('button', { name: 'Add leave' }))
    const form = screen.getByRole('form', { name: 'New leave' })
    await user.selectOptions(within(form).getByLabelText('Trainer'), 'e02')
    await fillDates(form, '2027-03-12', '2027-03-19')
    expect(
      await within(form).findByText(
        '5 working days of annual leave (Mon–Fri; 1 public holiday not counted).',
      ),
    ).toBeDefined()
    expect(within(form).getByText('Daphne will have 15 of 20 days left in 2027.')).toBeDefined()
    await user.click(within(form).getByRole('button', { name: 'Add leave' }))
    expect(await screen.findByText('Added annual leave for Daphne, 12/03–19/03.')).toBeDefined()
    expect(db.leave).toMatchObject([
      { employeeId: 'e02', start: '2027-03-12', end: '2027-03-19', type: 'annual' },
    ])
    await vi.waitFor(() =>
      expect(cells(balanceRow('Daphne')).slice(0, 3)).toEqual(['20', '5', '15']),
    )

    await user.click(screen.getByRole('button', { name: 'Next month' }))
    const list = screen.getByRole('list', { name: 'Leave in March 2027' })
    expect(within(list).getByText('Daphne')).toBeDefined()
    expect(within(list).getByText('5 days')).toBeDefined()
  })

  it('checks the dates', async () => {
    withDb(createDb())
    const user = userEvent.setup()
    renderApp('/leave?add=1')
    const form = await screen.findByRole('form', { name: 'New leave' })
    await user.clear(within(form).getByLabelText('First day'))
    await user.click(within(form).getByRole('button', { name: 'Add leave' }))
    expect(within(form).getByText('Pick the first day')).toBeDefined()
  })

  it('adds leave from an empty day and warns about overlaps and the allowance', async () => {
    const db = withDb(createDb())
    db.employees[2].leaveAllowance = { '2027': 3 } // Fotis
    db.leave.push({
      id: 'l1',
      employeeId: 'e03',
      start: '2027-02-01',
      end: '2027-02-02',
      type: 'sick',
      note: '',
    })
    const user = userEvent.setup()
    renderApp('/leave')
    await user.click(await screen.findByRole('button', { name: 'Add leave for Fotis on 03/02' }))
    const form = screen.getByRole('form', { name: 'New leave' })
    expect((within(form).getByLabelText('Trainer') as HTMLSelectElement).value).toBe('e03')
    await fillDates(form, '2027-02-01', '2027-02-05')
    expect(await within(form).findByText(/already has sick leave 01\/02–02\/02/)).toBeDefined()
    expect(
      within(form).getByText('That is 2 days over Fotis’s 3 for 2027. You can still save it.'),
    ).toBeDefined()
    await user.click(within(form).getByRole('button', { name: 'Add leave' }))
    expect(await screen.findByText('Added annual leave for Fotis, 01/02–05/02.')).toBeDefined()
    expect(screen.getByText('Overlaps other sick leave, 01/02 to 02/02/2027')).toBeDefined()
    expect(
      screen.getByText('2027: 5 annual-leave days used, 2 over the allowance of 3'),
    ).toBeDefined()
  })

  it('edits leave from the calendar and removes it from the list', async () => {
    const db = withDb(createDb())
    db.leave.push({
      id: 'l1',
      employeeId: 'e03',
      start: '2027-02-01',
      end: '2027-02-05',
      type: 'annual',
      note: '',
    })
    const user = userEvent.setup()
    renderApp('/leave')
    await user.click(await screen.findByRole('button', { name: 'Fotis: annual leave 01/02–05/02' }))
    let form = screen.getByRole('form', { name: 'Edit leave' })
    await user.selectOptions(within(form).getByLabelText('Type'), 'other')
    await user.clear(within(form).getByLabelText('Last day'))
    await user.type(within(form).getByLabelText('Last day'), '2027-02-03')
    await user.click(within(form).getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Saved other leave for Fotis, 01/02–03/02.')).toBeDefined()
    expect(db.leave).toEqual([
      {
        id: 'l1',
        employeeId: 'e03',
        start: '2027-02-01',
        end: '2027-02-03',
        type: 'other',
        note: '',
      },
    ])

    await user.click(screen.getByRole('button', { name: 'Edit Fotis’s leave 01/02–03/02' }))
    form = screen.getByRole('form', { name: 'Edit leave' })
    await user.click(within(form).getByRole('button', { name: 'Remove…' }))
    await user.click(within(form).getByRole('button', { name: 'Yes, remove this leave' }))
    expect(await screen.findByText('Removed Fotis’s other leave, 01/02–03/02.')).toBeDefined()
    expect(db.leave).toEqual([])
    expect(screen.getByText('Nobody is off in February 2027.')).toBeDefined()
  })

  it('opens from the trainer page with the trainer picked', async () => {
    withDb(createDb())
    const user = userEvent.setup()
    renderApp('/employees/e05')
    await user.click(await screen.findByRole('link', { name: 'Add leave for Ioanna' }))
    const form = await screen.findByRole('form', { name: 'New leave' })
    expect((within(form).getByLabelText('Trainer') as HTMLSelectElement).value).toBe('e05')
    expect((within(form).getByLabelText('First day') as HTMLInputElement).value).toBe('2027-02-10')
  })
})
