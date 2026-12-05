import { useEffect, useRef, type ReactNode } from 'react'
import { errorMessage } from '../../api/queries'
import { ApiError } from '../../api/client'
import { shortDate, WEEKDAYS } from '../../lib/format'
import { leaveNoun, weekdayOf } from '../../lib/leave'
import { CELL, cellOf, hoursOf, shiftLabel } from '../../lib/roster'
import { Button, Notice } from '../../ui'
import { SelectField, Toggle } from '../../ui/forms'
import type { RosterData } from './plan'
import type { PlanEditor } from './usePlanEditor'
import s from './roster.module.css'

const OFF = ''
const value = (a: { start: string; end: string }) => `${a.start}-${a.end}`

/** One person's day: pick a shift or ΡΕΠΟ, and lock it (FR-23, FR-24). */
function CellEditor({
  employeeId,
  date,
  data,
  editor,
  onClose,
  onCover,
  onMove,
  onRequest,
}: {
  employeeId: string
  date: string
  data: RosterData
  editor: PlanEditor
  onClose: () => void
  onCover?: () => void
  onMove?: () => void
  onRequest?: () => void
}) {
  const employee = data.employees.find((e) => e.id === employeeId)!
  const shift = editor.assignments.find((a) => a.employeeId === employeeId && a.date === date)
  const underneath = cellOf(employeeId, date, [], data.leave, data.rules)
  const day = `${WEEKDAYS[weekdayOf(date)]} ${shortDate(date)}`
  const options = data.shiftTypes
    .filter((st) => st.weekdays.includes(weekdayOf(date)))
    .map((st) => ({ start: st.start, end: st.end }))
    .filter((st, i, all) => all.findIndex((o) => value(o) === value(st)) === i)
    .sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end))
  if (shift && !options.some((o) => value(o) === value(shift))) options.unshift(shift)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    box.current?.querySelector('select')?.focus()
  }, [])

  return (
    <div
      ref={box}
      className={s.cellEditor}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose()
      }}
    >
      <div className={s.cellTitle}>
        <strong>
          {employee.name} · {day}
        </strong>
        {underneath.kind === 'leave' && (
          <span className={s.cellNote}>
            On {leaveNoun(underneath.leave.type)} this day. Leave is changed on the Leave page.
          </span>
        )}
        {underneath.kind === 'away' && (
          <span className={s.cellNote}>Away this day (counts as worked).</span>
        )}
      </div>
      <SelectField
        label="Shift"
        value={shift ? value(shift) : OFF}
        onChange={(e) => {
          const [start, end] = e.target.value.split('-')
          editor.setShift(employeeId, date, e.target.value === OFF ? null : { start, end })
        }}
      >
        <option value={OFF}>
          {underneath.kind === 'off' ? `${CELL.off} (day off)` : 'No shift'}
        </option>
        {options.map((o) => {
          const hours = hoursOf(o)
          return (
            <option key={value(o)} value={value(o)}>
              {shiftLabel(o.start, o.end)} ({hours}h
              {hours !== employee.contractHours
                ? `, not ${employee.name}’s ${employee.contractHours}h`
                : ''}
              )
            </option>
          )
        })}
      </SelectField>
      {shift && (
        <Toggle
          label="Locked"
          hint="Generating and re-planning keep it."
          checked={Boolean(shift.locked)}
          onChange={(locked) => editor.setLocked(employeeId, date, locked)}
        />
      )}
      <span className={s.saveActions}>
        {shift && onMove && <Button onClick={onMove}>Swap or cover</Button>}
        {shift && onCover && (
          <Button variant="secondary" onClick={onCover}>
            Who can cover?
          </Button>
        )}
        {onRequest && (
          <Button variant="secondary" onClick={onRequest}>
            Add a change request
          </Button>
        )}
        <Button variant="secondary" onClick={onClose}>
          Done
        </Button>
      </span>
    </div>
  )
}

/**
 * Sticky above the grid while editing: the cell being changed, and the unsaved changes
 * with what the checker says about them. Saving is never blocked by warnings.
 */
export function EditBar({
  cell,
  data,
  editor,
  onCloseCell,
  onSave,
  onCover,
  onMove,
  onRequest,
  moving,
}: {
  cell: { employeeId: string; date: string } | null
  data: RosterData
  editor: PlanEditor
  onCloseCell: () => void
  onSave: () => void
  /** Open "Who can cover?" for the cell's shift (FR-21). */
  onCover?: (cell: { employeeId: string; date: string }) => void
  /** Add a change request for the cell's person and day (FR-22b). */
  onRequest?: (cell: { employeeId: string; date: string }) => void
  /** Pick the cell's shift up, to drop it on another cell by tapping. */
  onMove?: (cell: { employeeId: string; date: string }) => void
  /** A shift being moved: what to say, and how to stop. */
  moving?: { title: string; hint: ReactNode; onCancel?: () => void } | null
}) {
  if (!cell && !moving && !editor.dirty && !editor.error) return null
  const problems = (editor.violations ?? []).filter((v) => v.severity === 'hard').length
  const n = editor.changed.size
  const conflict = editor.error instanceof ApiError && editor.error.status === 409
  return (
    <div className={s.editBar} role="region" aria-label="Edit the plan" data-no-swipe>
      {moving && (
        <div className={s.dropBar}>
          <div>
            <strong>{moving.title}</strong>
            <p>{moving.hint}</p>
          </div>
          {moving.onCancel && (
            <Button variant="secondary" onClick={moving.onCancel}>
              Cancel
            </Button>
          )}
        </div>
      )}
      {cell && !moving && (
        <CellEditor
          key={`${cell.employeeId} ${cell.date}`}
          {...cell}
          data={data}
          editor={editor}
          onClose={onCloseCell}
          onCover={onCover && (() => onCover(cell))}
          onMove={onMove && (() => onMove(cell))}
          onRequest={onRequest && (() => onRequest(cell))}
        />
      )}
      {editor.dirty && (
        <div className={s.saveRow}>
          <span>
            <strong>
              {n} unsaved {n === 1 ? 'change' : 'changes'}
            </strong>
            {' · '}
            {editor.checking ? (
              'checking…'
            ) : editor.checkError ? (
              'couldn’t check the rules'
            ) : problems ? (
              <span className={s.problems}>
                the plan breaks {problems} {problems === 1 ? 'rule' : 'rules'}
              </span>
            ) : (
              'no rule broken'
            )}
          </span>
          <span className={s.saveActions}>
            <Button onClick={onSave} disabled={editor.saving}>
              {editor.saving ? 'Saving…' : `Save as version ${data.plan.version + 1}`}
            </Button>
            {editor.canUndo && (
              <Button variant="secondary" onClick={editor.undo} disabled={editor.saving}>
                Undo
              </Button>
            )}
            <Button variant="ghost" onClick={editor.discard} disabled={editor.saving}>
              Discard
            </Button>
          </span>
        </div>
      )}
      {editor.error !== null && (
        <Notice tone="error" title="Not saved.">
          {conflict
            ? 'A newer version was saved meanwhile. Discard your changes to see it, then make them again.'
            : errorMessage(editor.error)}
        </Notice>
      )}
    </div>
  )
}
