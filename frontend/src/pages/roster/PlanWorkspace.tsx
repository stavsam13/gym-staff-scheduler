import { useState } from 'react'
import type { Assignment } from '../../api/types.gen'
import { differenceKeys, differencesFromLastWeek } from '../../lib/lastWeek'
import { addDays } from '../../lib/roster'
import { Button, Notice } from '../../ui'
import { LastWeekPanel } from './LastWeekPanel'
import { bestSlot } from '../../lib/cover'
import { ChangesPanel } from './ChangesPanel'
import { CoverPanel, type CoverQuestion } from './CoverPanel'
import { useDiff, type Compare } from './useDiff'
import { DayCoverage } from './DayCoverage'
import { EditBar } from './EditBar'
import type { RosterData } from './plan'
import { PlanWarnings } from './PlanWarnings'
import { RosterGrid, RosterLegend } from './RosterGrid'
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
}) {
  const [cell, setCell] = useState<{ employeeId: string; date: string } | null>(null)
  const [cover, setCover] = useState<CoverQuestion | null>(null)
  const [used, setUsed] = useState<string | null>(null)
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
  const open = (employeeId: string, date: string) => {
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
          It’s in the plan as an unsaved change: save it to keep it.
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
      <RosterGrid
        caption={caption}
        dates={dates}
        data={shown}
        today={today}
        selectedDay={selectedDay}
        onSelectDay={onSelectDay}
        activeCell={cell && `${cell.employeeId} ${cell.date}`}
        onCellClick={(employeeId, date) =>
          cell?.employeeId === employeeId && cell.date === date
            ? setCell(null)
            : open(employeeId, date)
        }
        changed={highlighted}
      />
      <RosterLegend />
      {selectedDay && (
        <DayCoverage
          date={selectedDay}
          data={shown}
          onClose={() => onSelectDay(null)}
          onFindCover={() => {
            const slot = bestSlot(selectedDay, data, editor.assignments)
            setCell(null)
            setUsed(null)
            setCover({ date: selectedDay, shift: slot && `${slot.start}-${slot.end}` })
          }}
        />
      )}
      <PlanWarnings
        dates={dates}
        data={data}
        assignments={editor.assignments}
        violations={editor.violations}
        onShowCell={open}
        onShowDay={(date) => onSelectDay(date)}
        edited={editor.dirty}
      />
    </>
  )
}
