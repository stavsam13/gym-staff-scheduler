import { useEffect, useState } from 'react'
import type { Assignment } from '../../api/types.gen'
import { differenceKeys, differencesFromLastWeek } from '../../lib/lastWeek'
import { shortDate, WEEKDAYS } from '../../lib/format'
import { weekdayOf } from '../../lib/leave'
import { addDays, shiftLabel } from '../../lib/roster'
import { Button, Notice } from '../../ui'
import { LastWeekPanel } from './LastWeekPanel'
import { bestSlot } from '../../lib/cover'
import { useTip } from '../../lib/useTip'
import { ChangesPanel } from './ChangesPanel'
import { CoverPanel, type CoverQuestion } from './CoverPanel'
import { useDiff, type Compare } from './useDiff'
import { DayCoverage } from './DayCoverage'
import { cellKey, dropMessage, dropProblems, useDropTargets, type DragSource } from './drag'
import { EditBar } from './EditBar'
import type { RosterData } from './plan'
import { PlanWarnings } from './PlanWarnings'
import { RosterGrid } from './RosterGrid'
import type { PlanEditor } from './usePlanEditor'
import s from './roster.module.css'

/**
 * The grid with everything around it, for the Month and the Week view: the editor
 * (click a cell), unsaved changes, what changed in a version, warnings and the day's
 * hour-by-hour breakdown.
 */
