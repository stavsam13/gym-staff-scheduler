/**
 * Bulk quick-add (FR-30): turn a pasted list into rows of name + hours a day.
 * Accepts one name per line, optionally followed by the hours: "Maria 7", "Maria, 7h",
 * "Maria<TAB>7" (a column copied from Excel).
 */
import type { Employee } from '../api/types.gen'

export interface QuickRow {
  name: string
  contractHours: number
}

const WITH_HOURS = /^(.*?)[\s,;:\t]+(\d{1,2})\s*(?:h|ω|ώρες|hours?)?\.?$/i

export function parseList(text: string, defaultHours: number): QuickRow[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const match = WITH_HOURS.exec(line)
      const hours = match ? Number(match[2]) : NaN
      if (match && match[1].trim() && hours >= 1 && hours <= 12) {
        return { name: match[1].trim(), contractHours: hours }
      }
      return { name: line, contractHours: defaultHours }
    })
}

/** Same name without case, accents or extra spaces (like the backend's name_key). */
export function nameKey(name: string): string {
  return name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLocaleLowerCase('el')
}

/** Why a row will be skipped, or null when it will be added. */
export function rowProblem(row: QuickRow, index: number, rows: QuickRow[], existing: Employee[]) {
  const key = nameKey(row.name)
  if (!key) return null
  if (existing.some((e) => nameKey(e.name) === key)) return 'Already added'
  if (rows.findIndex((r) => nameKey(r.name) === key) < index) return 'Listed twice'
  return null
}
