import { useState } from 'react'
import { api } from '../../api/endpoints'
import { errorMessage, keys, useOverrides, useSave } from '../../api/queries'
import type { OverrideRecord, Priority } from '../../api/types.gen'
import { hour, isoDate, longDate } from '../../lib/format'
import { openRange } from '../../lib/staffing'
import { Button, Notice, QueryState } from '../../ui'
import { FormActions, FormRow, SelectField, StepperField, TextField } from '../../ui/forms'
import s from './shifts.module.css'

/** Holidays and special days (FR-7): closed, or different hours and minimum. */
export function SpecialDaysTab({ today: fixedToday }: { today?: string }) {
  const [today] = useState(() => fixedToday ?? isoDate(new Date()))
  const overrides = useOverrides()
  const [adding, setAdding] = useState(false)
  if (!overrides.data) return <QueryState isPending={!overrides.error} error={overrides.error} />

  const sorted = [...overrides.data].sort((a, b) => a.date.localeCompare(b.date))
  const upcoming = sorted.filter((o) => o.date >= today)
  const past = sorted.filter((o) => o.date < today)

  return (
    <div>
      <div className={s.toolbar}>
        <p className={s.dim}>
          Days that differ from the normal week: public holidays, a shorter Christmas Eve, an
          event that needs more people.
        </p>
        {!adding && <Button onClick={() => setAdding(true)}>Add special day</Button>}
      </div>
      {adding && (
        <ul className={`${s.rows} ${s.newEditor}`}>
          <li className={s.editor}>
            <SpecialDayForm today={today} onDone={() => setAdding(false)} />
          </li>
        </ul>
      )}
      {upcoming.length === 0 && !adding && <p className={s.dim}>No special days coming up.</p>}
      {upcoming.length > 0 && <OverrideList items={upcoming} label="Coming up" />}
      {past.length > 0 && <OverrideList items={past} label="Past" />}
    </div>
  )
}

function describe(o: OverrideRecord): string {
  if (o.closed || !o.slots?.length) return 'Closed'
  const range = openRange(o.slots)!
  const mins = [...new Set(o.slots.map((slot) => slot.minStaff))]
  const min = mins.length === 1 ? `${mins[0]} people` : `${Math.min(...mins)}–${Math.max(...mins)} people`
  return `Open ${hour(range[0])}–${hour(range[1])} · at least ${min}`
}

function OverrideList({ items, label }: { items: OverrideRecord[]; label: string }) {
  return (
    <section className={s.group} aria-label={label}>
      <h2>{label}</h2>
      <ul className={s.rows}>
        {items.map((o) => (
          <OverrideRow key={o.id} o={o} />
        ))}
      </ul>
    </section>
  )
}

function OverrideRow({ o }: { o: OverrideRecord }) {
  const remove = useSave(api.overrides.remove, [keys.overrides])
  const [y, m, d] = o.date.split('-').map(Number)
  const when = longDate(new Date(y, m - 1, d))
  return (
    <li className={s.row}>
      <span className={s.name}>{when}</span>
      <span className={o.closed ? s.warn : undefined}>{describe(o)}</span>
      <span />
      <span className={s.rowActions}>
        <Button
          variant="ghost"
          aria-label={`Remove ${when}`}
          disabled={remove.isPending}
          onClick={() => remove.mutate(o.id)}
        >
          Remove
        </Button>
      </span>
      {remove.error && <Notice tone="error">{errorMessage(remove.error)}</Notice>}
    </li>
  )
}

function SpecialDayForm({ today, onDone }: { today: string; onDone: () => void }) {
  const [date, setDate] = useState(today)
  const [kind, setKind] = useState<'closed' | 'hours'>('closed')
  const [open, setOpen] = useState(10)
  const [close, setClose] = useState(14)
  const [minStaff, setMinStaff] = useState(3)
  const [priority, setPriority] = useState<Priority>('normal')
  const save = useSave(api.overrides.create, [keys.overrides])
  const hoursError = kind === 'hours' && close <= open ? 'Must close after it opens' : undefined

  return (
    <form
      className={s.form}
      aria-label="New special day"
      onSubmit={(e) => {
        e.preventDefault()
        if (hoursError || !date) return
        const slots = Array.from({ length: close - open }, (_, i) => ({
          hour: open + i,
          minStaff,
          priority,
        }))
        save.mutate(
          kind === 'closed' ? { date, closed: true } : { date, closed: false, slots },
          { onSuccess: onDone },
        )
      }}
    >
      <FormRow>
        <TextField
          label="Date"
          type="date"
          required
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
        <SelectField
          label="The gym is"
          value={kind}
          onChange={(e) => setKind(e.target.value as 'closed' | 'hours')}
        >
          <option value="closed">Closed</option>
          <option value="hours">Open, with different hours</option>
        </SelectField>
      </FormRow>
      {kind === 'hours' && (
        <FormRow>
          <SelectField label="Opens" value={open} onChange={(e) => setOpen(Number(e.target.value))}>
            {Array.from({ length: 24 }, (_, h) => (
              <option key={h} value={h}>
                {hour(h)}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Closes"
            value={close}
            error={hoursError}
            onChange={(e) => setClose(Number(e.target.value))}
          >
            {Array.from({ length: 24 }, (_, i) => i + 1).map((h) => (
              <option key={h} value={h}>
                {hour(h)}
              </option>
            ))}
          </SelectField>
          <StepperField
            label="Minimum people each hour"
            value={minStaff}
            max={50}
            onChange={setMinStaff}
          />
          <SelectField
            label="Priority"
            value={priority}
            onChange={(e) => setPriority(e.target.value as Priority)}
          >
            <option value="low">Low</option>
            <option value="normal">Normal</option>
            <option value="peak">Peak</option>
          </SelectField>
        </FormRow>
      )}
      {save.error && <Notice tone="error">{errorMessage(save.error)}</Notice>}
      <FormActions>
        <Button type="submit" disabled={save.isPending}>
          Add
        </Button>
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </FormActions>
    </form>
  )
}
