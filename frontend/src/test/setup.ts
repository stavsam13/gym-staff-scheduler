import { cleanup } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, beforeEach } from 'vitest'
import { server, withDb } from './server'

beforeAll(() => {
  server.listen({ onUnhandledFrame: 'error' })
  // jsdom has no canvas: the roster picture and its preview are skipped in tests
  HTMLCanvasElement.prototype.getContext = () => null
})
beforeEach(() => {
  withDb()
  // tips and setup progress are remembered on the device: every test starts fresh
  window.localStorage.clear()
})
afterEach(() => cleanup())
afterAll(() => server.close())
