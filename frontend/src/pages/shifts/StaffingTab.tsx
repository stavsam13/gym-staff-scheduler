import { useState } from 'react'
import { api } from '../../api/endpoints'
import { errorMessage, keys, useEmployees, useSave, useStaffingCurve } from '../../api/queries'
import type { Priority, Slot, StaffingCurve } from '../../api/types.gen'
import { hour, WEEKDAYS, WEEKDAYS_LONG } from '../../lib/format'
import {
  dayNeed,
  openRange,
  reshapeDay,
  weekCapacity,
  weekNeed,
  type Curve,
} from '../../lib/staffing'
import { Button, Card, Notice, QueryState } from '../../ui'
import { FormActions, FormRow, SelectField, Stepper, Tabs, Toggle } from '../../ui/forms'
import s from './shifts.module.css'

const PRIORITIES: { id: Priority; label: string }[] = [
  { id: 'low', label: 'Low' },
  { id: 'normal', label: 'Normal' },
  { id: 'peak', label: 'Peak' },
]
const DEFAULT_HOURS: Record<number, [number, number]> = { 5: [10, 18] }

export function StaffingTab() {
  const curve = useStaffingCurve()
  // Lives here, not in the editor, so "saved" survives the editor restarting.
  const save = useSave(api.staffingCurve.put, [keys.staffingCurve])
  const [day, setDay] = useState('0')
  if (!curve.data) return <QueryState isPending={!curve.error} error={curve.error} />
  // Remount the editor when saved data changes, so it starts from what is stored.
  return (
    <StaffingEditor
      key={JSON.stringify(curve.data.weekdays)}
      saved={curve.data.weekdays}
      save={save}
      day={day}
      setDay={setDay}
    />
  )
}

