import type { Assignment, Publication } from '../../api/types.gen'
import { shortDate } from '../../lib/format'
import { unshared } from '../../lib/publication'
import s from './roster.module.css'

/** Where a week stands, for the label next to its dates: the first thing to read. */
export function weekState(
  publication: Publication | undefined,
  planned: boolean,
  assignments: Assignment[],
  dirty: boolean,
) {
  if (!publication)
    return planned
      ? { label: 'Draft, not shared yet', className: s.pillDraft, upToDate: false }
      : { label: 'Not planned yet', className: s.pillEmpty, upToDate: false }
  if (dirty || unshared(publication, assignments).length > 0)
    return {
      label: `Changed since published (v${publication.version})`,
      className: s.pillChanged,
      upToDate: false,
    }
  return {
    label: `Published v${publication.version} · ${shortDate(publication.publishedAt.slice(0, 10))}`,
    className: s.pillPublished,
    upToDate: true,
  }
}
