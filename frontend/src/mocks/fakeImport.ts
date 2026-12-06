/**
 * Demo-mode stand-in for the Excel importer (FR-31): the real one reads the sheet in the
 * API Lambda. Whatever file is uploaded, this returns the preview of one made-up week
 * with fake names (FR-33), shaped like the real preview: a matched trainer, new ones,
 * leave, a day off, a suggested limitation, a warning and a skipped cell.
 */
import type {
  Employee,
  HistoryWeek,
  ImportCommit,
  ImportPreview,
  ImportResult,
  LeaveRecord,
  Rule,
} from '../api/types.gen'
import { isoDate } from '../lib/format'
import { nameKey } from '../lib/quickAdd'
import { addDays, currentWeek } from '../lib/roster'
import { newId, type MockDb } from './db'

const SHEET: { name: string; hours: number; days: [number, string, string][] }[] = [
  {
    name: 'Manos',
    hours: 8,
    days: [0, 1, 2, 3, 4].map((d) => [d, '07:00', '15:00']),
  },
  {
    name: 'Nikos',
    hours: 8,
    days: [0, 1, 2, 3, 4].map((d) => [d, '15:00', '23:00']),
  },
  {
    name: 'Sofia',
    hours: 7,
    days: [
      [1, '08:00', '15:00'],
      [2, '08:00', '15:00'],
      [3, '08:00', '15:00'],
      [4, '08:00', '15:00'],
      [5, '10:00', '17:00'],
    ],
  },
  {
    name: 'Vasso',
    hours: 6,
    days: [
      [0, '17:00', '23:00'],
      [1, '17:00', '23:00'],
      [2, '16:00', '22:00'],
      [3, '17:00', '23:00'],
      [5, '10:00', '16:00'],
    ],
  },
  {
    name: 'Thanos',
    hours: 8,
    days: [
      [2, '15:00', '23:00'],
      [3, '15:00', '23:00'],
      [4, '07:00', '15:00'],
      [5, '10:00', '18:00'],
    ],
  },
]

const keyOf = (name: string) => `k-${nameKey(name)}`

/** The week before this one: what the manager's latest sheet would show. */
export function fakeImportPreview(db: MockDb, today = isoDate(new Date())): ImportPreview {
  const monday = addDays(currentWeek(today), -7)
  const dates = [0, 1, 2, 3, 4, 5].map((d) => addDays(monday, d))
  const existing = new Map(db.employees.map((e) => [nameKey(e.name), e]))
  const nikos = keyOf('Nikos')
  const thanos = keyOf('Thanos')
  return {
    sheet: 'week',
    dates,
    employees: SHEET.map((p) => {
      const match = existing.get(nameKey(p.name))
      return {
        key: keyOf(p.name),
        name: p.name,
        contractHours: match?.contractHours ?? p.hours,
        existingId: match?.id ?? null,
        shifts: p.days.length,
      }
    }),
    historyWeek: SHEET.flatMap((p) =>
      p.days.map(([d, start, end]) => ({ employeeKey: keyOf(p.name), date: dates[d], start, end })),
    ),
    leave: [{ employeeKey: thanos, start: dates[0], end: dates[1] }],
    daysOff: [{ employeeKey: keyOf('Sofia'), date: dates[0] }],
    suggestedRules: [
      {
        employeeKey: nikos,
        type: 'FAMILY_ONLY',
        params: { family: 'night' },
        message: 'Nikos only worked nights (15-23) this week: add ‘nights only’?',
      },
    ],
    warnings: [
      {
        code: 'REST',
        employeeKey: thanos,
        date: dates[4],
        message: `Thanos rests only 8h between ${dates[3].slice(8)}/${dates[3].slice(5, 7)} (15:00-23:00) and ${dates[4].slice(8)}/${dates[4].slice(5, 7)} (07:00-15:00)`,
      },
    ],
    skipped: [{ cell: 'H14', reason: '“??” is not a name or a note' }],
    notes: [
      'Suggestions come from a single week, which is weak evidence: they are off by default, tick only the ones you know are true.',
    ],
  }
}

/** Save what the manager confirmed, like ``setup_import.commit``. */
export function fakeImportCommit(db: MockDb, body: ImportCommit): ImportResult {
  const byName = new Map(db.employees.map((e) => [nameKey(e.name), e]))
  const ids = new Map<string, string>()
  const created: Employee[] = []
  const matched: Employee[] = []
  for (const row of body.employees.filter((r) => !r.sameAs)) {
    const found =
      (row.existingId && db.employees.find((e) => e.id === row.existingId)) ||
      byName.get(nameKey(row.name))
    if (found) {
      ids.set(row.key, found.id)
      if (!matched.includes(found)) matched.push(found)
      continue
    }
    const employee: Employee = {
      id: newId(),
      name: row.name.trim(),
      contractHours: row.contractHours,
      daysPerWeek: 5,
      leaveAllowance: {},
      active: true,
      note: '',
    }
    db.employees.push(employee)
    byName.set(nameKey(employee.name), employee)
    ids.set(row.key, employee.id)
    created.push(employee)
  }
  for (const row of body.employees) if (row.sameAs) ids.set(row.key, ids.get(row.sameAs)!)

  let historyWeek: HistoryWeek | null = null
  if (body.historyWeek?.length) {
    const first = body.historyWeek[0].date
    const weekStart = addDays(first, -((new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7))
    historyWeek = {
      weekStart,
      importedAt: new Date().toISOString(),
      source: 'excel',
      assignments: body.historyWeek.map((s) => ({
        employeeId: ids.get(s.employeeKey)!,
        date: s.date,
        start: s.start,
        end: s.end,
      })),
    }
    db.history = [...db.history.filter((h) => h.weekStart !== weekStart), historyWeek]
  }
  const leave: LeaveRecord[] = (body.leave ?? []).map((l) => ({
    id: newId(),
    employeeId: ids.get(l.employeeKey)!,
    start: l.start,
    end: l.end,
    type: 'annual',
  }))
  db.leave.push(...leave)
  const rules: Rule[] = (body.rules ?? []).map((r) => ({
    id: newId(),
    employeeId: ids.get(r.employeeKey)!,
    type: r.type,
    params: r.params,
  }))
  db.rules.push(...rules)
  return { created, matched, historyWeek, leave, rules }
}
