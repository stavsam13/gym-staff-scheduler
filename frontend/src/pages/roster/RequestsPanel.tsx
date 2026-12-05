import { useEffect, useRef, useState } from 'react'
import { api } from '../../api/endpoints'
import { errorMessage, keys, useSave } from '../../api/queries'
import type { Rule } from '../../api/types.gen'
import { WEEKDAYS_LONG } from '../../lib/format'
import { dayName } from '../../lib/lastWeek'
import { weekdayOf } from '../../lib/leave'
import { shiftsOn } from '../../lib/cover'
import {
  REQUEST_KINDS,
  requestRule,
  requestsForWeek,
  requestWhat,
  requestWhen,
  unmetDays,
  type RequestForm,
  type RequestKind,
} from '../../lib/requests'
import { isHard } from '../../lib/rules'
import { shiftLabel } from '../../lib/roster'
import { Badge, Button } from '../../ui'
import { SelectField } from '../../ui/forms'
import { Choices } from './Choices'
import type { RosterData } from './plan'
import s from './roster.module.css'

export interface RequestStart {
  employeeId: string
  date: string
}

/**
 * FR-22b: what the trainers asked for this week ("Kostas can't do Tuesday morning"),
 * whether the plan meets it, and a button to re-plan the week around the requests while
 * changing as few shifts as possible.
 */
