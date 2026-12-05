/**
 * A stand-in for the solver in the mock API. The real planner (CP-SAT) runs in the
 * backend; this greedy fill only has to look like a plan: it respects leave, away days,
 * closed days, each trainer's days per week and shift length, and puts people where the
 * staffing curve is emptiest. Like the real one it keeps locked shifts and published
 * weeks, a re-plan keeps what still works, and it can plan just some weeks, starting
 * from last week's shifts (FR-22a). Re-planning a week keeps the shifts that still fit
 * and moves the ones a change request rules out (FR-22b). It knows nothing about fairness,
 * and of the limitations only the per-day ones requests use.
 */
import type { Assignment, AssignmentChange, PlanVersion, Publication } from '../api/types.gen'
import { eachDay, weekdayOf } from '../lib/leave'
import {
  addDays,
  cellOf,
  coverage,
  isAway,
  mondayOf,
  mondaysOf,
  planningDates,
  slotsFor,
  weekDates,
} from '../lib/roster'
import { minutesOf, shiftHours } from '../lib/staffing'
import { addMonths } from '../lib/leave'
import { shortDate, WEEKDAYS } from '../lib/format'
import { breaksRule, requestDays, requestWhat, requestWhen, unmetDays } from '../lib/requests'
import { isHard } from '../lib/rules'
import type { MockDb } from './db'
import { fakeCheck } from './fakeCheck'

const free = (db: MockDb, employeeId: string, date: string) =>
  cellOf(employeeId, date, [], db.leave, db.rules).kind === 'off'

/** No firm rule or change request against working ``shift`` on ``date``. */
const allowed = (
  db: MockDb,
  employeeId: string,
  date: string,
  shift: { start: string; end: string },
) =>
  db.rules.every(
    (r) =>
      r.employeeId !== employeeId ||
      r.type === 'PINNED_ASSIGNMENT' ||
      !(isHard(r) || r.request) ||
      !breaksRule(r, date, shift),
  )

export interface FillOptions {
  /** Fill only these weeks (Mondays); default every week of the month. */
  weeks?: string[]
  /** Shifts to repeat: last week's, keyed "employeeId weekday". */
  template?: Map<string, Assignment>
}

/** Fill every week of ``month`` around the ``fixed`` assignments. */
export function fakeAssignments(
  db: MockDb,
  month: string,
  fixed: Assignment[] = [],
  shuffle = 0,
  { weeks, template }: FillOptions = {},
): Assignment[] {
  const out: Assignment[] = [...fixed]
  const staff = db.employees.filter((e) => e.active !== false)
  const taken = (id: string, d: string) => out.some((a) => a.employeeId === id && a.date === d)
  const wanted = (id: string, d: string) => template?.get(`${id} ${weekdayOf(d)}`)
  mondaysOf(month).forEach((monday, week) => {
    if (weeks && !weeks.includes(monday)) return
    const days = weekDates(monday)
    const slots = Object.fromEntries(
      days.map((d) => [d, slotsFor(d, db.staffingCurve, db.overrides)]),
    )
    const need = (d: string) => slots[d].reduce((sum, s) => sum + s.minStaff, 0) || 0
    const given: Record<string, number> = Object.fromEntries(
      days.map((d) => [d, out.filter((a) => a.date === d).length * 8]),
    )
    // a different trainer goes first each week, so nobody always gets the leftovers
    const order = staff.map((_, i) => staff[(i + week * 4 + shuffle) % staff.length])
    for (const e of order) {
      const shifts = (d: string) =>
        db.shiftTypes.filter(
          (st) =>
            st.weekdays.includes(weekdayOf(d)) &&
            shiftHours(st) === e.contractHours &&
            allowed(db, e.id, d, st),
        )
      const already = days.filter((d) => taken(e.id, d)).length
      // like the contract: leave on Mon–Fri (or Mon–Sat) lowers the days owed that week
      const basis = db.settings.leaveCountingBasis ?? 5
      const onLeave = days.filter(
        (d) => weekdayOf(d) < basis && cellOf(e.id, d, [], db.leave, []).kind === 'leave',
      ).length
      const owed = Math.max(0, (e.daysPerWeek ?? 5) - onLeave)
      const open = days.filter(
        (d) => need(d) > 0 && free(db, e.id, d) && !taken(e.id, d) && shifts(d).length,
      )
      const picked = open
        .sort(
          (a, b) =>
            Number(!wanted(e.id, a)) - Number(!wanted(e.id, b)) ||
            given[a] / need(a) - given[b] / need(b),
        )
        .slice(0, Math.max(0, owed - already))
      for (const d of picked) {
        const today = out.filter((a) => a.date === d)
        // the shift that fills the most still-missing hours
        const filled = (st: { start: string; end: string }) =>
          coverage(d, [...today, { ...st, date: d, employeeId: e.id }], slots[d]).reduce(
            (sum, h) => sum + Math.min(h.onDuty.length, h.required),
            0,
          )
        // keep the 11h rest with the shifts already placed the day before and after
        const minRest = (db.settings.minRestHours ?? 11) * 60
        const mine = (day: string) => out.find((a) => a.employeeId === e.id && a.date === day)
        const before = mine(addDays(d, -1))
        const after = mine(addDays(d, 1))
        const rested = shifts(d).filter(
          (st) =>
            (!before || 24 * 60 + minutesOf(st.start) - minutesOf(before.end) >= minRest) &&
            (!after || 24 * 60 + minutesOf(after.start) - minutesOf(st.end) >= minRest),
        )
        const same = rested.find((st) => st.start === wanted(e.id, d)?.start)
        const best =
          same ?? (rested.length ? rested : shifts(d)).sort((a, b) => filled(b) - filled(a))[0]
        out.push({ date: d, employeeId: e.id, start: best.start, end: best.end })
        given[d] += e.contractHours
      }
    }
  })
  return out.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.start.localeCompare(b.start) ||
      a.employeeId.localeCompare(b.employeeId),
  )
}

