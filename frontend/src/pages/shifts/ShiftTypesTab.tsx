import { useState } from 'react'
import { api } from '../../api/endpoints'
import {
  errorMessage,
  fieldErrors,
  keys,
  useEmployees,
  useSave,
  useShiftTypes,
  useStaffingCurve,
} from '../../api/queries'
import type { ShiftType } from '../../api/types.gen'
import { WEEKDAYS } from '../../lib/format'
import {
  compactDays,
  minutesOf,
  outsideOpening,
  shiftHours,
  suggestName,
  type Curve,
} from '../../lib/staffing'
import { Button, Notice, QueryState } from '../../ui'
import { FormActions, FormRow, TextField, TimeField, WeekdayPicker } from '../../ui/forms'
import s from './shifts.module.css'

/** A shift type being edited: no id yet when new, and possibly no days picked. */
type Draft = Omit<ShiftType, 'id' | 'weekdays'> & { id?: string; weekdays: number[] }

const BLANK: Draft = { name: '', start: '08:00', end: '16:00', weekdays: [0, 1, 2, 3, 4] }

export function ShiftTypesTab() {
  const shiftTypes = useShiftTypes()
  const curve = useStaffingCurve()
  const employees = useEmployees()
  const [editing, setEditing] = useState<string | 'new' | null>(null)

  if (!shiftTypes.data || !curve.data) {
    return <QueryState isPending={!shiftTypes.error && !curve.error} error={shiftTypes.error ?? curve.error} />
  }

  // Group by length, longest first: the length must match a trainer's contract hours.
  const groups = new Map<number, ShiftType[]>()
  for (const st of [...shiftTypes.data].sort((a, b) => minutesOf(a.start) - minutesOf(b.start))) {
    const hours = shiftHours(st)
    groups.set(hours, [...(groups.get(hours) ?? []), st])
  }
  const lengths = [...groups.keys()].sort((a, b) => b - a)
  const contractHint = (hours: number) => {
    if (!employees.data) return null
    const people = employees.data.filter((e) => e.active !== false && e.contractHours === hours).length
    return people
      ? `For the ${people} trainer${people === 1 ? '' : 's'} on ${hours}h contracts.`
      : `No trainer is on a ${hours}h contract, so the solver won’t use these.`
  }

  return (
    <div>
      <div className={s.toolbar}>
        <p className={s.dim}>
          A trainer only works shifts as long as their contract (8h, 7h or 6h). Changes apply to
          new plans; plans you already made keep their hours.
        </p>
        {editing !== 'new' && <Button onClick={() => setEditing('new')}>Add shift type</Button>}
      </div>

      {editing === 'new' && (
        <ul className={`${s.rows} ${s.newEditor}`}>
          <li className={s.editor}>
            <ShiftTypeForm draft={BLANK} curve={curve.data.weekdays} onDone={() => setEditing(null)} />
          </li>
        </ul>
      )}

      <div className={s.list}>
        {lengths.map((hours) => {
          const hint = contractHint(hours)
          return (
            <section key={hours} className={s.group} aria-label={`${hours}h shifts`}>
              <h2>{hours}h shifts</h2>
              {hint && <p className={s.groupHint}>{hint}</p>}
              <ul className={s.rows}>
                {groups.get(hours)!.map((st) =>
                  editing === st.id ? (
                    <li key={st.id} className={s.editor}>
                      <ShiftTypeForm
                        draft={st}
                        curve={curve.data.weekdays}
                        onDone={() => setEditing(null)}
                      />
                    </li>
                  ) : (
                    <ShiftTypeRow
                      key={st.id}
                      st={st}
                      curve={curve.data.weekdays}
                      onEdit={() => setEditing(st.id)}
                    />
                  ),
                )}
              </ul>
            </section>
          )
        })}
      </div>
    </div>
  )
}

