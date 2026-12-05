import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { apiHref } from './config'
import { createDb } from './mocks/db'
import { renderApp } from './test/render'
import { server, withDb } from './test/server'

describe('App', () => {
  it('shows the overview with data from the API', async () => {
    renderApp('/')
    expect(await screen.findByRole('heading', { name: 'Overview' })).toBeDefined()
    expect(await screen.findByText('11 × 8h, 2 × 7h, 2 × 6h')).toBeDefined()
    expect(screen.getByText(/^Mon–Fri 07:00–23:00 · Sat 10:00–18:00/)).toBeDefined()
    expect(await screen.findByRole('link', { name: '15 trainers' })).toBeDefined()
    expect((await screen.findAllByRole('link', { name: 'Plan it' })).length).toBeGreaterThan(0)
  })

  it('offers setup when there are no trainers yet', async () => {
    withDb(createDb({ withStaff: false }))
    renderApp('/')
    const start = await screen.findByRole('link', { name: 'Start setup' })
    expect(start.getAttribute('href')).toBe('/setup')
  })

  it('navigates between pages and marks the current one', async () => {
    const user = userEvent.setup()
    renderApp('/')
    const nav = screen.getByRole('navigation', { name: 'Main' })
    await user.click(within(nav).getByRole('link', { name: 'Month' }))
    expect(await screen.findByRole('heading', { name: 'Month' })).toBeDefined()
    expect(within(nav).getByRole('link', { name: 'Month' }).getAttribute('aria-current')).toBe(
      'page',
    )
    expect(await screen.findByText(/No plan yet/)).toBeDefined()
  })

  it('shows API errors with a retry', async () => {
    server.use(
      http.get(apiHref('/employees'), () =>
        HttpResponse.json({ message: 'The database is resting.' }, { status: 503 }),
      ),
    )
    renderApp('/')
    expect(await screen.findByText('The database is resting.')).toBeDefined()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeDefined()
  })

  it('has a "More" menu for the pages not in the phone tab bar', async () => {
    const user = userEvent.setup()
    renderApp('/')
    const phone = screen.getByRole('navigation', { name: 'Phone' })
    expect(within(phone).getByRole('link', { name: 'Week' })).toBeDefined()
    await user.click(within(phone).getByRole('button', { name: 'More' }))
    const menu = document.getElementById('more-menu')!
    await user.click(within(menu).getByRole('link', { name: 'Settings' }))
    expect(await screen.findByRole('heading', { name: 'Settings' })).toBeDefined()
    expect(document.getElementById('more-menu')).toBeNull()
  })

  it('signs out and back in (demo login)', async () => {
    const user = userEvent.setup()
    renderApp('/')
    await user.click(within(screen.getByRole('complementary')).getByRole('button', { name: 'Sign out' }))
    await user.click(await screen.findByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('heading', { name: 'Overview' })).toBeDefined()
  })

  it('shows a not-found page for unknown addresses', async () => {
    renderApp('/nope')
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeDefined()
  })
})
