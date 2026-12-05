import { http, HttpResponse } from 'msw'
import { afterEach, describe, expect, it } from 'vitest'
import { apiHref } from '../config'
import { server } from '../test/server'
import { ApiError, request, setTokenGetter } from './client'
import { api } from './endpoints'

afterEach(() => setTokenGetter(async () => null))

describe('api client', () => {
  it('sends the bearer token and JSON', async () => {
    let seen: { auth: string | null; body: unknown } | null = null
    server.use(
      http.put(apiHref('/settings'), async ({ request: req }) => {
        seen = { auth: req.headers.get('authorization'), body: await req.json() }
        return HttpResponse.json({ minRestHours: 11 })
      }),
    )
    setTokenGetter(async () => 'abc')
    await api.settings.put({ minRestHours: 11 })
    expect(seen).toEqual({ auth: 'Bearer abc', body: { minRestHours: 11 } })
  })

  it('turns error bodies into ApiError with field details', async () => {
    server.use(
      http.post(apiHref('/employees'), () =>
        HttpResponse.json(
          { message: 'invalid request body', details: [{ loc: ['name'], message: 'too short' }] },
          { status: 422 },
        ),
      ),
    )
    const error = await api.employees.create({ name: '', contractHours: 8 }).catch((e) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect(error.status).toBe(422)
    expect(error.details[0].loc).toEqual(['name'])
  })

  it('returns nothing for 204 and text for CSV', async () => {
    server.use(
      http.delete(apiHref('/leave/x'), () => new HttpResponse(null, { status: 204 })),
      http.get(apiHref('/publications/2027-02-01/v/1/export.csv'), () =>
        HttpResponse.text('name,Mon\n', { headers: { 'content-type': 'text/csv' } }),
      ),
    )
    expect(await api.leave.remove('x')).toBeUndefined()
    expect(await api.publications.csv('2027-02-01', 1)).toBe('name,Mon\n')
  })

  it('reports an unreachable server in plain words', async () => {
    server.use(http.get(apiHref('/settings'), () => HttpResponse.error()))
    await expect(request('GET', '/settings')).rejects.toThrow('Can’t reach the server')
  })

  it('uploads raw bytes for the Excel import', async () => {
    let type: string | null = null
    server.use(
      http.post(apiHref('/setup/import/excel'), ({ request: req }) => {
        type = req.headers.get('content-type')
        return HttpResponse.json({ employees: [] })
      }),
    )
    await api.setup.importExcel(new Blob([new Uint8Array([1, 2, 3])]))
    expect(type).toBe('application/octet-stream')
  })
})