export function RequestsPanel({
  week,
  dates,
  data,
  assignments,
  planned,
  canReplan,
  replanHint,
  busy,
  start,
  onDone,
  onReplan,
}: {
  week: string
  dates: string[]
  data: RosterData
  /** The plan on screen, unsaved edits included. */
  assignments: RosterData['plan']['assignments']
  planned: boolean
  canReplan: boolean
  /** Why re-planning is not possible right now. */
  replanHint?: string
  busy: boolean
  /** Open with the form for this person and day (from a cell of the grid). */
  start: RequestStart | null
  /** A request was added (or the form closed). */
  onDone: () => void
  onReplan: () => void
}) {
  const [form, setForm] = useState<RequestForm | null>(() =>
    start
      ? {
          employeeId: start.employeeId,
          date: start.date,
          kind: 'dayOff',
          must: true,
          everyWeek: false,
        }
      : null,
  )
  const [added, setAdded] = useState<string | null>(null)
  const ref = useRef<HTMLElement>(null)
  const create = useSave(api.rules.create, [keys.rules])
  const remove = useSave(api.rules.remove, [keys.rules])
  const staff = data.employees.filter((e) => e.active !== false)
  const name = (id: string) => data.employees.find((e) => e.id === id)?.name ?? id

  useEffect(() => {
    if (start) ref.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' })
  }, [start])

  const requests = requestsForWeek(data.rules, week)
  const unmet = (r: Rule) => planned && unmetDays(r, assignments, dates).length > 0
  const open = requests.filter(unmet).length
  const label = (r: Rule) =>
    `${name(r.employeeId)}, ${requestWhat(r).toLowerCase()}, ${requestWhen(r)}`

  const newForm = (): RequestForm => ({
    employeeId: staff[0]?.id ?? '',
    date: dates[0],
    kind: 'dayOff',
    must: true,
    everyWeek: false,
  })
  const set = (patch: Partial<RequestForm>) => setForm((f) => f && { ...f, ...patch })
  const shifts = form ? shiftsOn(form.date, data.shiftTypes) : []
  const submit = async () => {
    if (!form) return
    const shift =
      form.kind === 'shift' ? (form.shift ?? `${shifts[0]?.start}-${shifts[0]?.end}`) : undefined
    const rule = await create.mutateAsync(requestRule({ ...form, shift }))
    setForm(null)
    setAdded(`${label(rule as Rule)}: added.`)
    onDone()
  }

  // nothing asked this week: one quiet line instead of a box above the grid
  if (requests.length === 0 && !form && !added)
    return (
      <section ref={ref} className={s.requestsQuiet} aria-label="Change requests">
        <span>Did a trainer ask for a change this week?</span>
        <Button variant="ghost" onClick={() => setForm(newForm())}>
          Add a request
        </Button>
      </section>
    )

  return (
    <section ref={ref} className={s.requests} aria-label="Change requests">
      <div className={s.requestsHead}>
        <div>
          <h2>Change requests</h2>
          <p className={s.sub}>
            {requests.length === 0
              ? 'Did a trainer ask for a change this week? Add it here, then re-plan the week.'
              : !planned
                ? 'The planner takes them into account when it plans this week.'
                : open
                  ? `${open} of ${requests.length} not met in the plan yet. Re-plan the week: the planner changes as few shifts as possible.`
                  : 'The plan meets every request.'}
          </p>
        </div>
        <div className={s.planActions}>
          {!form && (
            <Button variant="secondary" onClick={() => (setAdded(null), setForm(newForm()))}>
              Add a request
            </Button>
          )}
          {planned && requests.length > 0 && (
            <Button
              variant={open ? 'primary' : 'secondary'}
              disabled={!canReplan || busy}
              onClick={onReplan}
            >
              Re-plan this week
            </Button>
          )}
        </div>
      </div>
      {planned && requests.length > 0 && replanHint && <p className={s.hintLine}>{replanHint}</p>}
      {added && <p className={s.coverFull}>✓ {added}</p>}

      {requests.length > 0 && (
        <ul className={s.requestList}>
          {requests.map((r) => (
            <li key={r.id}>
              <span>
                <strong>{name(r.employeeId)}</strong> · {requestWhat(r)} · {requestWhen(r)}
              </span>
              <span className={s.requestMeta}>
                {isHard(r) ? <Badge tone="accent">Must</Badge> : <Badge>If possible</Badge>}
                {planned &&
                  (unmet(r) ? (
                    <span className={s.problems}>✕ Not met yet</span>
                  ) : (
                    <span className={s.coverFull}>✓ Met</span>
                  ))}
                <Button
                  variant="ghost"
                  aria-label={`Remove request: ${label(r)}`}
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(r.id)}
                >
                  Remove
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}

      {form && (
        <form
          className={s.requestForm}
          aria-label="New change request"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <div className={s.requestPick}>
            <SelectField
              label="Who"
              value={form.employeeId}
              onChange={(e) => set({ employeeId: e.target.value })}
            >
              {staff.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </SelectField>
            <SelectField
              label="Day"
              value={form.date}
              onChange={(e) => set({ date: e.target.value, shift: undefined })}
            >
              {dates.map((d) => (
                <option key={d} value={d}>
                  {dayName(d)}
                </option>
              ))}
            </SelectField>
          </div>
          <Choices<RequestKind>
            legend="What they asked for"
            name="kind"
            value={form.kind}
            onChange={(kind) => set({ kind, ...(kind === 'shift' ? { everyWeek: false } : {}) })}
            options={REQUEST_KINDS.map((k) => ({
              id: k.kind,
              title:
                k.kind === 'shift' ? (
                  <>
                    Works a set shift:{' '}
                    <select
                      aria-label="Set shift"
                      className={s.inlineSelect}
                      value={form.shift ?? `${shifts[0]?.start}-${shifts[0]?.end}`}
                      onChange={(e) =>
                        set({ kind: 'shift', everyWeek: false, shift: e.target.value })
                      }
                      onClick={(e) => e.stopPropagation()}
                    >
                      {shifts.map((o) => (
                        <option key={`${o.start}-${o.end}`} value={`${o.start}-${o.end}`}>
                          {shiftLabel(o.start, o.end)}
                        </option>
                      ))}
                    </select>
                  </>
                ) : (
                  k.label
                ),
              hint: HINTS[k.kind],
            }))}
          />
          {form.kind !== 'shift' && (
            <div className={s.requestPick}>
              <div className={s.segmented} role="radiogroup" aria-label="How firm">
                {(
                  [
                    [true, 'Must'],
                    [false, 'If possible'],
                  ] as const
                ).map(([must, text]) => (
                  <button
                    key={text}
                    type="button"
                    role="radio"
                    aria-checked={form.must === must}
                    className={form.must === must ? s.segOn : undefined}
                    onClick={() => set({ must })}
                  >
                    {text}
                  </button>
                ))}
              </div>
              <label className={s.showAll}>
                <input
                  type="checkbox"
                  checked={form.everyWeek}
                  onChange={(e) => set({ everyWeek: e.target.checked })}
                />{' '}
                Every week (every {WEEKDAYS_LONG[weekdayOf(form.date)]})
              </label>
            </div>
          )}
          <p className={s.hintLine}>
            {form.kind === 'shift'
              ? 'A set shift is always a must, for this day only.'
              : form.must
                ? 'Must: the planner never breaks it, even if an hour ends up short.'
                : 'If possible: the planner meets it unless that leaves an hour short or breaks a firmer rule.'}
            {form.everyWeek &&
              form.kind !== 'shift' &&
              ' It is also saved on the trainer’s limitations.'}
          </p>
          {create.error && <p className={s.problems}>{errorMessage(create.error)}</p>}
          <div className={s.planActions}>
            <Button type="submit" disabled={create.isPending || !form.employeeId}>
              {create.isPending ? 'Adding…' : 'Add request'}
            </Button>
            <Button variant="ghost" onClick={() => (setForm(null), onDone())}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </section>
  )
}

const HINTS: Record<RequestKind, string> = {
  dayOff: 'ΡΕΠΟ that day.',
  noMornings: 'Can work, but not a shift that starts before 12:00.',
  noNights: 'Can work, but not a shift that starts at 12:00 or later.',
  shift: 'Works exactly this shift that day.',
}
