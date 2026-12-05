import type { ReactNode } from 'react'
import s from './roster.module.css'

/** Big radio choices: a title and one line saying what happens. */
export function Choices<T extends string>({
  legend,
  name,
  value,
  onChange,
  options,
}: {
  legend: string
  name: string
  value: T
  onChange: (value: T) => void
  options: { id: T; title: ReactNode; hint: ReactNode; disabled?: boolean }[]
}) {
  return (
    <fieldset className={s.choices}>
      <legend>{legend}</legend>
      {options.map((o) => (
        <label
          key={o.id}
          className={[s.choice, value === o.id && s.chosen, o.disabled && s.disabled]
            .filter(Boolean)
            .join(' ')}
        >
          <input
            type="radio"
            name={name}
            value={o.id}
            checked={value === o.id}
            disabled={o.disabled}
            onChange={() => onChange(o.id)}
          />
          <span>
            <strong>{o.title}</strong>
            <span className={s.choiceHint}>{o.hint}</span>
          </span>
        </label>
      ))}
    </fieldset>
  )
}
