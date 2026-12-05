import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { api } from '../../api/endpoints'
import { errorMessage, keys } from '../../api/queries'
import type { Candidate } from '../../api/types.gen'
import { dayName } from '../../lib/lastWeek'
import { shiftsOn } from '../../lib/cover'
import { shiftLabel } from '../../lib/roster'
import { Button, QueryState } from '../../ui'
import type { RosterData } from './plan'
import type { PlanEditor } from './usePlanEditor'
import s from './roster.module.css'

/** What to find cover for: someone's shift, or an empty slot on a short day. */
export interface CoverQuestion {
  date: string
  employeeId?: string
  /** "HH:MM-HH:MM" for an empty slot. */
  shift?: string
}

type Mode = 'replace' | 'swap'

const short = (label: string) => {
  const [start, end] = label.split('-')
  return shiftLabel(start, end)
}

/**
 * FR-21 "Who can cover?": everyone who could take the shift, checked against the rules
 * without running the planner, best first. "Use" puts the change in the plan as an
 * unsaved edit, so the manager still sees the warnings and saves it.
 */
export function CoverPanel({
  month,
  question,
  data,
  editor,
  onClose,
  onUsed,
}: {
  month: string
  question: CoverQuestion
  data: RosterData
  editor: PlanEditor
  onClose: () => void
  onUsed: (message: string) => void
}) {
  const { date, employeeId } = question
  const names = new Map(data.employees.map((e) => [e.id, e.name]))
  const person = employeeId ? names.get(employeeId) : undefined
  const own = editor.assignments.find((a) => a.employeeId === employeeId && a.date === date)
  // most cover is a swap: start there, "can't come" is one tap away
  const [mode, setMode] = useState<Mode>('swap')
  const [slot, setSlot] = useState(question.shift ?? '')
  const [showAll, setShowAll] = useState(false)
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    ref.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' })
  }, [])

  const body = {
    date,
    assignments: editor.assignments,
    showAll,
    ...(employeeId ? { employeeId, markUnavailable: mode === 'replace' } : { shift: slot }),
  }
  const query = useQuery({
    queryKey: [...keys.plans, month, 'cover', body],
    queryFn: () => api.plans.coverUnsaved(month, body),
    enabled: Boolean(employeeId ? own : slot),
    staleTime: Infinity,
  })
  const wanted = (c: Candidate) =>
    !employeeId ? c.kind !== 'swap' : mode === 'swap' ? c.kind === 'swap' : c.kind !== 'swap'
  const candidates = (query.data?.candidates ?? []).filter(wanted)
  const mark = {
    ok: { icon: '✓', text: 'No rule broken', className: s.coverFull },
    cost: { icon: '⚠', text: 'With a catch', className: s.catch },
    invalid: { icon: '✕', text: 'Breaks a rule', className: s.problems },
  } as const
  const shiftText = own ? shiftLabel(own.start, own.end) : slot ? short(slot) : ''
  const title = person
    ? `Who can cover ${person}, ${dayName(date)} ${shiftText}?`
    : `Who can work ${dayName(date)}${slot ? ` ${short(slot)}` : ''}?`

  const describe = (c: Candidate) => {
    const theirs = editor.assignments.find((a) => a.employeeId === c.employeeId && a.date === date)
    if (c.kind === 'fill') return `Off that day · would work ${short(c.shift)}`
    if (c.kind === 'move')
      return `Moves from ${theirs ? shiftLabel(theirs.start, theirs.end) : 'their shift'} to ${short(c.shift)}`
    return `Takes ${short(c.shift)} · ${person} takes their ${theirs ? shiftLabel(theirs.start, theirs.end) : 'shift'}`
  }
  const use = (c: Candidate) => {
    editor.applyCover(date, c.changes ?? [], {
      remove: employeeId && mode === 'replace' ? [employeeId] : [],
    })
    onUsed(
      c.kind === 'swap'
        ? `${c.name} and ${person} swap shifts on ${dayName(date)}.`
        : person
          ? `${c.name} covers ${person} on ${dayName(date)} (${short(c.shift)}).`
          : `${c.name} works ${dayName(date)} ${short(c.shift)}.`,
    )
  }

  return (
    <section ref={ref} className={s.cover} aria-label={title}>
      <div className={s.dayBar}>
        <div>
          <h2>{title}</h2>
          <p>Checked against the rules and leave. Nothing changes until you pick someone.</p>
        </div>
        <Button variant="ghost" onClick={onClose}>
          Close
        </Button>
      </div>

      {person && (
        <div className={s.segmented} role="radiogroup" aria-label="What happened">
          {(
            [
              ['replace', `${person} can’t come`],
              ['swap', `${person} wants to swap`],
            ] as const
          ).map(([id, text]) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={mode === id}
              className={mode === id ? s.segOn : undefined}
              onClick={() => setMode(id)}
            >
              {text}
            </button>
          ))}
        </div>
      )}
      {!person && (
        <label className={s.slotPick}>
          Shift{' '}
          <select className={s.inlineSelect} value={slot} onChange={(e) => setSlot(e.target.value)}>
            {shiftsOn(date, data.shiftTypes).map((o) => (
              <option key={`${o.start}-${o.end}`} value={`${o.start}-${o.end}`}>
                {shiftLabel(o.start, o.end)}
              </option>
            ))}
          </select>
        </label>
      )}

      <QueryState isPending={query.isPending && query.fetchStatus !== 'idle'} error={null} />
      {query.error && <p className={s.problems}>{errorMessage(query.error)}</p>}
      {query.data && candidates.length === 0 && (
        <p className={s.dim}>
          {mode === 'swap'
            ? `Nobody can swap with ${person} without breaking a rule.`
            : 'Nobody can take it without breaking a rule.'}
        </p>
      )}
      {candidates.length > 0 && (
        <>
          <h3 className={s.coverGroup}>Best first</h3>
          <ul className={s.coverList}>
            {candidates.map((c, i) => (
              <li key={`${c.employeeId}-${c.kind}`}>
                <div>
                  <strong>{c.name}</strong>
                  <span className={s.coverWhat}>{describe(c)}</span>
                  <span className={mark[c.status].className}>
                    <span aria-hidden="true">{mark[c.status].icon}</span> {mark[c.status].text}
                    {' · '}
                    <span className={c.missingHoursAfter ? s.coverShort : s.coverFull}>
                      {c.missingHoursAfter
                        ? `day still ${c.missingHoursAfter} trainer-${c.missingHoursAfter === 1 ? 'hour' : 'hours'} short`
                        : 'every hour of the day covered'}
                    </span>
                  </span>
                  {(c.newViolations ?? [])
                    .filter((v) => v.code !== 'UNDERSTAFFED')
                    .map((v, k) => (
                      <span key={k} className={v.severity === 'hard' ? s.problems : s.catch}>
                        {v.message}
                      </span>
                    ))}
                </div>
                <Button
                  variant={i === 0 && c.status !== 'invalid' ? 'primary' : 'secondary'}
                  aria-label={`Use ${c.name}`}
                  onClick={() => use(c)}
                >
                  Use
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}
      {query.data && (
        <label className={s.showAll}>
          <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />{' '}
          Also show people who would break a rule
        </label>
      )}
    </section>
  )
}
