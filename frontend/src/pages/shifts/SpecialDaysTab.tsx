import { useState } from 'react'
import { api } from '../../api/endpoints'
import {
  errorMessage,
  keys,
  useHolidays,
  useOverrides,
  useSave,
  useStaffingCurve,
} from '../../api/queries'
import type { OverrideRecord, Priority, PublicHoliday } from '../../api/types.gen'
import { hour, isoDate, longDate } from '../../lib/format'
import { openRange } from '../../lib/staffing'
import { Button, Notice, QueryState } from '../../ui'
import { FormActions, FormRow, SelectField, StepperField, TextField } from '../../ui/forms'
import s from './shifts.module.css'

/** Holidays and special days (FR-7): closed, or different hours and minimum. */
type Draft = { date: string; kind: Kind }
type Kind = 'closed' | 'hours'

const localDate = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d)
}

export function SpecialDaysTab({ today: fixedToday }: { today?: string }) {
  const [today] = useState(() => fixedToday ?? isoDate(new Date()))
  const overrides = useOverrides()
  const [draft, setDraft] = useState<Draft | null>(null)
  const thisYear = Number(today.slice(0, 4))
  const holidays = [...(useHolidays(thisYear).data ?? []), ...(useHolidays(thisYear + 1).data ?? [])]
  if (!overrides.data) return <QueryState isPending={!overrides.error} error={overrides.error} />
  const holidayOn = new Map(holidays.map((h) => [h.date, h]))
  const adding = draft !== null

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
        {!adding && (
          <Button onClick={() => setDraft({ date: today, kind: 'closed' })}>Add special day</Button>
        )}
      </div>
      {adding && (
        <ul className={`${s.rows} ${s.newEditor}`}>
          <li className={s.editor}>
            <SpecialDayForm
              key={`${draft.date}-${draft.kind}`}
              initial={draft}
              holiday={holidayOn.get(draft.date)}
              onDone={() => setDraft(null)}
            />
          </li>
        </ul>
      )}
      {upcoming.length === 0 && !adding && <p className={s.dim}>No special days coming up.</p>}
      {upcoming.length > 0 && <OverrideList items={upcoming} label="Coming up" holidays={holidayOn} />}
      <HolidayList
        today={today}
        holidays={holidays}
        overrides={overrides.data}
        onHours={(date) => setDraft({ date, kind: 'hours' })}
      />
      {past.length > 0 && <OverrideList items={past} label="Past" holidays={holidayOn} />}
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

function OverrideList({
  items,
  label,
  holidays,
}: {
  items: OverrideRecord[]
  label: string
  holidays: Map<string, PublicHoliday>
}) {
  return (
    <section className={s.group} aria-label={label}>
      <h2>{label}</h2>
      <ul className={s.rows}>
        {items.map((o) => (
          <OverrideRow key={o.id} o={o} holiday={holidays.get(o.date)} />
        ))}
      </ul>
    </section>
  )
}

function OverrideRow({ o, holiday }: { o: OverrideRecord; holiday?: PublicHoliday }) {
  const remove = useSave(api.overrides.remove, [keys.overrides])
  const when = longDate(localDate(o.date))
  return (
    <li className={s.row}>
      <span className={s.name}>{when}</span>
      <span className={o.closed ? s.warn : undefined}>{describe(o)}</span>
      <span className={s.dim}>{holiday?.name ?? ''}</span>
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

/** Greek public holidays of this year and next: open as usual unless you say otherwise. */
function HolidayList({
  today,
  holidays,
  overrides,
  onHours,
}: {
  today: string
  holidays: PublicHoliday[]
  overrides: OverrideRecord[]
  onHours: (date: string) => void
}) {
  const curve = useStaffingCurve()
  const close = useSave(api.overrides.create, [keys.overrides])
  const [showAll, setShowAll] = useState(false)
  const overridden = new Set(overrides.map((o) => o.date))
  const yearAhead = `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`
  const coming = holidays.filter(
    (h) => h.date >= today && h.date < yearAhead && !overridden.has(h.date),
  )
  if (!coming.length) return null
  const shown = showAll ? coming : coming.slice(0, SHOW_FIRST)
  const normallyClosed = (date: string) =>
    !(curve.data?.weekdays[String((localDate(date).getDay() + 6) % 7)] ?? []).length

  return (
    <section className={`${s.group} ${s.holidays}`} aria-label="Public holidays">
      <h2>Public holidays</h2>
      <p className={s.groupHint}>
        Greek public holidays, including Clean Monday, Easter and Whit Monday. The planner treats
        them as normal days until you mark the gym closed or set different hours. Showing the
        next 12 months.
      </p>
      {close.error && <Notice tone="error">{errorMessage(close.error)}</Notice>}
      <ul className={s.rows}>
        {shown.map((h) => {
          const when = longDate(localDate(h.date))
          const sunday = normallyClosed(h.date)
          return (
            <li key={h.date} className={`${s.row} ${s.holidayRow}`}>
              <span className={s.name}>{when}</span>
              <span>
                {h.name} <span className={s.dim}>· {h.localName}</span>
                {h.note && <span className={`${s.warn} ${s.block}`}>{h.note}</span>}
              </span>
              <span className={s.dim}>{sunday ? 'Closed anyway' : 'Open as usual'}</span>
              <span className={s.rowActions}>
                {!sunday && (
                  <>
                    <Button
                      variant="ghost"
                      aria-label={`Closed on ${h.name}`}
                      disabled={close.isPending}
                      onClick={() => close.mutate({ date: h.date, closed: true })}
                    >
                      Closed
                    </Button>
                    <Button
                      variant="ghost"
                      aria-label={`Different hours on ${h.name}`}
                      onClick={() => onHours(h.date)}
                    >
                      Hours…
                    </Button>
                  </>
                )}
              </span>
            </li>
          )
        })}
      </ul>
      {coming.length > shown.length && (
        <Button variant="ghost" className={s.spaced} onClick={() => setShowAll(true)}>
          Show {coming.length - shown.length} more
        </Button>
      )}
    </section>
  )
}

const SHOW_FIRST = 6

function SpecialDayForm({
  initial,
  holiday,
  onDone,
}: {
  initial: Draft
  holiday?: PublicHoliday
  onDone: () => void
}) {
  const [date, setDate] = useState(initial.date)
  const [kind, setKind] = useState<Kind>(initial.kind)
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
          hint={holiday && date === initial.date ? holiday.name : undefined}
          onChange={(e) => setDate(e.target.value)}
        />
        <SelectField
          label="The gym is"
          value={kind}
          onChange={(e) => setKind(e.target.value as Kind)}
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
