import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import {
  useEmployees,
  useLeave,
  usePlan,
  useRules,
  useSettings,
  useShiftTypes,
  useStaffingCurve,
} from '../../api/queries'
import type { Employee } from '../../api/types.gen'
import { contractMix, isoDate, monthName, openingHours, shortDate } from '../../lib/format'
import { describeRule } from '../../lib/rules'
import { addDays, currentWeek, shiftLabel } from '../../lib/roster'
import { Button, ButtonLink, Card, Notice, PageHeader, QueryState } from '../../ui'
import { ExcelImport } from '../employees/ExcelImport'
import { QuickAdd } from '../employees/QuickAdd'
import { useGeneration } from '../roster/useGeneration'
import { SetupMeter } from './SetupStatus'
import { markSetup, STEPS, useSetupProgress } from './useSetupProgress'
import s from './setup.module.css'

/**
 * §6.9: the one-time setup, step by step. Every step can be skipped and revisited; the
 * manager describes the gym and the staff, the planner makes the schedule.
 */
export function SetupPage({ today: fixedToday }: { today?: string }) {
  const [today] = useState(() => fixedToday ?? isoDate(new Date()))
  const [params, setParams] = useSearchParams()
  const progress = useSetupProgress(today)
  // a new manager is taken here once; after that the Overview shows the progress
  useEffect(() => markSetup('opened'), [])
  const asked = Number(params.get('step'))
  // coming back without a step: carry on where the manager left off
  const step =
    asked >= 1 && asked <= STEPS.length ? asked : progress.finished ? 1 : (progress.next ?? 1)
  const goTo = (n: number) => {
    setParams({ step: String(n) }, { replace: true })
    window.scrollTo?.({ top: 0 })
  }
  // moving past a step counts it as done, also when it was skipped
  const next = () => {
    markSetup(step - 1)
    goTo(step + 1)
  }
  if (!progress.ready) return <QueryState isPending error={null} />

  return (
    <>
      <PageHeader
        title="Setup"
        description="Five short steps, about 15 minutes. Skip anything and come back to it later: the planner makes the schedule."
      />
      <p className={s.progress}>
        <span>
          {progress.count} of {STEPS.length} done
        </span>
        <SetupMeter done={progress.done} label="Setup progress" />
      </p>
      <ol className={s.steps} aria-label="Setup steps">
        {STEPS.map((name, i) => (
          <li key={name}>
            <button
              type="button"
              className={
                i + 1 === step
                  ? `${s.step} ${s.current}`
                  : progress.done[i]
                    ? `${s.step} ${s.done}`
                    : s.step
              }
              aria-current={i + 1 === step ? 'step' : undefined}
              onClick={() => goTo(i + 1)}
            >
              <span className={s.number}>{progress.done[i] && i + 1 !== step ? '✓' : i + 1}</span>
              {name}
            </button>
          </li>
        ))}
      </ol>
      {step === 1 && <GymStep onNext={next} />}
      {step === 2 && <TrainersStep onNext={next} />}
      {step === 3 && <LimitationsStep onNext={next} />}
      {step === 4 && <LeaveStep onNext={next} today={today} />}
      {step === 5 && <PlanStep today={today} onBack={() => goTo(2)} />}
    </>
  )
}

function StepActions({
  onNext,
  label = 'Next',
  skip,
}: {
  onNext: () => void
  label?: string
  skip?: boolean
}) {
  return (
    <div className={s.actions}>
      <Button onClick={onNext}>{label}</Button>
      {skip && (
        <Button variant="ghost" onClick={onNext}>
          Skip for now
        </Button>
      )}
    </div>
  )
}

