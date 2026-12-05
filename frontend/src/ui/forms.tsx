import {
  useId,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react'
import { WEEKDAYS } from '../lib/format'
import s from './forms.module.css'

interface FieldProps {
  label: string
  hint?: ReactNode
  error?: string
}

/** Label + control + hint/error, wired up for screen readers. */
function Field({
  label,
  hint,
  error,
  children,
}: FieldProps & { children: (ids: { id: string; describedBy?: string }) => ReactNode }) {
  const id = useId()
  const hintId = `${id}-hint`
  const errorId = `${id}-error`
  const describedBy = [hint && hintId, error && errorId].filter(Boolean).join(' ') || undefined
  return (
    <div className={s.field}>
      <label htmlFor={id} className={s.label}>
        {label}
      </label>
      {children({ id, describedBy })}
      {hint && (
        <span id={hintId} className={s.hint}>
          {hint}
        </span>
      )}
      {error && (
        <span id={errorId} className={s.error}>
          {error}
        </span>
      )}
    </div>
  )
}

export function TextField({
  label,
  hint,
  error,
  ...props
}: FieldProps & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <Field label={label} hint={hint} error={error}>
      {({ id, describedBy }) => (
        <input
          id={id}
          className={s.input}
          aria-describedby={describedBy}
          aria-invalid={error ? true : undefined}
          {...props}
        />
      )}
    </Field>
  )
}

export function TextAreaField({
  label,
  hint,
  error,
  ...props
}: FieldProps & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <Field label={label} hint={hint} error={error}>
      {({ id, describedBy }) => (
        <textarea
          id={id}
          className={`${s.input} ${s.textarea}`}
          aria-describedby={describedBy}
          aria-invalid={error ? true : undefined}
          {...props}
        />
      )}
    </Field>
  )
}

export function SelectField({
  label,
  hint,
  error,
  children,
  ...props
}: FieldProps & SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <Field label={label} hint={hint} error={error}>
      {({ id, describedBy }) => (
        <select
          id={id}
          className={s.input}
          aria-describedby={describedBy}
          aria-invalid={error ? true : undefined}
          {...props}
        >
          {children}
        </select>
      )}
    </Field>
  )
}

/** A whole number with − / + buttons (big enough to tap on a phone). */
export function Stepper({
  label,
  value,
  onChange,
  min = 0,
  max = 99,
}: {
  label: string
  value: number
  onChange: (value: number) => void
  min?: number
  max?: number
}) {
  const clamp = (n: number) => Math.min(max, Math.max(min, n))
  return (
    <span className={s.stepper}>
      <button
        type="button"
        aria-label={`Fewer: ${label}`}
        disabled={value <= min}
        onClick={() => onChange(clamp(value - 1))}
      >
        −
      </button>
      <input
        type="number"
        inputMode="numeric"
        aria-label={label}
        value={value}
        min={min}
        max={max}
        onChange={(e) => {
          const n = Number.parseInt(e.target.value, 10)
          if (!Number.isNaN(n)) onChange(clamp(n))
        }}
      />
      <button
        type="button"
        aria-label={`More: ${label}`}
        disabled={value >= max}
        onClick={() => onChange(clamp(value + 1))}
      >
        +
      </button>
    </span>
  )
}

export function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string
  hint?: ReactNode
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <label className={s.toggle}>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className={s.toggleText}>
        <span className={s.label}>{label}</span>
        {hint && <span className={s.hint}>{hint}</span>}
      </span>
    </label>
  )
}

/** Mon–Sun as toggle chips; values are 0 (Mon) to 6 (Sun). */
export function WeekdayPicker({
  label,
  value,
  onChange,
  error,
  days = [0, 1, 2, 3, 4, 5, 6],
}: {
  label: string
  value: number[]
  onChange: (days: number[]) => void
  error?: string
  days?: number[]
}) {
  return (
    <fieldset className={`${s.field} ${s.plain}`}>
      <legend className={s.label}>{label}</legend>
      <div className={s.chips}>
        {days.map((day) => (
          <label key={day} className={s.chip}>
            <input
              type="checkbox"
              checked={value.includes(day)}
              onChange={(e) =>
                onChange(
                  e.target.checked
                    ? [...value, day].sort((a, b) => a - b)
                    : value.filter((d) => d !== day),
                )
              }
            />
            <span>{WEEKDAYS[day]}</span>
          </label>
        ))}
      </div>
      {error && <span className={s.error}>{error}</span>}
    </fieldset>
  )
}

export function Tabs<T extends string>({
  label,
  tabs,
  value,
  onChange,
}: {
  label: string
  tabs: { id: T; label: string }[]
  value: T
  onChange: (id: T) => void
}) {
  return (
    <div className={s.tabs} role="tablist" aria-label={label}>
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          id={`tab-${tab.id}`}
          aria-selected={tab.id === value}
          aria-controls={`panel-${tab.id}`}
          className={s.tab}
          onClick={() => onChange(tab.id)}
        >
          {tab.label}
        </button>
      ))}
    </div>
  )
}

export function FormRow({ children }: { children: ReactNode }) {
  return <div className={s.row}>{children}</div>
}

export function FormActions({ children }: { children: ReactNode }) {
  return <div className={s.formActions}>{children}</div>
}

export function Fieldset({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className={s.fieldset}>
      <legend>{legend}</legend>
      {children}
    </fieldset>
  )
}

/** Times every 30 minutes, always shown as 24h (a time input follows the OS locale). */
const TIMES = Array.from({ length: 49 }, (_, i) => {
  const h = Math.floor(i / 2)
  return `${String(h).padStart(2, '0')}:${i % 2 ? '30' : '00'}`
})

export function TimeField({
  label,
  value,
  onChange,
  hint,
  error,
}: FieldProps & { value: string; onChange: (value: string) => void }) {
  const options = TIMES.includes(value) ? TIMES : [...TIMES, value].sort()
  return (
    <SelectField
      label={label}
      hint={hint}
      error={error}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      {options.map((t) => (
        <option key={t} value={t}>
          {t}
        </option>
      ))}
    </SelectField>
  )
}

/** A labelled − / + number field. */
export function StepperField({
  label,
  hint,
  ...props
}: { label: string; hint?: ReactNode } & Parameters<typeof Stepper>[0]) {
  return (
    <div className={s.field}>
      <span className={s.label}>{label}</span>
      <div>
        <Stepper label={label} {...props} />
      </div>
      {hint && <span className={s.hint}>{hint}</span>}
    </div>
  )
}
