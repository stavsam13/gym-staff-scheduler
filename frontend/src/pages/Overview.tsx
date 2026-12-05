import { useState } from 'react'
import { useEmployees, useShiftTypes, useStaffingCurve } from '../api/queries'
import { ButtonLink, Card, PageHeader, QueryState } from '../ui'
import { contractMix, longDate, monthName, openingHours, planningMonth } from '../lib/format'
import s from './pages.module.css'

export function Overview({ today: fixedToday }: { today?: Date }) {
  const [today] = useState(() => fixedToday ?? new Date())
  const employees = useEmployees()
  const shiftTypes = useShiftTypes()
  const curve = useStaffingCurve()
  const month = planningMonth(today)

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
          <Card>
            <h2>{monthName(month)}</h2>
            <p>No plan for this month yet.</p>
            <ButtonLink to="/month">Plan the month</ButtonLink>
          </Card>
        )}
        <div className={s.grid}>
          <Card>
            <span className={s.label}>Trainers</span>
            <span className={s.big}>{active.length}</span>
            <span className={s.dim}>{contractMix(active) || 'None yet'}</span>
          </Card>
          <Card>
            <span className={s.label}>Opening hours</span>
            <ul className={s.lines}>
              {openingHours(curve.data.weekdays).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </Card>
          <Card>
            <span className={s.label}>Shift types</span>
            <span className={s.big}>{shiftTypes.data.length}</span>
            <span className={s.dim}>
              {shiftTypes.data
                .slice(0, 4)
                .map((t) => t.name)
                .join(' · ')}
              {shiftTypes.data.length > 4 ? ' …' : ''}
            </span>
          </Card>
        </div>
      </div>
    </>
  )
}
