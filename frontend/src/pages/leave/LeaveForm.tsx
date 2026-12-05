import { useEffect, useRef, useState } from 'react'
import { api, type LeaveSaved } from '../../api/endpoints'
import { errorMessage, fieldErrors, keys, useHolidays, useSave } from '../../api/queries'
import type { Employee, LeaveRecord, LeaveType } from '../../api/types.gen'
import {
  clampToYear,
  countLeaveDays,
  LEAVE_TYPES,
  leaveNoun,
  overlapping,
  range,
} from '../../lib/leave'
import { Button, Notice } from '../../ui'
import { FormActions, FormRow, SelectField, TextAreaField, TextField } from '../../ui/forms'
import s from './leave.module.css'

export type LeaveDraft = Omit<LeaveRecord, 'id'> & { id?: string }

const invalidations = [keys.leave, keys.leaveBalance]
const DATE = /^\d{4}-\d{2}-\d{2}$/
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** Add or edit one leave period (FR-11), with the days it costs before saving (FR-13/14). */
export function LeaveForm({
  initial,
  employees,
  allLeave,
  basis,
  onDone,
  onCancel,
}: {
  initial: LeaveDraft
  employees: Employee[]
  allLeave: LeaveRecord[]
  basis: number
  onDone: (message: string, warnings: string[]) => void
  onCancel: () => void
}) {
  const editing = initial.id !== undefined
  const [draft, setDraft] = useState<LeaveDraft>(initial)
  const [problems, setProblems] = useState<Record<string, string>>({})
  const [confirming, setConfirming] = useState(false)
  const formRef = useRef<HTMLFormElement>(null)
  useEffect(() => {
    formRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
  }, [])

  const create = useSave(api.leave.create, invalidations)
  const put = useSave(api.leave.put, invalidations)
  const remove = useSave(api.leave.remove, invalidations)
  const save = editing ? put : create
  const errors = { ...fieldErrors(save.error), ...problems }

  const set = (patch: Partial<LeaveDraft>) => {
    setDraft((d) => {
      const next = { ...d, ...patch }
      // moving the first day past the last one moves the last day too
      if (patch.start && DATE.test(patch.start) && next.end < patch.start) next.end = patch.start
      return next
    })
    setProblems({})
  }

  const valid = DATE.test(draft.start) && DATE.test(draft.end) && draft.end >= draft.start
  const startYear = Number((valid ? draft.start : initial.start).slice(0, 4))
  const endYear = valid ? Number(draft.end.slice(0, 4)) : startYear
  const h1 = useHolidays(startYear).data
  const h2 = useHolidays(endYear).data
  const employee = employees.find((e) => e.id === draft.employeeId)
  const name = employee?.name ?? 'This trainer'
  const choices = employees.filter((e) => e.active !== false || e.id === draft.employeeId)

  let preview: string[] = []
  if (valid && h1 && h2) {
    const holidays = new Set([...h1, ...h2].map((h) => h.date))
    const count = countLeaveDays(draft.start, draft.end, basis, holidays)
    const type = draft.type ?? 'annual'
    const days = basis === 5 ? 'Mon–Fri' : 'Mon–Sat'
    const skipped = count.holidays
      ? `; ${plural(count.holidays, 'public holiday')} not counted`
      : ''
    preview = [`${plural(count.days, 'working day')} of ${leaveNoun(type)} (${days}${skipped}).`]
    if (type === 'annual') {
      for (let year = startYear; year <= endYear; year++) {
        const allowance = employee?.leaveAllowance?.[String(year)]
        if (allowance === undefined) continue
        const others = allLeave.filter(
          (l) =>
            l.employeeId === draft.employeeId &&
            l.id !== draft.id &&
            (l.type ?? 'annual') === 'annual',
        )
        const used = [...others, draft].reduce((sum, l) => {
          const part = clampToYear(l, year)
          return part ? sum + countLeaveDays(part.start, part.end, basis, holidays).days : sum
        }, 0)
        const left = allowance - used
        preview.push(
          left >= 0
            ? `${name} will have ${left} of ${allowance} days left in ${year}.`
            : `That is ${-left} ${-left === 1 ? 'day' : 'days'} over ${name}’s ${allowance} for ${year}. You can still save it.`,
        )
      }
    }
  }
  const clashes = valid ? overlapping(draft, allLeave) : []
  const over = preview.some((line) => line.startsWith('That is'))

  const submit = () => {
    const found: Record<string, string> = {}
    if (!DATE.test(draft.start)) found.start = 'Pick the first day'
    if (!DATE.test(draft.end)) found.end = 'Pick the last day'
    else if (draft.end < draft.start) found.end = 'The last day is before the first'
    if (Object.keys(found).length) return setProblems(found)
    const body = { ...draft, note: (draft.note ?? '').trim() }
    const done = (out: LeaveSaved) =>
      onDone(
        `${editing ? 'Saved' : 'Added'} ${leaveNoun(out.leave.type)} for ${name}, ${range(out.leave.start, out.leave.end)}.`,
        out.warnings,
      )
    if (editing) put.mutate({ ...body, id: initial.id! }, { onSuccess: done })
    else create.mutate(body, { onSuccess: done })
  }

  return (
    <form
      ref={formRef}
      className={s.form}
      aria-label={editing ? 'Edit leave' : 'New leave'}
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      <h2>{editing ? `${name}: ${leaveNoun(initial.type)}` : 'Add leave'}</h2>
      <FormRow>
        <SelectField
          label="Trainer"
          value={draft.employeeId}
          error={errors.employeeId}
          onChange={(e) => set({ employeeId: e.target.value })}
        >
          {choices.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Type"
          value={draft.type ?? 'annual'}
          onChange={(e) => set({ type: e.target.value as LeaveType })}
        >
          {LEAVE_TYPES.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </SelectField>
      </FormRow>
      <FormRow>
        <TextField
          label="First day"
          type="date"
          value={draft.start}
          error={errors.start}
          onChange={(e) => set({ start: e.target.value })}
        />
        <TextField
          label="Last day"
          type="date"
          value={draft.end}
          min={draft.start}
          error={errors.end ?? errors._}
          onChange={(e) => set({ end: e.target.value })}
        />
      </FormRow>
      <TextAreaField
        label="Note (optional)"
        hint="Only you see this. Write what matters for planning, never medical details."
        maxLength={500}
        rows={2}
        value={draft.note ?? ''}
        error={errors.note}
        onChange={(e) => set({ note: e.target.value })}
      />
      {preview.length > 0 && (
        <div className={over ? `${s.preview} ${s.previewOver}` : s.preview} aria-live="polite">
          {preview.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      )}
      {clashes.length > 0 && (
        <Notice>
          {name} already has{' '}
          {clashes.map((c) => `${leaveNoun(c.type)} ${range(c.start, c.end)}`).join(' and ')} on
          some of these days.
        </Notice>
      )}
      {save.error &&
        !Object.keys(fieldErrors(save.error)).some(
          (k) => k in { start: 1, end: 1, note: 1, _: 1 },
        ) && <Notice tone="error">{errorMessage(save.error)}</Notice>}
      <FormActions>
        <Button type="submit" disabled={save.isPending}>
          {editing ? 'Save' : 'Add leave'}
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        {editing && !confirming && (
          <Button variant="ghost" className={s.push} onClick={() => setConfirming(true)}>
            Remove…
          </Button>
        )}
        {editing && confirming && (
          <Button
            className={`${s.push} ${s.dangerButton}`}
            disabled={remove.isPending}
            onClick={() =>
              remove.mutate(initial.id!, {
                onSuccess: () =>
                  onDone(
                    `Removed ${name}’s ${leaveNoun(initial.type)}, ${range(initial.start, initial.end)}.`,
                    [],
                  ),
              })
            }
          >
            Yes, remove this leave
          </Button>
        )}
      </FormActions>
      {remove.error && <Notice tone="error">{errorMessage(remove.error)}</Notice>}
    </form>
  )
}
