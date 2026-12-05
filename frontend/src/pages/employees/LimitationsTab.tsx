import { useState } from 'react'
import { api, type New } from '../../api/endpoints'
import { errorMessage, fieldErrors, keys, useRules, useSave, useShiftTypes } from '../../api/queries'
import type { Employee, Rule, RuleType } from '../../api/types.gen'
import { WEEKDAYS_LONG } from '../../lib/format'
import { shiftHours } from '../../lib/staffing'
import {
  defaultParams,
  describeRule,
  hardByDefaultFor,
  isHard,
  kindOf,
  RULE_GROUPS,
  RULE_KINDS,
  ruleDates,
  WEIGHTS,
} from '../../lib/rules'
import { Badge, Button, Notice, QueryState } from '../../ui'
import {
  FormActions,
  FormRow,
  SelectField,
  StepperField,
  TextField,
  TimeField,
  Toggle,
  WeekdayPicker,
} from '../../ui/forms'
import f from '../../ui/forms.module.css'
import s from './employees.module.css'

/** FR-10: the trainer's limitations, each a hard rule or a weighted wish (§6.3). */
export function LimitationsTab({ employee, employees }: { employee: Employee; employees: Employee[] }) {
  const rules = useRules()
  const [editing, setEditing] = useState<string | null>(null)
  if (!rules.data) return <QueryState isPending={!rules.error} error={rules.error} />

  const nameOf = (id: string) => employees.find((e) => e.id === id)?.name ?? 'someone removed'
  const mine = rules.data.filter((r) => r.employeeId === employee.id)
  // pair rules written on the other person's page also concern this trainer
  const pairs = rules.data.filter(
    (r) => r.employeeId !== employee.id && r.params?.otherEmployeeId === employee.id,
  )

  return (
    <div>
      <p className={s.dim}>
        Only add what really applies. <strong>Must</strong> limitations are never broken by the
        planner; <strong>wishes</strong> are kept when the week allows it.
      </p>
      <ul className={`${s.rows} ${s.spaced}`} aria-label="Limitations">
        {mine.map((rule) =>
          editing === rule.id ? (
            <li key={rule.id} className={s.editor}>
              <RuleForm
                employee={employee}
                employees={employees}
                rule={rule}
                onDone={() => setEditing(null)}
              />
            </li>
          ) : (
            <RuleRow
              key={rule.id}
              rule={rule}
              nameOf={nameOf}
              onEdit={
                rule.type === 'PINNED_ASSIGNMENT' || rule.request
                  ? undefined
                  : () => setEditing(rule.id)
              }
            />
          ),
        )}
        {editing === 'new' ? (
          <li className={s.editor}>
            <RuleForm employee={employee} employees={employees} onDone={() => setEditing(null)} />
          </li>
        ) : (
          mine.length === 0 && (
            <li className={s.ruleRow}>
              <span className={s.dim}>No limitations: {employee.name} can work any shift.</span>
            </li>
          )
        )}
      </ul>
      {editing !== 'new' && (
        <div className={s.spaced}>
          <Button onClick={() => setEditing('new')}>Add limitation</Button>
        </div>
      )}
      {pairs.length > 0 && (
        <>
          <h3 className={s.spaced}>Set on someone else’s page</h3>
          <ul className={`${s.rows} ${s.spaced}`} aria-label="Limitations from others">
            {pairs.map((rule) => (
              <li key={rule.id} className={s.ruleRow}>
                <span className={s.ruleText}>
                  {nameOf(rule.employeeId)}: {lowerFirst(describeRule(rule, nameOf))}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}

function RuleRow({
  rule,
  nameOf,
  onEdit,
}: {
  rule: Rule
  nameOf: (id: string) => string
  onEdit?: () => void
}) {
  const remove = useSave(api.rules.remove, [keys.rules])
  const text = describeRule(rule, nameOf)
  const dates = ruleDates(rule)
  const weight = WEIGHTS.find((w) => w.value === (rule.weight ?? 10))
  return (
    <li className={s.ruleRow}>
      <span className={s.ruleText}>{text}</span>
      <span className={s.ruleMeta}>
        {isHard(rule) ? (
          <Badge tone="accent">Must</Badge>
        ) : (
          <Badge>Wish{weight && weight.value !== 10 ? `: ${weight.label.toLowerCase()}` : ''}</Badge>
        )}
        {dates && <span className={s.small}>{dates}</span>}
        {rule.request && <span className={s.small}>change request, made on the Week page</span>}
      </span>
      <span className={s.actions}>
        {onEdit && (
          <Button variant="ghost" aria-label={`Edit ${text}`} onClick={onEdit}>
            Edit
          </Button>
        )}
        <Button
          variant="ghost"
          aria-label={`Remove ${text}`}
          disabled={remove.isPending}
          onClick={() => remove.mutate(rule.id)}
        >
          Remove
        </Button>
      </span>
      {remove.error && <Notice tone="error">{errorMessage(remove.error)}</Notice>}
    </li>
  )
}

function RuleForm({
  employee,
  employees,
  rule,
  onDone,
}: {
  employee: Employee
  employees: Employee[]
  rule?: Rule
  onDone: () => void
}) {
  const [type, setType] = useState<RuleType>(rule?.type ?? 'FAMILY_ONLY')
  const [params, setParams] = useState<Record<string, unknown>>(
    rule?.params ?? defaultParams('FAMILY_ONLY'),
  )
  const [hard, setHard] = useState(rule ? isHard(rule) : hardByDefaultFor('FAMILY_ONLY'))
  const [weight, setWeight] = useState(rule?.weight ?? 10)
  const [from, setFrom] = useState(rule?.from ?? '')
  const [to, setTo] = useState(rule?.to ?? '')
  const create = useSave(api.rules.create, [keys.rules])
  const update = useSave(api.rules.put, [keys.rules])
  const save = rule ? update : create
  const errors = fieldErrors(save.error)
  const kind = kindOf(type)
  const isDate = type === 'UNAVAILABLE_DATE'
  const set = (patch: Record<string, unknown>) => setParams({ ...params, ...patch })

  const problem = (() => {
    if (isDate && !from) return 'Pick the first day'
    if (from && to && to < from) return 'The last day is before the first'
    if (type === 'ALLOWED_SHIFTS' && !(params.shifts as string[]).length) return 'Pick at least one shift'
    if (type === 'NEVER_WEEKDAY' && !(params.weekdays as number[]).length) return 'Pick at least one day'
    if ((type === 'NOT_WITH' || type === 'ALWAYS_WITH') && !params.otherEmployeeId) return 'Pick a trainer'
    return null
  })()
  const [tried, setTried] = useState(false)

  return (
    <form
      className={s.form}
      aria-label={rule ? `Edit ${describeRule(rule)}` : 'New limitation'}
      onSubmit={(e) => {
        e.preventDefault()
        setTried(true)
        if (problem) return
        const body: New<Rule> = {
          employeeId: employee.id,
          type,
          params,
          from: from || null,
          to: to || null,
          hard: hard === hardByDefaultFor(type) ? null : hard,
          weight,
        }
        if (rule) update.mutate({ ...body, id: rule.id }, { onSuccess: onDone })
        else create.mutate(body, { onSuccess: onDone })
      }}
    >
      <SelectField
        label="Limitation"
        hint={kind?.hint}
        value={type}
        disabled={Boolean(rule)}
        onChange={(e) => {
          const next = e.target.value as RuleType
          setType(next)
          setParams(defaultParams(next))
          setHard(hardByDefaultFor(next))
          setTried(false)
        }}
      >
        {RULE_GROUPS.map((group) => (
          <optgroup key={group} label={group}>
            {RULE_KINDS.filter((k) => k.group === group).map((k) => (
              <option key={k.type} value={k.type}>
                {k.label}
              </option>
            ))}
          </optgroup>
        ))}
      </SelectField>

      <RuleParams type={type} params={params} set={set} employee={employee} employees={employees} />

      <FormRow>
        <TextField
          label={isDate ? 'First day' : 'Only from (optional)'}
          type="date"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
        />
        <TextField
          label={isDate ? 'Last day (optional)' : 'Until (optional)'}
          type="date"
          value={to}
          min={from || undefined}
          onChange={(e) => setTo(e.target.value)}
        />
      </FormRow>

      {!isDate && (
        <FormRow>
          <Toggle
            label="Must"
            hint={hard ? 'The planner never breaks it.' : 'A wish: kept when the week allows it.'}
            checked={hard}
            onChange={setHard}
          />
          {!hard && (
            <SelectField
              label="How much it matters"
              value={weight}
              onChange={(e) => setWeight(Number(e.target.value))}
            >
              {(WEIGHTS.some((w) => w.value === weight)
                ? WEIGHTS
                : [...WEIGHTS, { value: weight, label: `Custom (${weight})` }]
              ).map((w) => (
                <option key={w.value} value={w.value}>
                  {w.label}
                </option>
              ))}
            </SelectField>
          )}
        </FormRow>
      )}

      {tried && problem && <Notice tone="error">{problem}</Notice>}
      {save.error && (
        <Notice tone="error">{errors._ ?? errorMessage(save.error)}</Notice>
      )}
      <FormActions>
        <Button type="submit" disabled={save.isPending}>
          {rule ? 'Save' : 'Add'}
        </Button>
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </FormActions>
    </form>
  )
}

function FamilySelect({ value, onChange, label }: { value: unknown; onChange: (v: string) => void; label: string }) {
  return (
    <SelectField label={label} value={String(value)} onChange={(e) => onChange(e.target.value)}>
      <option value="morning">Mornings (start before 12:00)</option>
      <option value="night">Nights (start 12:00 or later)</option>
    </SelectField>
  )
}

function RuleParams({
  type,
  params,
  set,
  employee,
  employees,
}: {
  type: RuleType
  params: Record<string, unknown>
  set: (patch: Record<string, unknown>) => void
  employee: Employee
  employees: Employee[]
}) {
  const shiftTypes = useShiftTypes()
  switch (type) {
    case 'FAMILY_ONLY':
      return <FamilySelect label="Only" value={params.family} onChange={(family) => set({ family })} />
    case 'PREFER_FAMILY':
      return <FamilySelect label="Prefers" value={params.family} onChange={(family) => set({ family })} />
    case 'AVOID_FAMILY':
      return <FamilySelect label="Avoid" value={params.family} onChange={(family) => set({ family })} />
    case 'EARLIEST_START':
      return <TimeField label="Earliest start" value={String(params.time)} onChange={(time) => set({ time })} />
    case 'LATEST_END':
      return <TimeField label="Latest end" value={String(params.time)} onChange={(time) => set({ time })} />
    case 'NEVER_WEEKDAY':
      return (
        <WeekdayPicker
          label="Never on"
          days={[0, 1, 2, 3, 4, 5]}
          value={(params.weekdays as number[]) ?? []}
          onChange={(weekdays) => set({ weekdays })}
        />
      )
    case 'FIXED_DAY_OFF':
      return (
        <SelectField
          label="Day off"
          value={Number(params.weekday)}
          onChange={(e) => set({ weekday: Number(e.target.value) })}
        >
          {WEEKDAYS_LONG.slice(0, 6).map((day, i) => (
            <option key={day} value={i}>
              {day}
            </option>
          ))}
        </SelectField>
      )
    case 'UNAVAILABLE_DATE':
      return (
        <Toggle
          label="Away, but counts as a worked day"
          hint="For example lent to another branch. Off: a normal day off for this request."
          checked={Boolean(params.away)}
          onChange={(away) => set({ away })}
        />
      )
    case 'MAX_SATURDAYS_MONTH':
      return (
        <StepperField
          label="Saturdays a month, at most"
          value={Number(params.max)}
          max={5}
          onChange={(max) => set({ max })}
        />
      )
    case 'MAX_NIGHTS_WEEK':
      return (
        <StepperField
          label="Night shifts a week, at most"
          value={Number(params.max)}
          max={6}
          onChange={(max) => set({ max })}
        />
      )
    case 'ALLOWED_SHIFTS': {
      const chosen = (params.shifts as string[]) ?? []
      const options = [
        ...new Set(
          (shiftTypes.data ?? [])
            .filter((t) => shiftHours(t) === employee.contractHours)
            .map((t) => `${t.start}-${t.end}`),
        ),
        ...chosen,
      ]
      const unique = [...new Set(options)].sort()
      return (
        <fieldset className={`${f.field} ${f.plain}`}>
          <legend className={f.label}>Only these shifts</legend>
          {!shiftTypes.data ? (
            <QueryState isPending={!shiftTypes.error} error={shiftTypes.error} />
          ) : unique.length === 0 ? (
            <p className={s.small}>No {employee.contractHours}h shift types yet: add them under Shifts & staffing.</p>
          ) : (
            <div className={f.chips}>
              {unique.map((shift) => (
                <label key={shift} className={f.chip}>
                  <input
                    type="checkbox"
                    checked={chosen.includes(shift)}
                    onChange={(e) =>
                      set({
                        shifts: e.target.checked
                          ? [...chosen, shift].sort()
                          : chosen.filter((x) => x !== shift),
                      })
                    }
                  />
                  <span>{shift.replace('-', '–')}</span>
                </label>
              ))}
            </div>
          )}
          <span className={s.small}>Only {employee.contractHours}h shifts are listed: they match the contract.</span>
        </fieldset>
      )
    }
    case 'NOT_WITH':
    case 'ALWAYS_WITH':
      return (
        <SelectField
          label={type === 'NOT_WITH' ? 'Not with' : 'Together with'}
          value={String(params.otherEmployeeId ?? '')}
          onChange={(e) => set({ otherEmployeeId: e.target.value })}
        >
          <option value="">Choose a trainer…</option>
          {employees
            .filter((e) => e.id !== employee.id)
            .sort((a, b) => a.name.localeCompare(b.name, 'el'))
            .map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
        </SelectField>
      )
    case 'PINNED_ASSIGNMENT':
      return null
  }
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1)