function ShiftTypeRow({ st, curve, onEdit }: { st: ShiftType; curve: Curve; onEdit: () => void }) {
  const [confirming, setConfirming] = useState(false)
  const remove = useSave(api.shiftTypes.remove, [keys.shiftTypes])
  const outside = outsideOpening(st, curve)
  return (
    <li className={s.row}>
      <span className={s.name}>{st.name}</span>
      <span>
        {st.start}–{st.end}
      </span>
      <span className={s.dim}>
        {compactDays(st.weekdays)}
        {outside.length > 0 && (
          <span className={s.warn}>
            {' '}
            · outside opening hours on {outside.map((d) => WEEKDAYS[d]).join(', ')}
          </span>
        )}
      </span>
      <span className={s.rowActions}>
        {confirming ? (
          <>
            <Button variant="secondary" onClick={() => remove.mutate(st.id)} disabled={remove.isPending}>
              Delete {st.name}
            </Button>
            <Button variant="ghost" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={onEdit} aria-label={`Edit ${st.name}`}>
              Edit
            </Button>
            <Button variant="ghost" onClick={() => setConfirming(true)} aria-label={`Delete ${st.name}`}>
              Delete
            </Button>
          </>
        )}
      </span>
      {remove.error && <Notice tone="error">{errorMessage(remove.error)}</Notice>}
    </li>
  )
}

function ShiftTypeForm({ draft, curve, onDone }: { draft: Draft; curve: Curve; onDone: () => void }) {
  const [value, setValue] = useState<Draft>(draft)
  const [touched, setTouched] = useState(false)
  const save = useSave(
    (st: Draft) =>
      st.id ? api.shiftTypes.put(st as ShiftType) : api.shiftTypes.create(st as ShiftType),
    [keys.shiftTypes],
  )
  const set = (patch: Partial<Draft>) => setValue((v) => ({ ...v, ...patch }))

  const length = shiftHours(value)
  const timeError = value.end && value.start && length <= 0 ? 'Must end after it starts' : undefined
  const daysError = value.weekdays.length === 0 ? 'Pick at least one day' : undefined
  const outside = timeError ? [] : outsideOpening({ id: '', ...value } as ShiftType, curve)
  const name = value.name.trim() || suggestName(value.start, value.end, value.weekdays)
  const server = fieldErrors(save.error)

  return (
    <form
      className={s.form}
      aria-label={draft.id ? `Edit ${draft.name}` : 'New shift type'}
      onSubmit={(e) => {
        e.preventDefault()
        setTouched(true)
        if (timeError || daysError) return
        save.mutate({ ...value, name }, { onSuccess: onDone })
      }}
    >
      <FormRow>
        <TextField
          label="Name"
          value={value.name}
          placeholder={suggestName(value.start, value.end, value.weekdays)}
          hint="Leave empty to use the hours"
          maxLength={40}
          error={server.name}
          onChange={(e) => set({ name: e.target.value })}
        />
        <TimeField
          label="Starts"
          value={value.start}
          error={server.start}
          onChange={(start) => set({ start })}
        />
        <TimeField
          label="Ends"
          value={value.end}
          error={timeError ?? server.end}
          hint={!timeError && length > 0 ? `${length}h shift` : undefined}
          onChange={(end) => set({ end })}
        />
      </FormRow>
      <WeekdayPicker
        label="Allowed on"
        value={value.weekdays}
        onChange={(weekdays) => set({ weekdays })}
        error={touched ? daysError : undefined}
      />
      {outside.length > 0 && (
        <Notice tone="info">
          The gym isn’t open for all of these hours on {outside.map((d) => WEEKDAYS[d]).join(', ')}.
          The solver won’t use it on those days.
        </Notice>
      )}
      {save.error && <Notice tone="error">{errorMessage(save.error)}</Notice>}
      <FormActions>
        <Button type="submit" disabled={save.isPending}>
          {draft.id ? 'Save' : 'Add'}
        </Button>
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </FormActions>
    </form>
  )
}
