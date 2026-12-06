import { useSyncExternalStore } from 'react'
import { useEmployees, useLeave, usePlan, useRules } from '../../api/queries'
import { addDays, currentWeek } from '../../lib/roster'

const previousMonth = (month: string) => {
  const [y, m] = month.split('-').map(Number)
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
}

export const STEPS = ['Your gym', 'Trainers', 'Limitations', 'Leave', 'First plan'] as const

/*
 * The steps with nothing to count (checking the gym, saying nobody has limitations or
 * leave) are remembered on this device once the manager moves past them. "opened" says
 * the setup was shown once, so a new manager is taken there only the first time.
 */
const KEY = 'setup.seen'
type Mark = number | 'opened'
const listeners = new Set<() => void>()

const read = (): string => {
  try {
    return window.localStorage.getItem(KEY) ?? '[]'
  } catch {
    return '[]'
  }
}

export function markSetup(mark: Mark) {
  const seen: Mark[] = JSON.parse(read())
  if (seen.includes(mark)) return
  try {
    window.localStorage.setItem(KEY, JSON.stringify([...seen, mark]))
  } catch {
    // private mode: the step just isn't remembered
  }
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export interface SetupProgress {
  /** False while the data is loading. */
  ready: boolean
  /** One entry per step of ``STEPS``. */
  done: boolean[]
  count: number
  /** The first step not done yet (1-based), or null when all are. */
  next: number | null
  /** Setup is over once there is a first plan: the optional steps no longer nag. */
  finished: boolean
  /** The setup was never shown on this device. */
  neverOpened: boolean
}

/** Where the manager is in the one-time setup (§6.9). */
export function useSetupProgress(today: string): SetupProgress {
  const seen: Mark[] = JSON.parse(useSyncExternalStore(subscribe, read))
  const employees = useEmployees()
  const rules = useRules()
  const leave = useLeave()
  // last month, this month and next week's month: the setup plans the last of these, and a
  // gym already running has at least last month
  const month = currentWeek(today).slice(0, 7)
  const plans = [
    usePlan(previousMonth(month)),
    usePlan(month),
    usePlan(currentWeek(addDays(today, 7)).slice(0, 7)),
  ]
  const ready = Boolean(
    employees.data && rules.data && leave.data && plans.every((p) => p.data !== undefined),
  )
  const staffed = (employees.data ?? []).some((e) => e.active !== false)
  const planned = plans.some((p) => Boolean(p.data))
  const done = [
    seen.includes(0),
    staffed,
    seen.includes(2) || Boolean(rules.data?.some((r) => !r.request)),
    seen.includes(3) || Boolean(leave.data?.length),
    planned,
  ]
  const next = done.indexOf(false)
  return {
    ready,
    done,
    count: done.filter(Boolean).length,
    next: next === -1 ? null : next + 1,
    finished: planned,
    neverOpened: !seen.includes('opened'),
  }
}