/** 1. What comes pre-filled: check it looks like the gym. */
function GymStep({ onNext }: { onNext: () => void }) {
  const curve = useStaffingCurve()
  const types = useShiftTypes()
  const settings = useSettings()
  const error = curve.error ?? types.error ?? settings.error
  if (!curve.data || !types.data || !settings.data)
    return <QueryState isPending={!error} error={error} />
  const byLength = new Map<number, string[]>()
  for (const t of types.data) {
    const [sh, sm] = t.start.split(':').map(Number)
    const [eh, em] = t.end.split(':').map(Number)
    const hours = (eh * 60 + em - sh * 60 - sm) / 60
    byLength.set(hours, [...(byLength.get(hours) ?? []), shiftLabel(t.start, t.end)])
  }
  const rules = settings.data
  return (
    <Card className={s.card}>
      <h2>Does this look like your gym?</h2>
      <p className={s.dim}>
        Everything here is filled in already. Change what’s different now or later, any time.
      </p>
      <dl className={s.facts}>
        <dt>Open</dt>
        <dd>
          {openingHours(curve.data.weekdays).join(' · ')}{' '}
          <Link to="/shifts?tab=staffing">Change</Link>
        </dd>
        <dt>Shifts</dt>
        <dd>
          {[...byLength.entries()]
            .sort((a, b) => b[0] - a[0])
            .map(([h, list]) => `${h}h: ${[...new Set(list)].join(', ')}`)
            .join(' · ')}{' '}
          <Link to="/shifts">Change</Link>
        </dd>
        <dt>Rules</dt>
        <dd>
          At least {rules.minRestHours ?? 11}h rest between shifts, at most{' '}
          {rules.maxConsecutiveDays ?? 6} days in a row
          {rules.allowExtraDay === false
            ? ', never a 6th day'
            : ', a 6th day only when short-staffed'}
          . <Link to="/settings">Change</Link>
        </dd>
      </dl>
      <StepActions onNext={onNext} label="Looks right" />
    </Card>
  )
}

/** 2. The trainers: from the manager's Excel sheet, or typed in. */
function TrainersStep({ onNext }: { onNext: () => void }) {
  const employees = useEmployees()
  const [way, setWay] = useState<'excel' | 'type' | null>(null)
  // while a sheet is being checked, its own Save is the only yellow button
  const [imported, setImported] = useState(false)
  if (!employees.data) return <QueryState isPending={!employees.error} error={employees.error} />
  const active = employees.data.filter((e) => e.active !== false)
  return (
    <Card className={s.card}>
      <h2>Who works at the gym?</h2>
      {active.length > 0 ? (
        <p>
          <strong>
            {active.length} {active.length === 1 ? 'trainer' : 'trainers'}
          </strong>{' '}
          <span className={s.dim}>
            ({contractMix(active)}): {active.map((e) => e.name).join(', ')}
          </span>
        </p>
      ) : (
        <p className={s.dim}>
          Only names and hours a day. Everyone works 5 days a week; details can wait.
        </p>
      )}
      {way === null && (
        <div className={s.choices}>
          <button type="button" className={s.choice} onClick={() => setWay('excel')}>
            <strong>Import my Excel sheet</strong>
            <span>
              Upload one of your weekly sheets: we find the trainers, their hours, leave and the
              week itself. You check it before anything is saved.
            </span>
          </button>
          <button type="button" className={s.choice} onClick={() => setWay('type')}>
            <strong>Type them in</strong>
            <span>A name and hours a day per row, or paste a list of names.</span>
          </button>
        </div>
      )}
      {way === 'excel' && (
        <ExcelImport onCancel={() => setWay(null)} onDone={() => setImported(true)} />
      )}
      {way === 'type' && <QuickAdd existing={employees.data} onClose={() => setWay(null)} />}
      {(way !== 'excel' || imported) && (
        <StepActions onNext={onNext} skip={active.length === 0} />
      )}
    </Card>
  )
}

/** 3. Limitations: only for the trainers who have any. */
function LimitationsStep({ onNext }: { onNext: () => void }) {
  const employees = useEmployees()
  const rules = useRules()
  if (!employees.data || !rules.data)
    return (
      <QueryState
        isPending={!(employees.error ?? rules.error)}
        error={employees.error ?? rules.error}
      />
    )
  const active = employees.data.filter((e) => e.active !== false)
  const nameOf = (id: string) => employees.data!.find((e) => e.id === id)?.name ?? id
  const limits = (e: Employee) =>
    rules.data!.filter((r) => r.employeeId === e.id && !r.request && r.type !== 'PINNED_ASSIGNMENT')
  return (
    <Card className={s.card}>
      <h2>Can anyone not work some shifts or days?</h2>
      <p className={s.dim}>
        For example “mornings only”, “never on Fridays” or “not with Kostas”. Most trainers have
        none: only add them for those who do.
      </p>
      {active.length === 0 ? (
        <Notice>Add your trainers first.</Notice>
      ) : (
        <ul className={s.people}>
          {active.map((e) => {
            const mine = limits(e)
            return (
              <li key={e.id}>
                <strong>{e.name}</strong>
                <span className={s.dim}>
                  {mine.map((r) => describeRule(r, nameOf)).join(' · ')}
                </span>
                <Link
                  to={`/employees/${e.id}?tab=limitations`}
                  aria-label={`Limitations of ${e.name}`}
                >
                  {mine.length ? 'Edit' : '+ Limitation'}
                </Link>
              </li>
            )
          })}
        </ul>
      )}
      <StepActions onNext={onNext} skip />
    </Card>
  )
}