export interface SolveOptions {
  base?: PlanVersion
  /** Re-plan: keep everything before this day. */
  fromDate?: string
  /** Plan only these weeks (Mondays) and keep the rest of ``base``. */
  weeks?: string[] | null
  followLastWeek?: boolean
}

/** What was worked in the week before ``monday``: from ``own``, another month's plan, or
 * an imported sheet week, like the backend. */
export function weekBefore(
  db: MockDb,
  month: string,
  own: Assignment[] | undefined,
  monday: string,
) {
  const days = new Set(weekDates(addDays(monday, -7)))
  const other = addDays(monday, -7).slice(0, 7) === month ? null : addMonths(month, -1)
  const source = other ? db.plans[other]?.at(-1)?.assignments : own
  if (source) return source.filter((a) => days.has(a.date))
  return db.history.flatMap((w) => w.assignments).filter((a) => days.has(a.date))
}

/** What a generate or re-plan job stores: the month's next version (FR-16, FR-22). */
export function fakeSolve(db: MockDb, month: string, options: SolveOptions = {}): PlanVersion {
  const { base, fromDate, weeks, followLastWeek } = options
  const versions = db.plans[month] ?? []
  const published = new Set(
    db.publications.filter((p) => p.month === month).map((p) => p.weekStart),
  )
  const active = new Set(db.employees.filter((e) => e.active !== false).map((e) => e.id))
  const outside = (a: Assignment) => Boolean(weeks && !weeks.includes(mondayOf(a.date)))
  // a week asked for by name is re-planned even if it was published (FR-22b)
  const frozen = (a: Assignment) => published.has(mondayOf(a.date)) && !weeks
  const solving = (d: string) => (weeks ? weeks.includes(mondayOf(d)) : !fromDate || d >= fromDate)
  // "works a set shift" requests are pins
  const pins: Assignment[] = db.rules
    .filter(
      (r) =>
        r.type === 'PINNED_ASSIGNMENT' &&
        active.has(r.employeeId) &&
        planningDates(month).includes(String(r.params?.date)) &&
        solving(String(r.params?.date)),
    )
    .map((r) => ({
      employeeId: r.employeeId,
      date: String(r.params!.date),
      start: String(r.params!.start),
      end: String(r.params!.end),
    }))
  const pinned = (a: Assignment) =>
    pins.some((p) => p.employeeId === a.employeeId && p.date === a.date)
  const fixed = [
    ...(base?.assignments ?? []).filter(
      (a) =>
        outside(a) ||
        (active.has(a.employeeId) &&
          !pinned(a) &&
          (a.locked || frozen(a) || (fromDate && a.date < fromDate))),
    ),
    ...pins,
  ]
  // a re-plan prefers the previous plan: keep its shifts that still fit
  const kept =
    fromDate || weeks
      ? (base?.assignments ?? []).filter(
          (a) =>
            !fixed.includes(a) &&
            !pinned(a) &&
            active.has(a.employeeId) &&
            free(db, a.employeeId, a.date) &&
            allowed(db, a.employeeId, a.date, a),
        )
      : []
  const first = weeks?.[0] ?? mondaysOf(month)[0]
  const reference = followLastWeek ? weekBefore(db, month, base?.assignments, first) : []
  const template = new Map(reference.map((a) => [`${a.employeeId} ${weekdayOf(a.date)}`, a]))
  const assignments = fakeAssignments(db, month, [...fixed, ...kept], versions.length * 3, {
    weeks: weeks ?? undefined,
    template: followLastWeek ? template : undefined,
  })
  const plan = planVersion(db, month, assignments, fromDate ? 'replan' : 'generate', base?.version)
  if (!weeks) return { ...plan, followLastWeek: Boolean(followLastWeek) }
  const span = weeks.length === 1 ? `the week of ${shortDate(first)}` : `${weeks.length} weeks`
  const inWeeks = (list: Assignment[]) => list.filter((a) => weeks.includes(mondayOf(a.date)))
  const before = inWeeks(base?.assignments ?? [])
  const notes = before.length
    ? [
        `Re-planned ${span}: ${changes(before, inWeeks(assignments))}; the other weeks are as they were.`,
      ]
    : [`Planned ${span} only; the other weeks are as they were.`]
  notes.push(...requestNotes(db, weeks.flatMap(weekDates), assignments))
  if (followLastWeek) {
    const label = (a?: Assignment) => (a ? `${a.start}-${a.end}` : '')
    const at = new Map(assignments.map((a) => [`${a.employeeId} ${a.date}`, a]))
    let differ = 0
    for (const w of weeks)
      for (const d of weekDates(w))
        for (const id of active)
          if (label(at.get(`${id} ${d}`)) !== label(template.get(`${id} ${weekdayOf(d)}`))) differ++
    notes.push(
      `Started from the week of ${shortDate(addDays(first, -7))}: ` +
        (differ
          ? `${differ} ${differ === 1 ? 'day differs' : 'days differ'} from it.`
          : 'every shift repeats it.'),
    )
  }
  return {
    ...plan,
    weeks,
    followLastWeek: Boolean(followLastWeek),
    result: { ...plan.result, explanations: [...notes, ...(plan.result?.explanations ?? [])] },
  }
}