function StaffingEditor({
  saved,
  save,
  day,
  setDay,
}: {
  saved: Curve
  save: ReturnType<typeof useSave<StaffingCurve, StaffingCurve>>
  day: string
  setDay: (day: string) => void
}) {
  const [draft, setDraft] = useState<Curve>(saved)
  const [copied, setCopied] = useState(false)
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved)

  const slots = draft[day] ?? []
  const range = openRange(slots)
  const maxStaff = Math.max(1, ...Object.values(draft).flat().map((slot) => slot.minStaff))
  const setSlots = (next: Slot[]) => {
    setCopied(false)
    setDraft((d) => ({ ...d, [day]: next }))
  }
  const updateSlot = (h: number, patch: Partial<Slot>) =>
    setSlots(slots.map((slot) => (slot.hour === h ? { ...slot, ...patch } : slot)))
  const weekdayIndex = Number(day)

  return (
    <div className={s.layout}>
      <div>
        <Tabs
          label="Weekday"
          value={day}
          onChange={setDay}
          tabs={WEEKDAYS.map((name, i) => ({ id: String(i), label: name }))}
        />
        <div role="tabpanel" id={`panel-${day}`} aria-labelledby={`tab-${day}`}>
          <Toggle
            label={`Open on ${WEEKDAYS_LONG[weekdayIndex]}`}
            checked={range !== null}
            onChange={(open) => {
              const [from, to] = DEFAULT_HOURS[weekdayIndex] ?? [7, 23]
              setSlots(open ? reshapeDay([], from, to) : [])
            }}
          />
          {range && (
            <>
              <div className={s.spaced}>
                <FormRow>
                  <SelectField
                    label="Opens"
                    value={range[0]}
                    onChange={(e) => setSlots(reshapeDay(slots, Number(e.target.value), range[1]))}
                  >
                    {Array.from({ length: range[1] }, (_, h) => (
                      <option key={h} value={h}>
                        {hour(h)}
                      </option>
                    ))}
                  </SelectField>
                  <SelectField
                    label="Closes"
                    value={range[1]}
                    onChange={(e) => setSlots(reshapeDay(slots, range[0], Number(e.target.value)))}
                  >
                    {Array.from({ length: 24 - range[0] }, (_, i) => range[0] + i + 1).map((h) => (
                      <option key={h} value={h}>
                        {hour(h)}
                      </option>
                    ))}
                  </SelectField>
                </FormRow>
              </div>
              <h3 className={s.subhead}>Minimum people per hour</h3>
              <div className={s.legend}>
                <span className={s.peak}>Peak: filled first, protected by the floor</span>
                <span>Normal</span>
                <span className={s.low}>Low: first to go short when people are missing</span>
              </div>
              <ul className={s.hours}>
                {slots.map((slot) => {
                  const label = `${hour(slot.hour)}–${hour(slot.hour + 1)}`
                  return (
                    <li key={slot.hour} className={s.hour}>
                      <span className={s.hourLabel}>{label}</span>
                      <span
                        className={s.bar}
                        data-priority={slot.priority ?? 'normal'}
                        style={{ width: `${(slot.minStaff / maxStaff) * 100}%` }}
                        aria-hidden="true"
                      />
                      <Stepper
                        label={`Minimum ${label}`}
                        value={slot.minStaff}
                        max={50}
                        onChange={(minStaff) => updateSlot(slot.hour, { minStaff })}
                      />
                      <select
                        className={s.prioritySelect}
                        aria-label={`Priority ${label}`}
                        value={slot.priority ?? 'normal'}
                        onChange={(e) => updateSlot(slot.hour, { priority: e.target.value as Priority })}
                      >
                        {PRIORITIES.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                    </li>
                  )
                })}
              </ul>
              <p className={s.dayTotal}>
                {WEEKDAYS_LONG[weekdayIndex]} needs <strong>{dayNeed(slots)}</strong> person-hours.
              </p>
            </>
          )}
        </div>

        <div className={s.spacedMore}>
          {save.error && <Notice tone="error">{errorMessage(save.error)}</Notice>}
          {save.isSuccess && !dirty && <Notice tone="success">Staffing saved.</Notice>}
          {copied && <Notice tone="info">Copied to Mon–Fri. Save to keep it.</Notice>}
          <FormActions>
            <Button disabled={!dirty || save.isPending} onClick={() => save.mutate({ weekdays: draft })}>
              Save staffing
            </Button>
            {weekdayIndex < 5 && (
              <Button
                variant="secondary"
                onClick={() => {
                  setDraft((d) => ({ ...d, ...Object.fromEntries([0, 1, 2, 3, 4].map((i) => [String(i), slots])) }))
                  setCopied(true)
                }}
              >
                Copy {WEEKDAYS[weekdayIndex]} to Mon–Fri
              </Button>
            )}
            {dirty && (
              <Button variant="ghost" onClick={() => setDraft(saved)}>
                Undo changes
              </Button>
            )}
          </FormActions>
        </div>
      </div>

      <div className={s.sticky}>
        <Capacity curve={draft} />
      </div>
    </div>
  )
}

/** Weekly need vs. what the trainers can give (PRD §13 Q6: capacity is tight by design). */
function Capacity({ curve }: { curve: Curve }) {
  const employees = useEmployees()
  if (!employees.data) return <QueryState isPending={!employees.error} error={employees.error} />
  const need = weekNeed(curve)
  const have = weekCapacity(employees.data)
  const slack = have - need
  const tone = slack < 0 ? 'short' : slack <= 40 ? 'tight' : 'ok'
  return (
    <Card>
      <h3>Per week</h3>
      <div>
        <span className={s.big}>{need}</span> <span className={s.dim}>person-hours needed</span>
      </div>
      <div className={s.meter} data-tone={tone} aria-hidden="true">
        <span style={{ width: `${Math.min(100, have ? (need / have) * 100 : 100)}%` }} />
      </div>
      <p>
        Your trainers give <strong>{have}</strong> person-hours on their normal days.
      </p>
      <p className={s.dim}>
        {slack < 0
          ? `That’s ${-slack} short even with everyone in: expect 6th days or thin hours every week.`
          : slack <= 40
            ? `Only ${slack} spare. One 8h trainer on leave takes 40, so a single absence means 6th days or thin hours.`
            : `${slack} spare: room for about ${Math.floor(slack / 40)} full-time absence${Math.floor(slack / 40) === 1 ? '' : 's'} a week.`}
      </p>
    </Card>
  )
}
