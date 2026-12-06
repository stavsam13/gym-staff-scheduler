import { useEffect, useState } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { api } from '../../api/endpoints'
import { errorMessage, keys, useSave } from '../../api/queries'
import type { AssignmentChange, Publication } from '../../api/types.gen'
import { shortDate } from '../../lib/format'
import {
  byPerson,
  changeText,
  dayHeading,
  publishedWhen,
  rosterRows,
  unshared,
  weekTitle,
} from '../../lib/publication'
import { rosterPng } from '../../lib/rosterImage'
import { canShareFiles, downloadCsv, downloadPicture, sharePicture } from '../../lib/share'
import { Button } from '../../ui'
import type { RosterData } from './plan'
import s from './roster.module.css'

/**
 * FR-27, FR-28: publish the week (an unchangeable copy for the team), see what changed
 * since the last share, and share it as a picture, a printout or a CSV.
 */
export function PublishPanel({
  month,
  week,
  data,
  assignments,
  dirty,
  problems,
  gaps = 0,
}: {
  month: string
  week: string
  data: RosterData
  /** The plan on screen (unsaved edits included). */
  assignments: RosterData['plan']['assignments']
  dirty: boolean
  /** Hard rules the week breaks. */
  problems: number
  /** Days still to come that are below the minimum. */
  gaps?: number
}) {
  const versions = data.publications
    .filter((p) => p.weekStart === week)
    .sort((a, b) => b.version - a.version)
  const latest = versions[0]
  const plan = data.plan
  const [justPublished, setJustPublished] = useState<number | null>(null)
  const [printing, setPrinting] = useState<Publication | null>(null)
  const [shareError, setShareError] = useState<unknown>(null)
  const publish = useSave(() => api.plans.publish(month, plan.version, week), [keys.publications])
  const pending = latest ? unshared(latest, assignments) : []
  const upToDate = Boolean(latest) && pending.length === 0 && !dirty
  const fresh = latest && justPublished === latest.version ? latest : null

  const doPublish = async () => {
    setShareError(null)
    const pub = await publish.mutateAsync(undefined)
    setJustPublished(pub.version)
  }
  const print = (pub: Publication) => {
    flushSync(() => setPrinting(pub))
    window.print()
  }
  const guard = (fn: () => Promise<unknown>) => () => {
    setShareError(null)
    fn().catch(setShareError)
  }

  return (
    <section id="publish" className={s.publish} aria-label="Publish and share">
      <div className={s.requestsHead}>
        <div>
          <h2>
            {!latest
              ? 'Publish this week'
              : upToDate
                ? 'Shared with the team'
                : 'Publish the changes'}
          </h2>
          <p className={s.sub}>
            {!latest
              ? 'Publishing keeps a copy of this week that doesn’t change, to share with the team. You can still edit the plan and publish again.'
              : upToDate
                ? `Version ${latest.version}, published ${publishedWhen(latest)}. The team has the latest plan.`
                : `Version ${latest.version} was published ${publishedWhen(latest)}. The plan has changed since: publish again so the team gets the changes.`}
          </p>
          {gaps > 0 && !upToDate && (
            <p className={s.missing}>
              {gaps === 1 ? 'One day is' : `${gaps} days are`} still below the minimum: see the
              warnings above first.
            </p>
          )}
        </div>
        {!upToDate && (
          <div className={s.planActions}>
            <Button
              variant={gaps ? 'secondary' : undefined}
              onClick={() => void doPublish()}
              disabled={dirty || publish.isPending}
            >
              {publish.isPending
                ? 'Publishing…'
                : latest
                  ? `Publish version ${latest.version + 1}`
                  : problems || gaps
                    ? 'Publish anyway'
                    : 'Publish this week'}
            </Button>
          </div>
        )}
      </div>
      {dirty && !upToDate && <p className={s.hintLine}>Save or discard your changes first.</p>}
      {!dirty && problems > 0 && !upToDate && (
        <p className={s.catch}>
          ⚠ The week breaks {problems} {problems === 1 ? 'rule' : 'rules'} (see Warnings under the
          grid). You can still publish it.
        </p>
      )}
      {publish.error && <p className={s.problems}>{errorMessage(publish.error)}</p>}
      {latest && !upToDate && !dirty && pending.length > 0 && (
        <ChangeList
          title={`Not shared yet: ${pending.length} ${pending.length === 1 ? 'change' : 'changes'}`}
          changes={pending}
        />
      )}
      {fresh && (
        <div className={s.publishedNote} role="status">
          <strong>
            {fresh.version === 1
              ? `Published version 1 of the week of ${shortDate(week)}.`
              : `Published version ${fresh.version}.`}
          </strong>{' '}
          Now share it with the team.
          {(fresh.changesSincePrevious ?? []).length > 0 && (
            <ChangeList
              title={`Changed since version ${fresh.version - 1}: tell these people`}
              changes={fresh.changesSincePrevious ?? []}
            />
          )}
        </div>
      )}

      {latest && (
        <>
          <ShareButtons
            pub={latest}
            label={upToDate ? undefined : `version ${latest.version}`}
            onPrint={() => print(latest)}
            guard={guard}
          />
          {shareError !== null && <p className={s.problems}>{errorMessage(shareError)}</p>}
          <Preview pub={latest} />
        </>
      )}
      {versions.length > 1 && (
        <details className={s.history}>
          <summary>Earlier versions ({versions.length - 1})</summary>
          <ul>
            {versions.slice(1).map((p) => (
              <li key={p.version}>
                <span>
                  Version {p.version}, published {publishedWhen(p)}
                </span>
                <ShareButtons pub={p} small onPrint={() => print(p)} guard={guard} />
              </li>
            ))}
          </ul>
        </details>
      )}
      {printing && createPortal(<PrintRoster pub={printing} />, document.body)}
    </section>
  )
}

