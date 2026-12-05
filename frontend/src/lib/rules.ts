/**
 * Per-trainer limitations (PRD §6.3) in plain words: the catalogue the "Add limitation"
 * form offers, default parameters, and a one-line description of a stored rule.
 */
import hardByDefault from '../api/rule-defaults.json'
import type { Rule, RuleType } from '../api/types.gen'
import { shortDate, WEEKDAYS, WEEKDAYS_LONG } from './format'

export interface RuleKind {
  type: RuleType
  label: string
  hint: string
  group: 'Shifts' | 'Days' | 'Limits' | 'Preferences' | 'People'
}

/** What the form offers. Pinned shifts are made from the planner (3g), not here. */
export const RULE_KINDS: RuleKind[] = [
  { type: 'FAMILY_ONLY', group: 'Shifts', label: 'Mornings only / nights only', hint: 'Mornings start before 12:00, nights at 12:00 or later.' },
  { type: 'ALLOWED_SHIFTS', group: 'Shifts', label: 'Only some shifts', hint: 'For example only 16–22 or 17–23.' },
  { type: 'EARLIEST_START', group: 'Shifts', label: 'Not before a time', hint: 'Shifts may not start earlier.' },
  { type: 'LATEST_END', group: 'Shifts', label: 'Not after a time', hint: 'Shifts may not end later.' },
  { type: 'NEVER_WEEKDAY', group: 'Days', label: 'Never on some weekdays', hint: 'For example never on Saturday.' },
  { type: 'FIXED_DAY_OFF', group: 'Days', label: 'Same day off (ΡΕΠΟ) every week', hint: 'A wish by default: the planner tries to give this day off.' },
  { type: 'UNAVAILABLE_DATE', group: 'Days', label: 'Can’t work on some dates', hint: 'One-off days. Use Leave for ΑΔΕΙΑ.' },
  { type: 'MAX_SATURDAYS_MONTH', group: 'Limits', label: 'At most N Saturdays a month', hint: '' },
  { type: 'MAX_NIGHTS_WEEK', group: 'Limits', label: 'At most N nights a week', hint: '' },
  { type: 'PREFER_FAMILY', group: 'Preferences', label: 'Prefers mornings / nights', hint: 'A wish: the planner leans that way when it can.' },
  { type: 'AVOID_FAMILY', group: 'Preferences', label: 'Would rather avoid mornings / nights', hint: 'A wish: the planner avoids it when it can.' },
  { type: 'NOT_WITH', group: 'People', label: 'Not together with someone', hint: 'Not in the same part of the day (morning or night) on the same day.' },
  { type: 'ALWAYS_WITH', group: 'People', label: 'Together with someone', hint: 'In the same part of the day on the same days.' },
]

export const RULE_GROUPS = ['Shifts', 'Days', 'Limits', 'Preferences', 'People'] as const

export const kindOf = (type: RuleType) => RULE_KINDS.find((k) => k.type === type)

export const hardByDefaultFor = (type: RuleType): boolean =>
  (hardByDefault as Record<string, boolean>)[type] ?? true

export const isHard = (rule: Pick<Rule, 'type' | 'hard'>): boolean =>
  rule.hard ?? hardByDefaultFor(rule.type)

/** How much a wish matters: the solver's per-rule weight (PRD §8.5). */
export const WEIGHTS = [
  { value: 5, label: 'A little' },
  { value: 10, label: 'Normal' },
  { value: 30, label: 'A lot' },
] as const

