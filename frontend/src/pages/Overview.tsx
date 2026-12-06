import { useState } from 'react'
import { Link, Navigate } from 'react-router'
import { useEmployees, useShiftTypes, useStaffingCurve } from '../api/queries'
import { Card, PageHeader, QueryState } from '../ui'
import { contractMix, isoDate, longDate, openingHours } from '../lib/format'
import { SetupCard } from './setup/SetupStatus'
import { useSetupProgress } from './setup/useSetupProgress'
import { TodayCards } from './TodayCards'
import s from './pages.module.css'

export function Overview({ today: fixedToday }: { today?: Date }) {
  const [today] = useState(() => fixedToday ?? new Date())
  const employees = useEmployees()
  const shiftTypes = useShiftTypes()
  const curve = useStaffingCurve()
  const setup = useSetupProgress(isoDate(today))

  const error = employees.error ?? shiftTypes.error ?? curve.error
  if (!employees.data || !shiftTypes.data || !curve.data || !setup.ready) {
    return (
      <>
        <PageHeader title="Overview" description={longDate(today)} />
        <QueryState
          isPending={!error}
          error={error}
          retry={() => {
            void employees.refetch()
            void shiftTypes.refetch()
            void curve.refetch()
          }}
        />
      </>
    )
  }

  const active = employees.data.filter((e) => e.active !== false)
  // a new manager starts on the setup itself, the first time only
  if (!active.length && setup.neverOpened) return <Navigate to="/setup" replace />
  return (
    <>
      <PageHeader title="Overview" description={longDate(today)} />
      <div className={s.stack}>
        {!setup.finished && <SetupCard progress={setup} />}
        {/* until the first plan, the setup card is the one thing to do */}
        {setup.finished && <TodayCards today={today} />}
        {active.length > 0 && (
          <Card>
            <span className={s.label}>Your gym</span>
            <ul className={s.gymFacts}>
              <li>
                <Link to="/employees">{active.length} trainers</Link>{' '}
                <span className={s.dim}>{contractMix(active)}</span>
              </li>
              <li>
                <Link to="/shifts">Open</Link>{' '}
                <span className={s.dim}>{openingHours(curve.data.weekdays).join(' · ')}</span>
              </li>
              <li>
                <Link to="/shifts">{shiftTypes.data.length} shift types</Link>
              </li>
            </ul>
          </Card>
        )}
      </div>
    </>
  )
}
