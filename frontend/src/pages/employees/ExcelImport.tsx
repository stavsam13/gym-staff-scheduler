import { useState, type DragEvent } from 'react'
import { api } from '../../api/endpoints'
import { errorMessage, keys, useSave } from '../../api/queries'
import type { ImportCommit, ImportPreview, ImportResult } from '../../api/types.gen'
import { shortDate, WEEKDAYS } from '../../lib/format'
import { weekdayOf } from '../../lib/leave'
import { Badge, Button, Notice } from '../../ui'
import { FormActions } from '../../ui/forms'
import f from '../../ui/forms.module.css'
import s from './employees.module.css'

const HOURS = [8, 7, 6]

interface Person {
  name: string
  contractHours: number
  include: boolean
}

/**
 * FR-31: upload one of the manager's weekly sheets, check what was found, then save only
 * what he confirms. The file is read once for the preview and never stored (FR-33).
 */
export function ExcelImport({
  onDone,
  onCancel,
}: {
  /** After saving: what was created. */
  onDone?: (result: ImportResult) => void
  onCancel?: () => void
}) {
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [result, setResult] = useState<ImportResult | null>(null)
  const read = useSave(api.setup.importExcel, [])
  const commit = useSave(api.setup.commitImport, [
    keys.employees,
    keys.leave,
    keys.rules,
    keys.history,
    keys.leaveBalance,
  ])

  if (result) return <ImportDone result={result} />
  if (preview)
    return (
      <PreviewForm
        preview={preview}
        saving={commit.isPending}
        error={commit.error}
        onBack={() => (setPreview(null), read.reset())}
        onConfirm={(body) =>
          commit.mutate(body, {
            onSuccess: (r) => {
              setResult(r)
              onDone?.(r)
            },
          })
        }
      />
    )
  return (
    <FilePicker
      busy={read.isPending}
      error={read.error}
      onFile={(file) => read.mutate(file, { onSuccess: setPreview })}
      onCancel={onCancel}
    />
  )
}

function FilePicker({
  busy,
  error,
  onFile,
  onCancel,
}: {
  busy: boolean
  error: unknown
  onFile: (file: File) => void
  onCancel?: () => void
}) {
  const [over, setOver] = useState(false)
  const drop = (e: DragEvent) => {
    e.preventDefault()
    setOver(false)
    const file = e.dataTransfer.files[0]
    if (file) onFile(file)
  }
  return (
    <div className={s.form}>
      <div>
        <h2>Import from Excel</h2>
        <p className={s.dim}>
          Upload one of your weekly sheets, the way you make them today. You’ll see what was found
          before anything is saved.
        </p>
      </div>
      <label
        className={over ? `${s.dropZone} ${s.dropOver}` : s.dropZone}
        onDragOver={(e) => (e.preventDefault(), setOver(true))}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
      >
        <input
          type="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          aria-label="Your weekly Excel sheet"
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) onFile(file)
            e.target.value = ''
          }}
        />
        <strong>{busy ? 'Reading the sheet…' : 'Choose your Excel sheet'}</strong>
        <span className={s.small}>or drop it here · .xlsx, up to 1 MB</span>
      </label>
      {Boolean(error) && (
        <Notice tone="error" title="That sheet couldn’t be read">
          {errorMessage(error)} Try another week’s sheet, or add the trainers by hand.
        </Notice>
      )}
      <p className={s.small}>The file is only read to make the preview. It is never stored.</p>
      {onCancel && (
        <FormActions>
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        </FormActions>
      )}
    </div>
  )
}

