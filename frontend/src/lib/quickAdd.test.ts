import { describe, expect, it } from 'vitest'
import type { Employee } from '../api/types.gen'
import { nameKey, parseList, rowProblem } from './quickAdd'

describe('quick-add', () => {
  it('reads a pasted list with or without hours', () => {
    expect(parseList('Alpha\n  Beta 7\nGamma, 6h\nDelta\t8\n\nΕψιλον 7 ώρες\nOmega 25', 8)).toEqual([
      { name: 'Alpha', contractHours: 8 },
      { name: 'Beta', contractHours: 7 },
      { name: 'Gamma', contractHours: 6 },
      { name: 'Delta', contractHours: 8 },
      { name: 'Εψιλον', contractHours: 7 },
      { name: 'Omega 25', contractHours: 8 },
    ])
  })

  it('matches names without case or accents', () => {
    expect(nameKey('  Μαρία  Κ. ')).toBe(nameKey('ΜΑΡΙΑ Κ.'))
  })

  it('flags names already added or listed twice', () => {
    const existing = [{ id: 'e1', name: 'Μαρία', contractHours: 8 }] as Employee[]
    const rows = [
      { name: 'ΜΑΡΙΑ', contractHours: 8 },
      { name: 'Beta', contractHours: 8 },
      { name: 'beta', contractHours: 7 },
      { name: '', contractHours: 8 },
    ]
    expect(rows.map((r, i) => rowProblem(r, i, rows, existing))).toEqual([
      'Already added',
      null,
      'Listed twice',
      null,
    ])
  })
})
