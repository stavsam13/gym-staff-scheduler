import { useState } from 'react'
import type { Assignment } from '../../api/types.gen'
import { copyWeek } from '../../lib/lastWeek'
import { slotsFor, weekDates } from '../../lib/roster'
import type { RosterData } from './plan'
import type { Copied } from './PlanNotices'
import type { PlanEditor } from './usePlanEditor'

/** "Copy last week as it is" (FR-22a): last week's shifts become unsaved edits. */
export function useCopyWeek(month: string, editor: PlanEditor, data: RosterData | undefined) {
  const [copied, setCopied] = useState<Copied | null>(null)
  const copy = (week: string, reference: Assignment[]) => {
    if (!data) return
    const { assignments, skipped } = copyWeek(reference, week, data)
    editor.replaceWeek(week, assignments)
    // a holiday is only a suggestion (D25): say so when last week's shifts land on one
    const days = new Set(weekDates(week))
    const holidays = data.holidays.filter(
      (h) => days.has(h.date) && slotsFor(h.date, data.curve, data.overrides).length > 0,
    )
    setCopied({ month, week, count: assignments.length, skipped, holidays })
  }
  // the note goes once the copy is saved or discarded
  return { copy, copied: copied?.month === month && editor.dirty ? copied : null }
}
