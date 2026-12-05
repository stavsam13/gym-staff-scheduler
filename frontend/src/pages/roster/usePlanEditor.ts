import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { useBlocker } from 'react-router'
import { api } from '../../api/endpoints'
import { keys } from '../../api/queries'
import type { Assignment, PlanVersion, Violation } from '../../api/types.gen'
import { mondayOf } from '../../lib/roster'

const key = (a: { employeeId: string; date: string }) => `${a.employeeId} ${a.date}`
const same = (a?: Assignment, b?: Assignment) =>
  a?.start === b?.start && a?.end === b?.end && Boolean(a?.locked) === Boolean(b?.locked)

function useDebounced<T>(value: T, ms: number): T {
  const [out, setOut] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setOut(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return out
}

/**
 * Manual edits to the newest version (FR-23, FR-24): kept in the page until saved as
 * version n+1, checked by the backend as they happen. Warnings never block saving.
 */
export function usePlanEditor(month: string, plan: PlanVersion | null | undefined) {
  const client = useQueryClient()
  // ``past``: the lists before each edit, newest last, for "Undo"
  const [draft, setDraft] = useState<{
    version: number
    assignments: Assignment[]
    past: Assignment[][]
  } | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const edits = plan && draft?.version === plan.version ? draft.assignments : null
  const assignments = edits ?? plan?.assignments ?? []

  const changed = useMemo(() => {
    if (!plan || !edits) return new Set<string>()
    const before = new Map(plan.assignments.map((a) => [key(a), a]))
    const after = new Map(edits.map((a) => [key(a), a]))
    return new Set(
      [...before.keys(), ...after.keys()].filter((k) => !same(before.get(k), after.get(k))),
    )
  }, [plan, edits])
  const dirty = changed.size > 0

  const checked = useDebounced(dirty ? edits : null, 300)
  const check = useQuery({
    queryKey: [...keys.plans, month, 'check', plan?.version, checked],
    queryFn: () => api.plans.check(month, { assignments: checked! }),
    enabled: checked !== null,
    placeholderData: (previous) => previous,
    staleTime: Infinity,
  })
  const violations: Violation[] | undefined = !dirty
    ? (plan?.result?.violations ?? [])
    : check.data && checked === edits
      ? [...check.data.hard, ...check.data.warnings]
      : undefined

  const update = (fn: (list: Assignment[]) => Assignment[]) => {
    if (!plan) return
    setError(null)
    const past = edits && draft ? draft.past : []
    setDraft({ version: plan.version, assignments: fn(assignments), past: [...past, assignments] })
  }

  /** Take back the last edit. */
  const undo = () => {
    if (!plan || !edits || !draft?.past.length) return
    setError(null)
    setDraft({
      version: plan.version,
      assignments: draft.past[draft.past.length - 1],
      past: draft.past.slice(0, -1),
    })
  }

  /** Give a person a shift that day, or ``null`` for a day off. */
  const setShift = (
    employeeId: string,
    date: string,
    shift: { start: string; end: string } | null,
  ) =>
    update((list) => {
      const rest = list.filter((a) => !(a.employeeId === employeeId && a.date === date))
      const old = list.find((a) => a.employeeId === employeeId && a.date === date)
      return shift ? [...rest, { employeeId, date, ...shift, locked: old?.locked ?? false }] : rest
    })

  /** Replace one week's shifts, e.g. with last week's (FR-22a "Copy last week"). */
  const replaceWeek = (monday: string, shifts: Assignment[]) =>
    update((list) => [...list.filter((a) => mondayOf(a.date) !== monday), ...shifts])

  /** Put a "who can cover?" pick in the plan (FR-21): ``changes`` are that day's new
   * shifts of the people involved; ``remove`` takes others off that day (a sick call). */
  const applyCover = (date: string, changes: Assignment[], { remove = [] as string[] } = {}) =>
    update((list) => {
      const involved = new Set([...remove, ...changes.map((c) => c.employeeId)])
      return [
        ...list.filter((a) => !(a.date === date && involved.has(a.employeeId))),
        ...changes.map((c) => ({ ...c, locked: false })),
      ]
    })

  /** Drop ``employeeId``'s shift on ``date`` on another cell: ``changes`` are both people's
   * new shifts on the days involved, and replace whatever they had those days. */
  const applyDrop = (
    employeeId: string,
    date: string,
    target: { employeeId: string; date: string },
    changes: Assignment[],
  ) =>
    update((list) => {
      const people = [employeeId, target.employeeId]
      const days = [date, target.date]
      return [
        ...list.filter((a) => !(people.includes(a.employeeId) && days.includes(a.date))),
        ...changes.map((c) => ({ ...c, locked: false })),
      ]
    })

  const setLocked = (employeeId: string, date: string, locked: boolean) =>
    update((list) =>
      list.map((a) => (a.employeeId === employeeId && a.date === date ? { ...a, locked } : a)),
    )

  const discard = () => {
    setDraft(null)
    setError(null)
  }

  /** Save as the next version; resolves to it, or null when it failed. */
  const save = async (): Promise<PlanVersion | null> => {
    if (!plan || !edits) return null
    setSaving(true)
    setError(null)
    try {
      const saved = await api.plans.save(month, plan.version, { assignments: edits })
      client.setQueryData([...keys.plans, month, 'v', saved.version], saved)
      await client.invalidateQueries({ queryKey: [...keys.plans, month], exact: true })
      setDraft(null)
      return saved
    } catch (e) {
      setError(e)
      return null
    } finally {
      setSaving(false)
    }
  }

  // unsaved edits are not lost by accident: leaving the page or the month asks first
  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    const rest = (search: string) => {
      const params = new URLSearchParams(search)
      params.delete('day')
      return params.toString()
    }
    return (
      dirty &&
      (currentLocation.pathname !== nextLocation.pathname ||
        rest(currentLocation.search) !== rest(nextLocation.search))
    )
  })
  useEffect(() => {
    if (blocker.state !== 'blocked') return
    if (window.confirm('You have unsaved changes to the plan. Leave without saving them?'))
      blocker.proceed()
    else blocker.reset()
  }, [blocker])
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  return {
    assignments,
    changed,
    dirty,
    violations,
    checking: dirty && violations === undefined,
    checkError: check.error,
    setShift,
    replaceWeek,
    applyCover,
    applyDrop,
    canUndo: Boolean(edits && draft?.past.length),
    undo,
    setLocked,
    discard,
    save,
    saving,
    error,
  }
}

export type PlanEditor = ReturnType<typeof usePlanEditor>
