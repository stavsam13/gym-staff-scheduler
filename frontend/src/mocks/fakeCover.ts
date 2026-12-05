/**
 * "Who can cover?" for the mock API, the way the backend's ``who_can_cover`` works:
 * try each trainer in the slot, check the result with the (mock) rule checker, and rank
 * by what the change newly breaks. Only as good as ``fakeCheck``.
 */
import type { Assignment, Candidate, CoverResponse, Violation } from '../api/types.gen'
import { weekdayOf } from '../lib/leave'
import { coverage, hoursOf, missingHours, slotsFor } from '../lib/roster'
import { minutesOf } from '../lib/staffing'
import type { MockDb } from './db'
import { fakeCheck } from './fakeCheck'

// the planner's default weights (PRD §8.5), like the backend's ranking
const SHORT = { peak: 6_000, normal: 3_000, low: 1_000 } as const
const cost = (v: Violation) =>
  v.severity === 'hard'
    ? 1_000_000
    : v.code === 'UNDERSTAFFED'
      ? 0
      : v.code === 'EXTRA_DAY'
        ? 8_000
        : v.severity === 'policy'
          ? 500
          : 100
const key = (v: Violation) => `${v.code} ${v.employeeId} ${v.date} ${v.message}`
const label = (a: { start: string; end: string }) => `${a.start}-${a.end}`

/** The slot, or the shift of the person's contract length that overlaps it most. */
export function fitShift(
  db: MockDb,
  date: string,
  slot: { start: string; end: string },
  hours: number,
): { start: string; end: string } {
  const { start, end } = slot
  if (hoursOf(slot) === hours) return { start, end }
  const overlap = (s: { start: string; end: string }) =>
    Math.min(minutesOf(s.end), minutesOf(end)) - Math.max(minutesOf(s.start), minutesOf(start))
  const options = db.shiftTypes
    .filter((st) => st.weekdays.includes(weekdayOf(date)) && hoursOf(st) === hours)
    .sort((a, b) => overlap(b) - overlap(a))
  const best = options[0]
  return best ? { start: best.start, end: best.end } : { start, end }
}

export interface CoverQuestion {
  date: string
  start: string
  end: string
  assigneeId?: string | null
  markUnavailable?: boolean
  showAll?: boolean
}

export function fakeCover(
  db: MockDb,
  month: string,
  plan: Assignment[],
  q: CoverQuestion,
): CoverResponse {
  const { date, start, end, assigneeId, markUnavailable, showAll } = q
  const base = plan.filter(
    (a) => !(markUnavailable && a.employeeId === assigneeId && a.date === date),
  )
  const issues = (list: Assignment[]) => {
    const r = fakeCheck(db, month, list)
    return [...r.hard, ...r.warnings]
  }
  const known = new Set(issues(base).map(key))
  const onDay = new Map(base.filter((a) => a.date === date).map((a) => [a.employeeId, a]))
  const assignee = assigneeId ? onDay.get(assigneeId) : undefined
  const slots = slotsFor(date, db.staffingCurve, db.overrides)
  const missingBefore = missingHours(coverage(date, base, slots))
  const assign = (employeeId: string, s: { start: string; end: string }): Assignment => ({
    date,
    employeeId,
    start: s.start,
    end: s.end,
  })
  const fit = (hours: number) => fitShift(db, date, { start, end }, hours)

  const out: Candidate[] = []
  for (const e of db.employees.filter((x) => x.active !== false)) {
    if (e.id === assigneeId) continue
    const own = onDay.get(e.id)
    let shift = fit(e.contractHours)
    let kind: Candidate['kind']
    let trial: Assignment[]
    let changed = [e.id]
    if (!own) {
      kind = 'fill'
      trial = [...base, assign(e.id, shift)]
    } else if (assignee && !markUnavailable) {
      if (label(own) === label(assignee)) continue
      kind = 'swap'
      shift = { start: assignee.start, end: assignee.end }
      trial = [
        ...base.filter((a) => !(a.date === date && (a.employeeId === e.id || a === assignee))),
        assign(e.id, assignee),
        assign(assignee.employeeId, own),
      ]
      changed = [e.id, assignee.employeeId]
    } else {
      if (label(own) === label(shift)) continue
      kind = 'move'
      trial = [
        ...base.filter((a) => !(a.date === date && a.employeeId === e.id)),
        assign(e.id, shift),
      ]
    }
    const fresh = issues(trial).filter((v) => !known.has(key(v)))
    const hours = coverage(date, trial, slots)
    const missing = missingHours(hours)
    // like the backend's UNDERSTAFFED: the change leaves the day shorter than before
    if (missing > missingBefore)
      fresh.push({
        code: 'UNDERSTAFFED',
        severity: 'policy',
        message: `Leaves the day ${missing - missingBefore} more trainer-${missing - missingBefore === 1 ? 'hour' : 'hours'} short`,
        date,
      })
    const status: Candidate['status'] = fresh.some((v) => v.severity === 'hard')
      ? 'invalid'
      : fresh.length
        ? 'cost'
        : 'ok'
    if (status === 'invalid' && !showAll) continue
    out.push({
      employeeId: e.id,
      name: e.name,
      kind,
      status,
      shift: label(shift),
      newViolations: fresh,
      missingHoursAfter: missing,
      score:
        fresh.reduce((sum, v) => sum + cost(v), 0) +
        hours.reduce(
          (sum, h) => sum + SHORT[h.priority] * Math.max(0, h.required - h.onDuty.length),
          0,
        ),
      changes: trial.filter((a) => a.date === date && changed.includes(a.employeeId)),
    })
  }
  const kindRank = { fill: 0, swap: 1, move: 2 }
  out.sort(
    (a, b) =>
      Number(a.status === 'invalid') - Number(b.status === 'invalid') ||
      a.score - b.score ||
      kindRank[a.kind] - kindRank[b.kind] ||
      a.name.localeCompare(b.name),
  )
  return { date, start, end, candidates: out }
}