/** 4. Leave: only what is happening now or already known. */
function LeaveStep({ onNext, today }: { onNext: () => void; today: string }) {
  const employees = useEmployees()
  const leave = useLeave()
  if (!employees.data || !leave.data)
    return (
      <QueryState
        isPending={!(employees.error ?? leave.error)}
        error={employees.error ?? leave.error}
      />
    )
  const nameOf = (id: string) => employees.data!.find((e) => e.id === id)?.name ?? id
  const coming = leave.data
    .filter((l) => l.end >= today)
    .sort((a, b) => a.start.localeCompare(b.start))
  return (
    <Card className={s.card}>
      <h2>Is anyone on leave, now or soon?</h2>
      <p className={s.dim}>
        Only leave you already know about. The planner never gives a shift to someone on leave.
      </p>
      {coming.length > 0 && (
        <ul className={s.people}>
          {coming.map((l) => (
            <li key={l.id}>
              <strong>{nameOf(l.employeeId)}</strong>
              <span className={s.dim}>
                {l.start === l.end
                  ? shortDate(l.start)
                  : `${shortDate(l.start)}–${shortDate(l.end)}`}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p>
        <ButtonLink variant="secondary" to="/leave?add=1">
          Add leave
        </ButtonLink>
      </p>
      <StepActions onNext={onNext} skip={coming.length === 0} />
    </Card>
  )
}

/** 5. The first month: the planner fills it, then the manager sees the result. */
function PlanStep({ today, onBack }: { today: string; onBack: () => void }) {
  const navigate = useNavigate()
  // the month of next week: the first one worth planning
  const month = currentWeek(addDays(today, 7)).slice(0, 7)
  const employees = useEmployees()
  const plan = usePlan(month)
  const [failed, setFailed] = useState(false)
  // the wizard ends on the month the planner just filled
  const generation = useGeneration(month, (job) => {
    if (job.status === 'succeeded') navigate(`/month?month=${month}&first=1`)
    else setFailed(true)
  })
  if (!employees.data || plan.data === undefined)
    return (
      <QueryState
        isPending={!(employees.error ?? plan.error)}
        error={employees.error ?? plan.error}
      />
    )
  const staffed = employees.data.some((e) => e.active !== false)
  return (
    <Card className={s.card}>
      <h2>Make the first plan</h2>
      {!staffed ? (
        <>
          <Notice>The planner needs trainers first.</Notice>
          <div className={s.actions}>
            <Button onClick={onBack}>Add trainers</Button>
          </div>
        </>
      ) : plan.data ? (
        <>
          <p>{monthName(month)} already has a plan.</p>
          <div className={s.actions}>
            <ButtonLink to={`/month?month=${month}`}>Open {monthName(month)}</ButtonLink>
          </div>
        </>
      ) : (
        <>
          <p className={s.dim}>
            The planner fills all of {monthName(month)} from your rules, leave and minimum staffing.
            It takes a few seconds, and you can change anything afterwards.
          </p>
          {(failed || Boolean(generation.error)) && (
            <Notice tone="error">The planner couldn’t make a plan. Try again in a moment.</Notice>
          )}
          <div className={s.actions}>
            <Button
              disabled={generation.busy}
              onClick={() => {
                setFailed(false)
                void generation.generate({})
              }}
            >
              {generation.busy ? 'Planning…' : `Plan ${monthName(month)}`}
            </Button>
            <ButtonLink variant="ghost" to="/">
              Not now
            </ButtonLink>
          </div>
        </>
      )}
    </Card>
  )
}