function ChangeList({ title, changes }: { title: string; changes: AssignmentChange[] }) {
  return (
    <div className={s.publishChanges}>
      <h3>{title}</h3>
      <ul>
        {byPerson(changes).map((p) => (
          <li key={p.name}>
            <strong>{p.name}</strong>
            <span>{p.changes.map(changeText).join(' · ')}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function ShareButtons({
  pub,
  label,
  small,
  onPrint,
  guard,
}: {
  pub: Publication
  /** "version 1" when it isn't the plan on screen. */
  label?: string
  small?: boolean
  onPrint: () => void
  guard: (fn: () => Promise<unknown>) => () => void
}) {
  const of = label ? ` ${label}` : ''
  const v = small ? ` (version ${pub.version})` : ''
  return (
    <div className={small ? s.shareSmall : s.planActions}>
      {canShareFiles() && (
        <Button aria-label={`Share the picture${v}`} onClick={guard(() => sharePicture(pub))}>
          Share{of}…
        </Button>
      )}
      <Button
        variant="secondary"
        aria-label={`Download the picture${v}`}
        onClick={guard(() => downloadPicture(pub))}
      >
        Picture (PNG)
      </Button>
      <Button variant="secondary" aria-label={`Print${v}`} onClick={onPrint}>
        Print / PDF
      </Button>
      <Button
        variant="ghost"
        aria-label={`Download CSV${v}`}
        onClick={guard(() => downloadCsv(pub))}
      >
        CSV
      </Button>
    </div>
  )
}

/** A small copy of the picture the team will get. */
function Preview({ pub }: { pub: Publication }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    let made: string | null = null
    rosterPng(pub)
      .then((blob) => {
        if (!alive || !blob) return
        made = URL.createObjectURL(blob)
        setUrl(made)
      })
      .catch(() => undefined)
    return () => {
      alive = false
      if (made) URL.revokeObjectURL(made)
    }
  }, [pub])
  if (!url) return null
  return (
    <figure className={s.preview}>
      <img src={url} alt={`Roster picture, version ${pub.version}`} />
      <figcaption>What the team gets</figcaption>
    </figure>
  )
}

/** Only on paper: the week as a plain black-on-white table. */
function PrintRoster({ pub }: { pub: Publication }) {
  return (
    <div className="printHost">
      <h1>Week {weekTitle(pub.dates)}</h1>
      <p>
        Version {pub.version}, published {publishedWhen(pub)}
      </p>
      <table>
        <thead>
          <tr>
            <th>Trainer</th>
            {pub.dates.map((d) => (
              <th key={d}>{dayHeading(d)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rosterRows(pub).map((r) => (
            <tr key={r.employeeId}>
              <th>{r.name}</th>
              {r.cells.map((c, i) => (
                <td key={i} className={`print-${c.kind}${c.changed ? ' print-changed' : ''}`}>
                  {c.text}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
