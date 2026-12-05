import { useState } from 'react'
import { Link } from 'react-router'
import { useEmployees, useShiftTypes, useStaffingCurve } from '../api/queries'
import { ButtonLink, Card, PageHeader, QueryState } from '../ui'
import { contractMix, longDate, openingHours } from '../lib/format'
import { TodayCards } from './TodayCards'
import s from './pages.module.css'

export function Overview({ today: fixedToday }: { today?: Date }) {
  const [today] = useState(() => fixedToday ?? new Date())
  const employees = useEmployees()
  const shiftTypes = useShiftTypes()
  const curve = useStaffingCurve()

  const error = employees.error ?? shiftTypes.error ?? curve.error
  if (!employees.data || !shiftTypes.data || !curve.data) {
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
  return (
    <>
      <PageHeader title="Overview" description={longDate(today)} />
      <div className={s.stack}>
        {active.length === 0 ? (
          <Card>
            <h2>Set up the gym</h2>
            <p>
              Add your trainers (type them in or import one of your weekly Excel sheets), then
              generate the first month. It takes about 15 minutes.
            </p>
            <ButtonLink to="/setup">Start setup</ButtonLink>
          </Card>
        ) : (
          <TodayCards today={today} />
        )}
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
