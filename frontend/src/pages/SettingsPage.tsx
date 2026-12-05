import { useState } from 'react'
import { api } from '../api/endpoints'
import { errorMessage, fieldErrors, keys, useSave, useSettings } from '../api/queries'
import type { PeakFloor, Settings, Weights } from '../api/types.gen'
import { hour } from '../lib/format'
import { Button, Card, Notice, PageHeader, QueryState } from '../ui'
import {
  Fieldset,
  FormActions,
  FormRow,
  SelectField,
  StepperField,
  TextField,
  Toggle,
  WeekdayPicker,
} from '../ui/forms'
import s from './pages.module.css'

/** Defaults the backend uses for a field the stored settings leave out. */
const PEAK_FLOOR_DEFAULT: Required<PeakFloor> = {
  weekdays: [0, 1, 2, 3, 4],
  fromHour: 8,
  toHour: 21,
  minStaff: 5,
}

/** The solver's objective weights, heaviest first, in plain words (PRD §8.5). */
const WEIGHTS: { key: keyof Weights; label: string }[] = [
  { key: 'contractBreach', label: 'Fewer days than the contract' },
  { key: 'floorBreach', label: 'Below the peak floor (per person-hour)' },
  { key: 'extraDay', label: 'A 6th working day' },
  { key: 'shortPeak', label: 'Missing person, peak hour' },
  { key: 'shortNormal', label: 'Missing person, normal hour' },
  { key: 'shortLow', label: 'Missing person, low hour' },
  { key: 'shortEscalation', label: 'Extra cost for each further missing person in an hour (×)' },
  { key: 'extraDaySpread', label: '6th days piling up on the same people' },
  { key: 'seniorMissing', label: 'No senior in an hour' },
  { key: 'saturdaySpread', label: 'Uneven Saturdays' },
  { key: 'stabilityChange', label: 'Changing a shift when re-planning' },
  { key: 'familyBalance', label: 'Uneven mornings and nights' },
  { key: 'preferenceUnit', label: 'A preference not met (× its weight)' },
  { key: 'surplusOffPeak', label: 'Spare people outside peak hours' },
]

export function SettingsPage() {
  const settings = useSettings()
  // Lives here, not in the form, so "saved" survives the form restarting.
  const save = useSave(api.settings.put, [keys.settings])
  return (
    <>
      <PageHeader
        title="Settings"
        description="Rules that apply to everyone. Changes affect plans you generate from now on."
      />
      {settings.data ? (
        <SettingsForm key={JSON.stringify(settings.data)} saved={settings.data} save={save} />
      ) : (
        <QueryState isPending={!settings.error} error={settings.error} retry={() => void settings.refetch()} />
      )}
    </>
  )
}

