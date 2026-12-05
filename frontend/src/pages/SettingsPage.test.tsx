import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { apiHref } from '../config'
import { createDb } from '../mocks/db'
import { renderApp } from '../test/render'
import { server, withDb } from '../test/server'

describe('Settings', () => {
  it('edits and saves the global rules', async () => {
    const db = withDb(createDb())
    const user = userEvent.setup()
    renderApp('/settings')
    const rest = await screen.findByLabelText('Minimum rest between shifts (hours)')
    expect((rest as HTMLInputElement).value).toBe('11')
    await user.clear(rest)
    await user.type(rest, '12')
    await user.click(screen.getByRole('switch', { name: /Share Saturdays evenly/ }))
    await user.selectOptions(screen.getByLabelText('Count leave days as'), '6')
    await user.click(screen.getByRole('button', { name: 'More: At least (people)' }))
    await user.click(screen.getByRole('button', { name: 'Save settings' }))
    expect(await screen.findByText('Settings saved.')).toBeDefined()
    expect(db.settings).toMatchObject({
      minRestHours: 12,
      fairSaturdays: false,
      leaveCountingBasis: 6,
      peakFloor: { minStaff: 6, fromHour: 8, toHour: 21 },
    })
    expect(db.settings.weights?.extraDay).toBe(8000) // advanced values kept
  })

  it('turns the peak floor off', async () => {
    const db = withDb(createDb())
    const user = userEvent.setup()
    renderApp('/settings')
    await user.click(await screen.findByRole('switch', { name: /Keep a minimum in busy hours/ }))
    expect(screen.queryByLabelText('From')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Save settings' }))
    await screen.findByText('Settings saved.')
    expect(db.settings.peakFloor).toBeNull()
  })

  it('shows field errors from the server', async () => {
    server.use(
      http.put(apiHref('/settings'), () =>
        HttpResponse.json(
          {
            message: 'invalid request body',
            details: [{ loc: ['minRestHours'], message: 'Input should be less than 24' }],
          },
          { status: 422 },
        ),
      ),
    )
    const user = userEvent.setup()
    renderApp('/settings')
    await user.click(await screen.findByRole('switch', { name: /Share Saturdays evenly/ }))
    await user.click(screen.getByRole('button', { name: 'Save settings' }))
    expect(await screen.findByText('Input should be less than 24')).toBeDefined()
    expect(screen.getByText(/invalid request body/)).toBeDefined()
  })
})