function PreviewForm({
  preview,
  saving,
  error,
  onBack,
  onConfirm,
}: {
  preview: ImportPreview
  saving: boolean
  error: unknown
  onBack: () => void
  onConfirm: (body: ImportCommit) => void
}) {
  const [people, setPeople] = useState<Record<string, Person>>(() =>
    Object.fromEntries(
      preview.employees.map((e) => [
        e.key,
        { name: e.name, contractHours: e.contractHours ?? 8, include: true },
      ]),
    ),
  )
  const [history, setHistory] = useState(preview.historyWeek.length > 0)
  const [leave, setLeave] = useState(() => preview.leave.map(() => true))
  const [rules, setRules] = useState(() => preview.suggestedRules.map(() => false))
  const nameOf = (key: string) => people[key]?.name ?? key
  const included = (key: string) => people[key]?.include ?? false
  const set = (key: string, patch: Partial<Person>) =>
    setPeople((p) => ({ ...p, [key]: { ...p[key], ...patch } }))

  const fresh = preview.employees.filter((e) => included(e.key) && !e.existingId)
  const shifts = preview.historyWeek.filter((x) => included(x.employeeKey))
  const first = preview.dates[0]
  const last = preview.dates.at(-1)!
  const day = (d: string) => `${WEEKDAYS[weekdayOf(d)]} ${shortDate(d)}`
  const blankName = preview.employees.some((e) => included(e.key) && !people[e.key].name.trim())

  const body = (): ImportCommit => ({
    employees: preview.employees
      .filter((e) => included(e.key))
      .map((e) => ({
        key: e.key,
        name: people[e.key].name.trim(),
        contractHours: people[e.key].contractHours,
        existingId: e.existingId ?? null,
      })),
    historyWeek: history ? shifts : [],
    leave: preview.leave.filter((l, i) => leave[i] && included(l.employeeKey)),
    rules: preview.suggestedRules
      .filter((r, i) => rules[i] && included(r.employeeKey))
      .map((r) => ({ employeeKey: r.employeeKey, type: r.type, params: r.params })),
  })

  return (
    <form
      className={s.form}
      aria-label="Import preview"
      onSubmit={(e) => {
        e.preventDefault()
        if (!blankName) onConfirm(body())
      }}
    >
      <div>
        <h2>What we found</h2>
        <p className={s.dim}>
          The week of {shortDate(first)}–{shortDate(last)}: {preview.employees.length} trainers,{' '}
          {preview.historyWeek.length} shifts. Check it, fix anything that’s wrong, then save.
          Nothing is saved yet.
        </p>
      </div>

      <section className={s.importStep} aria-labelledby="imp-people">
        <h3 id="imp-people">1. Trainers</h3>
        <p className={s.small}>
          Hours a day are guessed from their usual shift. Untick anyone who shouldn’t be added.
        </p>
        <ul className={s.importPeople}>
          {preview.employees.map((e) => {
            const p = people[e.key]
            return (
              <li key={e.key} data-off={!p.include}>
                <input
                  type="checkbox"
                  checked={p.include}
                  aria-label={`Add ${p.name || 'this trainer'}`}
                  onChange={(ev) => set(e.key, { include: ev.target.checked })}
                />
                {e.existingId ? (
                  <span className={s.importName}>
                    {p.name} <Badge>Already in the app</Badge>
                  </span>
                ) : (
                  <input
                    className={f.input}
                    value={p.name}
                    aria-label={`Name of ${e.name}`}
                    disabled={!p.include}
                    onChange={(ev) => set(e.key, { name: ev.target.value })}
                  />
                )}
                <select
                  className={f.input}
                  aria-label={`Hours a day for ${p.name || e.name}`}
                  value={p.contractHours}
                  disabled={!p.include || Boolean(e.existingId)}
                  onChange={(ev) => set(e.key, { contractHours: Number(ev.target.value) })}
                >
                  {[...new Set([...HOURS, p.contractHours])].map((h) => (
                    <option key={h} value={h}>
                      {h}h a day
                    </option>
                  ))}
                </select>
                <span className={s.small}>
                  {e.shifts ?? 0} {e.shifts === 1 ? 'shift' : 'shifts'}
                </span>
              </li>
            )
          })}
        </ul>
        {blankName && <p className={s.error}>Every trainer you add needs a name.</p>}
      </section>

      {preview.historyWeek.length > 0 && (
        <section className={s.importStep} aria-labelledby="imp-week">
          <h3 id="imp-week">2. The week itself</h3>
          <label className={s.importCheck}>
            <input
              type="checkbox"
              checked={history}
              onChange={(e) => setHistory(e.target.checked)}
            />
            <span>
              Keep this week as history ({shifts.length} shifts)
              <span className={s.small}>
                {' '}
                So the first plan follows on from it: enough rest after Saturday night, and no more
                days in a row than allowed. It won’t be changed or published.
              </span>
            </span>
          </label>
        </section>
      )}

      {preview.leave.length > 0 && (
        <section className={s.importStep} aria-labelledby="imp-leave">
          <h3 id="imp-leave">3. Leave (ΑΔΕΙΑ)</h3>
          {preview.leave.map((l, i) => (
            <label key={`${l.employeeKey} ${l.start}`} className={s.importCheck}>
              <input
                type="checkbox"
                checked={leave[i] && included(l.employeeKey)}
                disabled={!included(l.employeeKey)}
                onChange={(e) => setLeave(leave.map((v, j) => (j === i ? e.target.checked : v)))}
              />
              <span>
                {nameOf(l.employeeKey)}:{' '}
                {l.start === l.end ? day(l.start) : `${day(l.start)} – ${day(l.end)}`}
              </span>
            </label>
          ))}
        </section>
      )}

      {preview.suggestedRules.length > 0 && (
        <section className={s.importStep} aria-labelledby="imp-rules">
          <h3 id="imp-rules">4. Limitations we noticed</h3>
          <p className={s.small}>
            This is based on one week only, so nothing is ticked. Tick only what you know is true.
          </p>
          {preview.suggestedRules.map((r, i) => (
            <label key={`${r.employeeKey} ${r.type}`} className={s.importCheck}>
              <input
                type="checkbox"
                checked={rules[i] && included(r.employeeKey)}
                disabled={!included(r.employeeKey)}
                onChange={(e) => setRules(rules.map((v, j) => (j === i ? e.target.checked : v)))}
              />
              <span>{r.message}</span>
            </label>
          ))}
        </section>
      )}

      {(preview.warnings.length > 0 || preview.skipped.length > 0) && (
        <section className={s.importStep} aria-labelledby="imp-notes">
          <h3 id="imp-notes">Good to know</h3>
          {preview.warnings.length > 0 && (
            <>
              <p className={s.small}>
                The sheet’s week breaks these rules. That’s fine for the past; the planner won’t
                repeat it.
              </p>
              <ul className={s.importList}>
                {preview.warnings.map((w, i) => (
                  <li key={i}>{w.message}</li>
                ))}
              </ul>
            </>
          )}
          {preview.skipped.length > 0 && (
            <details>
              <summary className={s.small}>
                {preview.skipped.length} {preview.skipped.length === 1 ? 'cell' : 'cells'} we
                couldn’t read
              </summary>
              <ul className={s.importList}>
                {preview.skipped.map((c) => (
                  <li key={c.cell}>
                    {c.cell}: {c.reason}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}

      {Boolean(error) && <Notice tone="error">{errorMessage(error)}</Notice>}
      <FormActions>
        <Button type="submit" disabled={saving || blankName || !body().employees.length}>
          {saving
            ? 'Saving…'
            : fresh.length
              ? `Add ${fresh.length} ${fresh.length === 1 ? 'trainer' : 'trainers'} and save`
              : 'Save'}
        </Button>
        <Button variant="ghost" onClick={onBack}>
          Choose another file
        </Button>
      </FormActions>
    </form>
  )
}

function ImportDone({ result }: { result: ImportResult }) {
  const parts = [
    result.created.length &&
      `added ${result.created.length} ${result.created.length === 1 ? 'trainer' : 'trainers'}`,
    result.matched.length && `matched ${result.matched.length} already in the app`,
    result.historyWeek &&
      `kept the week of ${shortDate(result.historyWeek.weekStart)} as history (${result.historyWeek.assignments.length} shifts)`,
    result.leave?.length && `${result.leave.length} leave`,
    result.rules?.length &&
      `${result.rules.length} ${result.rules.length === 1 ? 'limitation' : 'limitations'}`,
  ].filter(Boolean)
  const text = parts.join(', ')
  return (
    <Notice tone="success" title="Imported">
      {text.charAt(0).toUpperCase() + text.slice(1)}.
    </Notice>
  )
}