function SettingsForm({
  saved,
  save,
}: {
  saved: Settings
  save: ReturnType<typeof useSave<Settings, Settings>>
}) {
  const [value, setValue] = useState<Settings>(saved)
  const dirty = JSON.stringify(value) !== JSON.stringify(saved)
  const errors = fieldErrors(save.error)
  const set = (patch: Partial<Settings>) => setValue((v) => ({ ...v, ...patch }))

  const floor = value.peakFloor === null ? null : { ...PEAK_FLOOR_DEFAULT, ...value.peakFloor }
  const setFloor = (patch: Partial<PeakFloor>) => set({ peakFloor: { ...floor!, ...patch } })
  const floorError = floor && floor.toHour <= floor.fromHour ? 'Must end after it starts' : undefined

  return (
    <form
      className={s.stack}
      aria-label="Settings"
      onSubmit={(e) => {
        e.preventDefault()
        if (!floorError) save.mutate(value)
      }}
    >
      <Card>
        <Fieldset legend="Rest and working days">
          <FormRow>
            <TextField
              label="Minimum rest between shifts (hours)"
              type="number"
              min={0}
              max={24}
              step={0.5}
              required
              value={value.minRestHours ?? 11}
              error={errors.minRestHours}
              hint="The solver never breaks this. 11h means no night shift followed by a morning."
              onChange={(e) => set({ minRestHours: Number(e.target.value) })}
            />
            <StepperField
              label="Most days in a row"
              value={value.maxConsecutiveDays ?? 6}
              min={1}
              max={7}
              onChange={(maxConsecutiveDays) => set({ maxConsecutiveDays })}
            />
          </FormRow>
          <Toggle
            label="Allow a 6th working day when short-staffed"
            hint="Only when people are missing. Spread fairly and avoided when possible."
            checked={value.allowExtraDay ?? true}
            onChange={(allowExtraDay) => set({ allowExtraDay })}
          />
        </Fieldset>
      </Card>

      <Card>
        <Fieldset legend="Peak floor">
          <Toggle
            label="Protect peak hours"
            hint="When people are missing, never go below this many in these hours: thin the low hours (07:00, 22:00) first."
            checked={floor !== null}
            onChange={(on) => set({ peakFloor: on ? PEAK_FLOOR_DEFAULT : null })}
          />
          {floor && (
            <>
              <WeekdayPicker
                label="On"
                days={[0, 1, 2, 3, 4, 5]}
                value={floor.weekdays}
                onChange={(weekdays) => setFloor({ weekdays })}
              />
              <FormRow>
                <SelectField
                  label="From"
                  value={floor.fromHour}
                  onChange={(e) => setFloor({ fromHour: Number(e.target.value) })}
                >
                  {Array.from({ length: 24 }, (_, h) => (
                    <option key={h} value={h}>
                      {hour(h)}
                    </option>
                  ))}
                </SelectField>
                <SelectField
                  label="To"
                  value={floor.toHour}
                  error={floorError}
                  onChange={(e) => setFloor({ toHour: Number(e.target.value) })}
                >
                  {Array.from({ length: 24 }, (_, i) => i + 1).map((h) => (
                    <option key={h} value={h}>
                      {hour(h)}
                    </option>
                  ))}
                </SelectField>
                <StepperField
                  label="At least (people)"
                  value={floor.minStaff}
                  min={1}
                  max={50}
                  onChange={(minStaff) => setFloor({ minStaff })}
                />
              </FormRow>
            </>
          )}
        </Fieldset>
      </Card>

      <Card>
        <Fieldset legend="Fairness">
          <Toggle
            label="Share Saturdays evenly"
            checked={value.fairSaturdays ?? true}
            onChange={(fairSaturdays) => set({ fairSaturdays })}
          />
          <Toggle
            label="Balance mornings and nights"
            hint="For each trainer over the month, unless they only work mornings or nights."
            checked={value.balanceFamilies ?? true}
            onChange={(balanceFamilies) => set({ balanceFamilies })}
          />
          <Toggle
            label="A senior trainer every open hour"
            hint="A preference: uses the “senior” tag on trainers."
            checked={value.seniorCoverage ?? false}
            onChange={(seniorCoverage) => set({ seniorCoverage })}
          />
        </Fieldset>
      </Card>

      <Card>
        <Fieldset legend="Leave">
          <SelectField
            label="Count leave days as"
            value={value.leaveCountingBasis ?? 5}
            error={errors.leaveCountingBasis}
            hint="Ask your accountant which one your contracts use."
            onChange={(e) => set({ leaveCountingBasis: Number(e.target.value) as 5 | 6 })}
          >
            <option value={5}>Working days, Monday to Friday (5-day week)</option>
            <option value={6}>Working days, Monday to Saturday (6-day week)</option>
          </SelectField>
        </Fieldset>
      </Card>

      <Card>
        <details>
          <summary className={s.label}>Advanced: solver</summary>
          <div className={`${s.stack} ${s.detailsBody}`}>
            <TextField
              label="Time limit (seconds)"
              type="number"
              min={1}
              max={120}
              step={1}
              value={value.timeLimitSeconds ?? 20}
              error={errors.timeLimitSeconds}
              hint="How long the solver may search. A month usually takes a few seconds."
              onChange={(e) => set({ timeLimitSeconds: Number(e.target.value) })}
            />
            <p className={s.dim}>
              Costs the solver weighs against each other. Higher means “avoid this more”. Change
              them only if plans keep making the same trade-off you disagree with.
            </p>
            <FormRow>
              {WEIGHTS.map(({ key, label }) => (
                <TextField
                  key={key}
                  label={label}
                  type="number"
                  min={0}
                  step={1}
                  value={value.weights?.[key] ?? ''}
                  error={errors[`weights.${key}`]}
                  onChange={(e) =>
                    set({ weights: { ...value.weights, [key]: Number(e.target.value) } })
                  }
                />
              ))}
            </FormRow>
          </div>
        </details>
      </Card>

      {save.error && <Notice tone="error">{errorMessage(save.error)}</Notice>}
      {save.isSuccess && !dirty && <Notice tone="success">Settings saved.</Notice>}
      <FormActions>
        <Button type="submit" disabled={!dirty || save.isPending}>
          Save settings
        </Button>
        {dirty && (
          <Button variant="ghost" onClick={() => setValue(saved)}>
            Undo changes
          </Button>
        )}
      </FormActions>
    </form>
  )
}
