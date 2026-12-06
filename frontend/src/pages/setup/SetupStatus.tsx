import { useState } from 'react'
import { Link, useLocation } from 'react-router'
import { isoDate } from '../../lib/format'
import { ButtonLink, Card } from '../../ui'
import { STEPS, useSetupProgress, type SetupProgress } from './useSetupProgress'
import s from './setup.module.css'

/** Five small segments, one per step: filled when done. */
export function SetupMeter({ done, label }: { done: boolean[]; label: string }) {
  return (
    <span
      className={s.meter}
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={done.length}
      aria-valuenow={done.filter(Boolean).length}
    >
      {done.map((d, i) => (
        <span key={i} className={d ? s.meterDone : undefined} />
      ))}
    </span>
  )
}

const stepLink = (n: number) => (n === 1 ? '/setup' : `/setup?step=${n}`)

/** The Overview's setup card: how far the manager is, and the one next step. */
export function SetupCard({ progress }: { progress: SetupProgress }) {
  const { done, count, next } = progress
  const target = next ?? STEPS.length
  return (
    <Card className={s.status}>
      <h2>{count === 0 ? 'Let’s set up your gym' : 'Finish setting up'}</h2>
      <p className={s.dim}>
        {count} of {STEPS.length} done. The planner makes the schedule once it knows your trainers.
      </p>
      <SetupMeter done={done} label="Setup progress" />
      <ol className={s.checklist} aria-label="Setup steps">
        {STEPS.map((name, i) => (
          <li key={name} className={done[i] ? s.checkDone : undefined}>
            <span className={s.number}>{done[i] ? '✓' : i + 1}</span>
            <Link to={stepLink(i + 1)}>{name}</Link>
            {done[i] && <span className="visually-hidden"> (done)</span>}
          </li>
        ))}
      </ol>
      <div className={s.actions}>
        <ButtonLink to={stepLink(target)}>
          {count === 0 ? 'Start setup' : `Continue: ${STEPS[target - 1]}`}
        </ButtonLink>
      </div>
    </Card>
  )
}

/**
 * A thin bar on every other page while the setup isn't finished, so that after changing
 * a setting or a trainer's limitations the manager is one tap from where they left off.
 */
export function SetupBar() {
  const { pathname } = useLocation()
  const [today] = useState(() => isoDate(new Date()))
  const progress = useSetupProgress(today)
  // the Overview has the card and the setup page has its own steps
  const elsewhere = pathname !== '/' && !pathname.startsWith('/setup')
  if (!elsewhere || !progress.ready || progress.finished) return null
  const target = progress.next ?? STEPS.length
  return (
    <aside className={s.bar} aria-label="Setup progress">
      <span>
        <strong>Setup</strong> {progress.count} of {STEPS.length} done
      </span>
      <SetupMeter done={progress.done} label="Setup progress" />
      <Link to={stepLink(target)}>Continue: {STEPS[target - 1]} →</Link>
    </aside>
  )
}
