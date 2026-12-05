import { useState, type ClipboardEvent } from 'react'
import { api } from '../../api/endpoints'
import { errorMessage, keys, useSave } from '../../api/queries'
import type { Employee } from '../../api/types.gen'
import { parseList, rowProblem, type QuickRow } from '../../lib/quickAdd'
import { Button, Notice } from '../../ui'
import { FormActions } from '../../ui/forms'
import s from './employees.module.css'

const HOURS = [8, 7, 6]
const blank = (hours: number): QuickRow => ({ name: '', contractHours: hours })

/** FR-30: many trainers at once. Pasting a list (one name per line) fills the rows. */
export function QuickAdd({ existing, onClose }: { existing: Employee[]; onClose: () => void }) {
  const [rows, setRows] = useState<QuickRow[]>(() => [blank(8), blank(8), blank(8)])
  const [result, setResult] = useState<string | null>(null)
  const save = useSave(api.employees.bulk, [keys.employees])

  const problems = rows.map((row, i) => rowProblem(row, i, rows, existing))
  const toAdd = rows.filter((row, i) => row.name.trim() && !problems[i])
  const update = (i: number, patch: Partial<QuickRow>) =>
    setRows(rows.map((row, j) => (j === i ? { ...row, ...patch } : row)))

  function onPaste(i: number, e: ClipboardEvent<HTMLInputElement>) {
    const text = e.clipboardData.getData('text')
    if (!/\r?\n/.test(text.trim())) return // one name: let the input take it
    e.preventDefault()
    const pasted = parseList(text, rows[i].contractHours)
    const before = rows.slice(0, i)
    const after = rows.slice(i + 1).filter((row) => row.name.trim())
    setRows([...before, ...pasted, ...after, blank(pasted.at(-1)?.contractHours ?? 8)])
  }

  return (
    <form
      className={s.form}
      aria-label="Quick-add trainers"
      onSubmit={(e) => {
        e.preventDefault()
        if (!toAdd.length) return
        const skipped = rows.filter((row) => row.name.trim()).length - toAdd.length
        save.mutate(
          toAdd.map((row) => ({ name: row.name.trim(), contractHours: row.contractHours })),
          {
            onSuccess: (created) => {
              const extra = skipped ? `, skipped ${skipped} already in the list` : ''
              setResult(`Added ${created.length} trainer${created.length === 1 ? '' : 's'}${extra}.`)
              setRows([blank(8), blank(8), blank(8)])
            },
          },
        )
      }}
    >
      <div>
        <h2>Quick-add trainers</h2>
        <p className={s.dim}>
          Type a name and hours a day per row, or paste a list (one name per line, from Excel or
          your notes). “Maria 7” sets 7 hours. Everyone works 5 days a week; you can change
          details and add limitations afterwards.
        </p>
      </div>
      <ul className={s.quickRows}>
        {rows.map((row, i) => (
          <li key={i} className={s.quickRow}>
            <input
              aria-label={`Name ${i + 1}`}
              placeholder={i === 0 ? 'Name, or paste a list' : 'Name'}
              value={row.name}
              maxLength={80}
              onChange={(e) => update(i, { name: e.target.value })}
              onPaste={(e) => onPaste(i, e)}
            />
            <select
              aria-label={`Hours a day ${i + 1}`}
              value={row.contractHours}
              onChange={(e) => update(i, { contractHours: Number(e.target.value) })}
            >
              {(HOURS.includes(row.contractHours) ? HOURS : [...HOURS, row.contractHours]).map((h) => (
                <option key={h} value={h}>
                  {h}h
                </option>
              ))}
            </select>
            <span className={s.skip}>{problems[i] ?? ''}</span>
            <button
              type="button"
              className={s.remove}
              aria-label={`Remove row ${i + 1}`}
              onClick={() => setRows(rows.length > 1 ? rows.filter((_, j) => j !== i) : [blank(8)])}
            >
              ×
            </button>
          </li>
        ))}
      </ul>
      <div>
        <Button variant="ghost" onClick={() => setRows([...rows, blank(rows.at(-1)?.contractHours ?? 8)])}>
          + Add row
        </Button>
      </div>
      {save.error && <Notice tone="error">{errorMessage(save.error)}</Notice>}
      {result && <Notice tone="success">{result}</Notice>}
      <FormActions>
        <Button type="submit" disabled={!toAdd.length || save.isPending}>
          {toAdd.length ? `Add ${toAdd.length} trainer${toAdd.length === 1 ? '' : 's'}` : 'Add trainers'}
        </Button>
        <Button variant="ghost" onClick={onClose}>
          Done
        </Button>
      </FormActions>
    </form>
  )
}