export function defaultParams(type: RuleType): Record<string, unknown> {
  switch (type) {
    case 'FAMILY_ONLY':
    case 'PREFER_FAMILY':
      return { family: 'morning' }
    case 'AVOID_FAMILY':
      return { family: 'night' }
    case 'ALLOWED_SHIFTS':
      return { shifts: [] }
    case 'EARLIEST_START':
      return { time: '08:00' }
    case 'LATEST_END':
      return { time: '21:00' }
    case 'NEVER_WEEKDAY':
      return { weekdays: [5] }
    case 'FIXED_DAY_OFF':
      return { weekday: 2 }
    case 'UNAVAILABLE_DATE':
      return { away: false }
    case 'MAX_SATURDAYS_MONTH':
      return { max: 2 }
    case 'MAX_NIGHTS_WEEK':
      return { max: 3 }
    case 'NOT_WITH':
    case 'ALWAYS_WITH':
      return { otherEmployeeId: '' }
    case 'PINNED_ASSIGNMENT':
      return {}
  }
}

const family = (value: unknown) => (value === 'night' ? 'nights' : 'mornings')
const dash = (shift: string) => shift.replace('-', '–')

function days(list: number[]): string {
  if (list.length === 1) return WEEKDAYS_LONG[list[0]]
  return list.map((d) => WEEKDAYS[d]).join(', ')
}

/** "Mornings only", "Never on Saturday", "Not with Beta", "Mornings only on Tue"… */
export function describeRule(rule: Rule, nameOf: (id: string) => string = (id) => id): string {
  const on = rule.params?.onWeekdays as number[] | undefined
  const text = describeType(rule, nameOf)
  if (!on?.length) return text
  return `${text} on ${on.length === 1 ? `${WEEKDAYS_LONG[on[0]]}s` : days(on)}`
}

function describeType(rule: Rule, nameOf: (id: string) => string): string {
  const p = rule.params ?? {}
  switch (rule.type) {
    case 'FAMILY_ONLY':
      return `${family(p.family) === 'nights' ? 'Nights' : 'Mornings'} only`
    case 'ALLOWED_SHIFTS':
      return `Only ${((p.shifts as string[]) ?? []).map(dash).join(' or ')}`
    case 'EARLIEST_START':
      return `Not before ${String(p.time)}`
    case 'LATEST_END':
      return `Not after ${String(p.time)}`
    case 'NEVER_WEEKDAY':
      return `Never on ${days((p.weekdays as number[]) ?? [])}`
    case 'FIXED_DAY_OFF':
      return `Day off every ${WEEKDAYS_LONG[Number(p.weekday)]}`
    case 'UNAVAILABLE_DATE': {
      const range =
        rule.to && rule.to !== rule.from
          ? `${shortDate(rule.from!)}–${shortDate(rule.to)}`
          : shortDate(rule.from!)
      return p.away ? `Away ${range} (counts as worked)` : `Can’t work ${range}`
    }
    case 'MAX_SATURDAYS_MONTH':
      return `At most ${String(p.max)} Saturdays a month`
    case 'MAX_NIGHTS_WEEK':
      return `At most ${String(p.max)} nights a week`
    case 'PREFER_FAMILY':
      return `Prefers ${family(p.family)}`
    case 'AVOID_FAMILY':
      return `Would rather avoid ${family(p.family)}`
    case 'NOT_WITH':
      return `Not with ${nameOf(String(p.otherEmployeeId))}`
    case 'ALWAYS_WITH':
      return `Together with ${nameOf(String(p.otherEmployeeId))}`
    case 'PINNED_ASSIGNMENT':
      return `Locked: ${shortDate(String(p.date))}, ${String(p.start)}–${String(p.end)}`
  }
}

/** "from 01/02", "until 28/02", "01/02–28/02", or '' (the dates of a non-date rule). */
export function ruleDates(rule: Rule): string {
  if (rule.type === 'UNAVAILABLE_DATE') return ''
  if (rule.from && rule.to && rule.from === rule.to) return shortDate(rule.from)
  if (rule.from && rule.to) return `${shortDate(rule.from)}–${shortDate(rule.to)}`
  if (rule.from) return `from ${shortDate(rule.from)}`
  if (rule.to) return `until ${shortDate(rule.to)}`
  return ''
}
