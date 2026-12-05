import { useState } from 'react'
import { useNavigate } from 'react-router'
import { api } from '../../api/endpoints'
import { errorMessage, fieldErrors, keys, useSave } from '../../api/queries'
import type { Employee } from '../../api/types.gen'
import { Button, Notice } from '../../ui'
import {
  FormActions,
  FormRow,
  SelectField,
  StepperField,
  TextAreaField,
  TextField,
  Toggle,
} from '../../ui/forms'
import s from './employees.module.css'

const HOURS = [8, 7, 6]

function HoursField({
  value,
  onChange,
  error,
}: {
  value: number
  onChange: (h: number) => void
  error?: string
}) {
  const options = HOURS.includes(value) ? HOURS : [...HOURS, value].sort((a, b) => b - a)
  return (
    <SelectField
      label="Hours a day"
      hint="Every shift this trainer works has this length."
      value={value}
      error={error}
      onChange={(e) => onChange(Number(e.target.value))}
    >
      {options.map((h) => (
        <option key={h} value={h}>
          {h} hours
        </option>
      ))}
    </SelectField>
  )
}

/** "Add trainer": name and hours, then straight to their page for the rest. */
export function NewEmployeeForm({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('')
  const [hours, setHours] = useState(8)
  const save = useSave(api.employees.create, [keys.employees])
  const navigate = useNavigate()
  const errors = fieldErrors(save.error)
  return (
    <form
      className={s.form}
      aria-label="New trainer"
      onSubmit={(e) => {
        e.preventDefault()
        save.mutate(
          { name: name.trim(), contractHours: hours },
          { onSuccess: (created) => navigate(`/employees/${created.id}`) },
        )
      }}
    >
      <h2>Add a trainer</h2>
      <FormRow>
        <TextField
          label="Name"
          required
          maxLength={80}
          autoComplete="off"
          value={name}
          error={errors.name}
          onChange={(e) => setName(e.target.value)}
        />
        <HoursField value={hours} onChange={setHours} error={errors.contractHours} />
      </FormRow>
      {save.error && !errors.name && <Notice tone="error">{errorMessage(save.error)}</Notice>}
      <FormActions>
        <Button type="submit" disabled={save.isPending || !name.trim()}>
          Add
        </Button>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
      </FormActions>
    </form>
  )
}

/** The trainer's details (FR-1). Store the limitation, never the reason (FR-2). */
export function EmployeeDetailsForm({ employee, year }: { employee: Employee; year: number }) {
  const [draft, setDraft] = useState(employee)
  const [allowance, setAllowance] = useState(() =>
    Object.fromEntries(
      [year, year + 1].map((y) => [y, employee.leaveAllowance?.[String(y)]?.toString() ?? '']),
    ),
  )
  const [saved, setSaved] = useState(false)
  const save = useSave(api.employees.put, [keys.employees, keys.leaveBalance])
  const errors = fieldErrors(save.error)
  const set = (patch: Partial<Employee>) => {
    setDraft({ ...draft, ...patch })
    setSaved(false)
  }
  const senior = draft.tags?.includes('senior') ?? false
  const badAllowance = Object.entries(allowance).find(
    ([, v]) => v.trim() !== '' && !(Number(v) >= 0 && Number(v) <= 366),
  )

  return (
    <form
      className={s.form}
      aria-label="Trainer details"
      onSubmit={(e) => {
        e.preventDefault()
        if (badAllowance) return
        const leaveAllowance = { ...employee.leaveAllowance }
        for (const [y, v] of Object.entries(allowance)) {
          if (v.trim() === '') delete leaveAllowance[y]
          else leaveAllowance[y] = Number(v)
        }
        save.mutate(
          { ...draft, name: draft.name.trim(), leaveAllowance },
          { onSuccess: () => setSaved(true) },
        )
      }}
    >
      <FormRow>
        <TextField
          label="Name"
          required
          maxLength={80}
          autoComplete="off"
          value={draft.name}
          error={errors.name}
          onChange={(e) => set({ name: e.target.value })}
        />
        <HoursField
          value={draft.contractHours}
          error={errors.contractHours}
          onChange={(contractHours) => set({ contractHours })}
        />
        <StepperField
          label="Days a week"
          hint="Normally 5. The planner adds a 6th day only when it must."
          value={draft.daysPerWeek ?? 5}
          min={0}
          max={6}
          onChange={(daysPerWeek) => set({ daysPerWeek })}
        />
      </FormRow>
      <FormRow>
        {[year, year + 1].map((y) => (
          <TextField
            key={y}
            label={`Annual leave ${y} (days)`}
            hint="Leave blank if not agreed yet."
            inputMode="decimal"
            value={allowance[y]}
            error={badAllowance?.[0] === String(y) ? 'Enter a number of days' : undefined}
            onChange={(e) => {
              setAllowance({ ...allowance, [y]: e.target.value })
              setSaved(false)
            }}
          />
        ))}
      </FormRow>
      <Toggle
        label="Senior"
        hint="Counts for “at least one senior every hour” when that is on in Settings."
        checked={senior}
        onChange={(on) =>
          set({
            tags: on
              ? [...(draft.tags ?? []), 'senior']
              : (draft.tags ?? []).filter((t) => t !== 'senior'),
          })
        }
      />
      <Toggle
        label="Active"
        hint="Inactive trainers stay in past rosters but are left out of new plans."
        checked={draft.active !== false}
        onChange={(active) => set({ active })}
      />
      <TextAreaField
        label="Internal note"
        hint="Only you see this. Write what applies, not why: “mornings only”, not the reason behind it."
        maxLength={500}
        value={draft.note ?? ''}
        error={errors.note}
        onChange={(e) => set({ note: e.target.value })}
      />
      {save.error && <Notice tone="error">{errorMessage(save.error)}</Notice>}
      {saved && <Notice tone="success">Saved.</Notice>}
      <FormActions>
        <Button type="submit" disabled={save.isPending}>
          Save
        </Button>
      </FormActions>
    </form>
  )
}

/** FR-3: removing a trainer deletes their personal data. */
export function DeleteEmployee({ employee }: { employee: Employee }) {
  const [confirming, setConfirming] = useState(false)
  const remove = useSave(api.employees.remove, [keys.employees, keys.rules, keys.leave])
  const navigate = useNavigate()
  return (
    <section className={s.danger} aria-label="Remove trainer">
      <h2>Remove trainer</h2>
      <p className={s.dim}>
        Someone who left? Removing deletes their details, limitations and leave. Rosters you
        already shared keep the shifts under “Former employee”. To keep them for later, switch
        off Active instead.
      </p>
      {remove.error && <Notice tone="error">{errorMessage(remove.error)}</Notice>}
      {confirming ? (
        <FormActions>
          <Button
            className={s.dangerButton}
            disabled={remove.isPending}
            onClick={() =>
              remove.mutate(employee.id, { onSuccess: () => navigate('/employees', { replace: true }) })
            }
          >
            Yes, remove {employee.name}
          </Button>
          <Button variant="ghost" onClick={() => setConfirming(false)}>
            Keep
          </Button>
        </FormActions>
      ) : (
        <Button variant="secondary" onClick={() => setConfirming(true)}>
          Remove {employee.name}…
        </Button>
      )}
    </section>
  )
}
