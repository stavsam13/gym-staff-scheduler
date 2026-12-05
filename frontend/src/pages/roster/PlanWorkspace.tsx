import { useState } from 'react'
import { Button } from '../../ui'
import { ChangesPanel } from './ChangesPanel'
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
}) {
  const [cell, setCell] = useState<{ employeeId: string; date: string } | null>(null)
  const { plan } = data
  const diff = useDiff(month, compare)
  const highlighted = editor.dirty
    ? editor.changed
    : new Set((diff.data?.changes ?? []).map((c) => `${c.employeeId} ${c.date}`))
  const shown: RosterData = {
    ...data,
    plan: {
      ...plan,
      assignments: editor.assignments,
      result: { ...plan.result, violations: editor.violations ?? plan.result?.violations ?? [] },
    },
  }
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
        onSave={async () => {
          const saved = await editor.save()
          if (saved) {
            setCell(null)
            onCompare({
              from: plan.version,
              to: saved.version,
              title: `Saved as version ${saved.version}: what changed`,
            })
          }
        }}
      />
      {compare && !editor.dirty && (
        <ChangesPanel
          month={month}
          compare={compare}
          dates={dates}
          onClose={() => onCompare(null)}
        />
      )}
      {!compare && !editor.dirty && plan.basedOn != null && (
        <div className={s.gridTools}>
          <Button
            variant="ghost"
            onClick={() => onCompare({ from: plan.basedOn!, to: plan.version })}
          >
            What changed in version {plan.version}
          </Button>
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
        <DayCoverage date={selectedDay} data={shown} onClose={() => onSelectDay(null)} />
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