export function PlanWorkspace({
  month,
  caption,
  dates,
  data,
  today,
  editor,
  selectedDay,
  onSelectDay,
  compare,
  onCompare,
  lastWeek,
  onLastWeek,
  onRequest,
  onOpenCell,
  initialCell = null,
}: {
  month: string
  caption: string
  dates: string[]
  data: RosterData
  today: string
  editor: PlanEditor
  selectedDay: string | null
  onSelectDay: (date: string | null) => void
  compare: Compare | null
  onCompare: (compare: Compare | null) => void
  /** Show how this week differs from the week before (Week view, FR-22a); ``monday`` is
   * the week before's. */
  lastWeek?: { monday: string; shifts: Assignment[] | undefined; open: boolean }
  onLastWeek?: (open: boolean) => void
  /** Add a change request for a person and day (FR-22b). */
  onRequest?: (cell: { employeeId: string; date: string }) => void
  /** Read-only grid (Month): a click opens the cell on its week instead of editing here. */
  onOpenCell?: (cell: { employeeId: string; date: string }) => void
  /** Open the editor on this cell (from a click on the Month). */
  initialCell?: { employeeId: string; date: string } | null
}) {
  const [cell, setCell] = useState(initialCell)
  const [cover, setCover] = useState<CoverQuestion | null>(null)
  const [used, setUsed] = useState<string | null>(null)
  const [moving, setMoving] = useState<DragSource | null>(null)
  // why the last drop didn't happen
  const [dropNote, setDropNote] = useState<string | null>(null)
  const drops = useDropTargets(month, moving, dates, editor.assignments)
  const [showTip, dismissTip] = useTip('drag')
  const hasShifts = editor.assignments.some((a) => dates.includes(a.date))
  const names = new Map(data.employees.map((e) => [e.id, e.name]))
  const coverOpen = cover && dates.includes(cover.date) ? cover : null
  const { plan } = data
  const diff = useDiff(month, compare)
  const vsLastWeek =
    lastWeek?.open && lastWeek.shifts && !editor.dirty
      ? differencesFromLastWeek(editor.assignments, lastWeek.shifts, addDays(lastWeek.monday, 7))
      : null
  const highlighted = editor.dirty
    ? editor.changed
    : vsLastWeek
      ? differenceKeys(vsLastWeek)
      : new Set((diff.data?.changes ?? []).map((c) => `${c.employeeId} ${c.date}`))
  const shown: RosterData = {
    ...data,
    plan: {
      ...plan,
      assignments: editor.assignments,
      result: { ...plan.result, violations: editor.violations ?? plan.result?.violations ?? [] },
    },
  }
  // a week job's diff is the whole new week: last week is the useful comparison then
  const canCompareVersion = !compare && plan.basedOn != null && !plan.weeks?.length
  const canCompareLastWeek =
    Boolean(lastWeek && !lastWeek.open && lastWeek.shifts?.length) &&
    editor.assignments.some((a) => dates.includes(a.date))
  const startMoving = (employeeId: string, date: string, mode: DragSource['mode']) => {
    setCell(null)
    setUsed(null)
    setDropNote(null)
    setMoving({ employeeId, date, mode })
  }
  const stopMoving = () => {
    setMoving(null)
    setDropNote(null)
  }
  const dropOn = async (employeeId: string, date: string) => {
    const from = moving
    if (!from) return
    let targets = drops.targets
    if (!targets) {
      try {
        targets = await drops.fetch(from)
      } catch {
        setDropNote('Couldn’t check that cell. Try again.')
        setMoving({ ...from, mode: 'pick' })
        return
      }
    }
    const t = targets.get(cellKey(employeeId, date))
    if (!t || t.status === 'invalid') {
      const why = t ? dropProblems(t).join('; ') : 'swaps stay within one week'
      setDropNote(`Not possible: ${why}.`)
      // keep the shift picked up, so the note shows and another cell can be tapped
      setMoving({ ...from, mode: 'pick' })
      return
    }
    editor.applyDrop(from.employeeId, from.date, t, t.changes ?? [])
    setMoving(null)
    setDropNote(null)
    setUsed(dropMessage(from, t, names))
  }
  // Escape stops picking a cell
  useEffect(() => {
    if (moving?.mode !== 'pick') return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMoving(null)
        setDropNote(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [moving])
  const movingShift =
    moving &&
    editor.assignments.find((a) => a.employeeId === moving.employeeId && a.date === moving.date)
  const movingBar = moving &&
    movingShift && {
      title: `Moving ${names.get(moving.employeeId)}’s shift, ${WEEKDAYS[weekdayOf(moving.date)]} ${shortDate(moving.date)} ${shiftLabel(movingShift.start, movingShift.end)}`,
      hint: (
        <>
          {drops.error ? (
            'Couldn’t check who can take it.'
          ) : !drops.targets ? (
            'Checking who can take it…'
          ) : (
            <>
              <span className={`${s.dropKey} ${s.dropOk}`} />
              works
              <span className={`${s.dropKey} ${s.dropCost}`} />
              works, with a catch
              <span className={`${s.dropKey} ${s.dropNo}`} />
              not possible
              {' · '}
              {moving.mode === 'pick'
                ? 'Tap a green cell: a free day takes the shift, a shift swaps.'
                : 'Drop it on a green cell: a free day takes the shift, a shift swaps.'}
            </>
          )}
          {dropNote && (
            <>
              <br />
              <span className={s.dropProblem}>{dropNote}</span>
            </>
          )}
        </>
      ),
      onCancel: moving.mode === 'pick' ? stopMoving : undefined,
    }
  const findCover = (date: string) => {
    const slot = bestSlot(date, data, editor.assignments)
    setCell(null)
    setUsed(null)
    setCover({ date, shift: slot && `${slot.start}-${slot.end}` })
  }
  const open = (employeeId: string, date: string) => {
    if (onOpenCell) return onOpenCell({ employeeId, date })
    setCell({ employeeId, date })
    document.querySelector(`.${s.editBar}`)?.scrollIntoView?.({ block: 'nearest' })
  }

  return (
    <>
      <EditBar
        cell={cell}
        data={data}
        editor={editor}
        onCloseCell={() => setCell(null)}
        onCover={(c) => (setCell(null), setUsed(null), setCover(c))}
        onMove={(c) => startMoving(c.employeeId, c.date, 'pick')}
        moving={movingBar || null}
        onRequest={onRequest && ((c) => (setCell(null), onRequest(c)))}
        onSave={async () => {
          const saved = await editor.save()
          if (saved) {
            setCell(null)
            if (plan.version === 0) return
            onCompare({
              from: plan.version,
              to: saved.version,
              title: `Saved as version ${saved.version}: what changed`,
            })
          }
        }}
      />
      {used && editor.dirty && !coverOpen && (
        <Notice tone="success" title={used}>
          It’s in the plan as an unsaved change: save it to keep it.{' '}
          {editor.canUndo && (
            <Button variant="ghost" onClick={() => (editor.undo(), setUsed(null))}>
              Undo
            </Button>
          )}
        </Notice>
      )}
      {coverOpen && (
        <CoverPanel
          key={`${coverOpen.date} ${coverOpen.employeeId ?? coverOpen.shift}`}
          month={month}
          question={coverOpen}
          data={data}
          editor={editor}
          onClose={() => setCover(null)}
          onUsed={(message) => (setCover(null), setUsed(message))}
        />
      )}
      {vsLastWeek && (
        <LastWeekPanel
          monday={addDays(lastWeek!.monday, 7)}
          assignments={editor.assignments}
          reference={lastWeek!.shifts!}
          employees={data.employees}
          onClose={() => onLastWeek?.(false)}
        />
      )}
      {compare && !editor.dirty && !vsLastWeek && (
        <ChangesPanel
          month={month}
          compare={compare}
          dates={dates}
          onClose={() => onCompare(null)}
        />
      )}
      {!editor.dirty && !vsLastWeek && (canCompareLastWeek || canCompareVersion) && (
        <div className={s.gridTools}>
          {canCompareLastWeek && (
            <Button variant="ghost" onClick={() => (onCompare(null), onLastWeek?.(true))}>
              Compare with last week
            </Button>
          )}
          {canCompareVersion && (
            <Button
              variant="ghost"
              onClick={() => onCompare({ from: plan.basedOn!, to: plan.version })}
            >
              What changed in version {plan.version}
            </Button>
          )}
        </div>
      )}
      {showTip && !onOpenCell && hasShifts && !moving && !cell && !editor.dirty && (
        <p className={s.tip}>
          <strong>Tip:</strong> drag a shift onto another trainer to swap it or hand it over. Green
          cells work. On a phone, tap the shift and choose “Swap or cover”.{' '}
          <Button variant="ghost" onClick={dismissTip}>
            Got it
          </Button>
        </p>
      )}
      <RosterGrid
        caption={caption}
        dates={dates}
        data={shown}
        today={today}
        selectedDay={selectedDay}
        onSelectDay={onSelectDay}
        activeCell={cell && `${cell.employeeId} ${cell.date}`}
        onCellClick={(employeeId, date) =>
          moving
            ? moving.employeeId === employeeId && moving.date === date
              ? stopMoving()
              : void dropOn(employeeId, date)
            : cell?.employeeId === employeeId && cell.date === date
              ? setCell(null)
              : open(employeeId, date)
        }
        changed={highlighted}
        drop={
          onOpenCell
            ? undefined
            : {
                source: moving,
                targets: drops.targets,
                onStart: (employeeId, date) => startMoving(employeeId, date, 'drag'),
                onDrop: (employeeId, date) => void dropOn(employeeId, date),
                // a drag that ends without a drop stops; a missed drop keeps its message
                onEnd: () => setMoving((m) => (m?.mode === 'drag' ? null : m)),
              }
        }
        weekLinks={Boolean(onOpenCell)}
      />
      {selectedDay && (
        <DayCoverage
          date={selectedDay}
          data={shown}
          onClose={() => onSelectDay(null)}
          onFindCover={onOpenCell ? undefined : () => findCover(selectedDay)}
        />
      )}
      <PlanWarnings
        dates={dates}
        data={data}
        assignments={editor.assignments}
        violations={editor.violations}
        onShowCell={open}
        onShowDay={(date) => onSelectDay(date)}
        onFindCover={onOpenCell ? undefined : findCover}
        edited={editor.dirty}
      />
    </>
  )
}