function changes(before: Assignment[], after: Assignment[]) {
  const label = (list: Assignment[]) =>
    new Map(list.map((a) => [`${a.employeeId} ${a.date}`, `${a.start}-${a.end}`]))
  const [old, now] = [label(before), label(after)]
  const n = [...new Set([...old.keys(), ...now.keys()])].filter(
    (k) => old.get(k) !== now.get(k),
  ).length
  return n === 1 ? '1 shift changed' : `${n} shifts changed`
}

/** Like the backend: which change requests for ``dates`` the plan meets. */
function requestNotes(db: MockDb, dates: string[], assignments: Assignment[]): string[] {
  const requests = db.rules.filter((r) => r.request && requestDays(r, dates).length)
  if (!requests.length) return []
  const missed = requests.filter((r) => unmetDays(r, assignments, dates).length)
  if (!missed.length)
    return [requests.length > 1 ? 'Every change request is met.' : 'The change request is met.']
  const name = (id: string) => db.employees.find((e) => e.id === id)?.name ?? id
  return [
    `${requests.length - missed.length} of ${requests.length} change requests are met. ` +
      'Not met, because meeting them would leave hours short or break a firmer rule: ' +
      missed
        .map((r) => `${name(r.employeeId)}: ${requestWhat(r).toLowerCase()} (${requestWhen(r)})`)
        .join('; ') +
      '.',
  ]
}

export function planVersion(
  db: MockDb,
  month: string,
  assignments: Assignment[],
  source: PlanVersion['source'],
  basedOn: number | null = null,
  createdAt = new Date().toISOString(),
): PlanVersion {
  const check = fakeCheck(db, month, assignments)
  const short = new Set(check.shortfalls.map((s) => s.date)).size
  const explanations =
    source === 'edit'
      ? []
      : [
          'Made by the mock API’s simple fill, not the real planner.',
          short
            ? `${short} ${short === 1 ? 'day is' : 'days are'} below the minimum for at least one hour.`
            : 'Every hour has its minimum.',
        ]
  return {
    month,
    version: (db.plans[month]?.at(-1)?.version ?? 0) + 1,
    basedOn,
    source,
    createdAt,
    dates: planningDates(month),
    assignments,
    result: {
      status: source === 'edit' ? null : 'feasible',
      solveSeconds: source === 'edit' ? null : 0,
      shortfalls: check.shortfalls,
      summary: check.summary,
      violations: [...check.hard, ...check.warnings],
      extraDays: [],
      explanations,
    },
  }
}

/** A first generated version, as the demo data and tests use it. */
export const fakePlan = (db: MockDb, month: string, createdAt?: string): PlanVersion =>
  planVersion(db, month, fakeAssignments(db, month), 'generate', null, createdAt)

/** Freeze one week of a version, like POST …/weeks/{monday}/publish (FR-27). */
export function fakePublication(
  db: MockDb,
  plan: PlanVersion,
  monday: string,
  version = (latestVersion(db, monday) ?? 0) + 1,
): Publication {
  const dates = weekDates(monday)
  const assignments = plan.assignments.filter((a) => dates.includes(a.date))
  const people = new Set([
    ...db.employees.filter((e) => e.active !== false).map((e) => e.id),
    ...assignments.map((a) => a.employeeId),
  ])
  const leave: Record<string, string[]> = {}
  for (const lv of db.leave) {
    const days = eachDay(lv.start, lv.end).filter((d) => dates.includes(d))
    if (days.length && db.employees.some((e) => e.id === lv.employeeId)) {
      leave[lv.employeeId] = [...(leave[lv.employeeId] ?? []), ...days]
      people.add(lv.employeeId)
    }
  }
  const away: Record<string, string[]> = {}
  for (const id of people) {
    const days = dates.filter((d) => isAway(db.rules, id, d))
    if (days.length) away[id] = days
  }
  // in the order of the team list, like the roster grid
  const names = Object.fromEntries(
    db.employees.filter((e) => people.has(e.id)).map((e) => [e.id, e.name]),
  )
  const previous = db.publications
    .filter((p) => p.weekStart === monday && p.version < version)
    .sort((a, b) => b.version - a.version)[0]
  return {
    weekStart: monday,
    version,
    month: plan.month,
    planVersion: plan.version,
    publishedAt: new Date().toISOString(),
    dates,
    assignments,
    names,
    leave,
    away,
    changesSincePrevious: previous ? changesBetween(previous.assignments, assignments, names) : [],
  }
}

const latestVersion = (db: MockDb, monday: string) =>
  db.publications.filter((p) => p.weekStart === monday).at(-1)?.version

/** Like the backend's ``changes_between``: who works differently, sorted by name. */
export function changesBetween(
  before: Assignment[],
  after: Assignment[],
  names: Record<string, string>,
): AssignmentChange[] {
  const label = (list: Assignment[]) =>
    new Map(list.map((a) => [`${a.employeeId} ${a.date}`, `${a.start}-${a.end}`]))
  const [old, now] = [label(before), label(after)]
  return [...new Set([...old.keys(), ...now.keys()])]
    .filter((k) => old.get(k) !== now.get(k))
    .map((k) => {
      const [employeeId, date] = k.split(' ')
      return {
        employeeId,
        date,
        name: names[employeeId] ?? 'Former trainer',
        before: old.get(k) ?? null,
        after: now.get(k) ?? null,
      }
    })
    .sort((a, b) => a.name.localeCompare(b.name) || a.date.localeCompare(b.date))
}

/** Like the backend's CSV export: one row per person per day (FR-28). */
export function publicationCsv(pub: Publication): string {
  const rows = ['date,weekday,employee,shift,start,end']
  for (const [id, name] of Object.entries(pub.names)) {
    for (const d of pub.dates) {
      const a = pub.assignments.find((x) => x.employeeId === id && x.date === d)
      const status = a
        ? `${a.start}-${a.end}`
        : pub.leave?.[id]?.includes(d)
          ? 'leave'
          : pub.away?.[id]?.includes(d)
            ? 'away'
            : 'off'
      const cells = [d, WEEKDAYS[weekdayOf(d)], name, status, a?.start ?? '', a?.end ?? '']
      rows.push(cells.map((c) => (/[",]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(','))
    }
  }
  return rows.join('\n') + '\n'
}
