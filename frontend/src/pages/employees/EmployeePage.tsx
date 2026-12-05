import { useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
import { useEmployees, useLeaveBalance, useRules } from '../../api/queries'
import type { Employee } from '../../api/types.gen'
import { Badge, ButtonLink, Card, PageHeader, QueryState, Spinner } from '../../ui'
import { Tabs } from '../../ui/forms'
import { NotFound } from '../Errors'
import { DeleteEmployee, EmployeeDetailsForm } from './EmployeeForm'
import s from './employees.module.css'
import { LimitationsTab } from './LimitationsTab'

type TabId = 'details' | 'limitations'

/** One trainer: details, the Limitations tab (FR-10) and their leave this year. */
export function EmployeePage({ year: fixedYear }: { year?: number }) {
  const { id = '' } = useParams()
  const [year] = useState(() => fixedYear ?? new Date().getFullYear())
  const employees = useEmployees()
  const rules = useRules()
  const [params, setParams] = useSearchParams()
  const tab: TabId = params.get('tab') === 'limitations' ? 'limitations' : 'details'

  if (!employees.data) return <QueryState isPending={!employees.error} error={employees.error} />
  const employee = employees.data.find((e) => e.id === id)
  if (!employee) return <NotFound />
  const count = (rules.data ?? []).filter(
    (r) => r.employeeId === id && r.type !== 'PINNED_ASSIGNMENT',
  ).length

  return (
    <>
      <Link to="/employees" className={s.back}>
        ← All trainers
      </Link>
      <PageHeader
        title={employee.name}
        description={
          <>
            {employee.contractHours} hours a day, {employee.daysPerWeek ?? 5} days a week{' '}
            {employee.tags?.includes('senior') && <Badge>Senior</Badge>}{' '}
            {employee.active === false && <Badge tone="danger">Inactive</Badge>}
          </>
        }
      />
      <div className={s.layout}>
        <div>
          <Tabs
            label="Trainer"
            tabs={[
              { id: 'details', label: 'Details' },
              { id: 'limitations', label: count ? `Limitations (${count})` : 'Limitations' },
            ]}
            value={tab}
            onChange={(next) => setParams(next === 'details' ? {} : { tab: next }, { replace: true })}
          />
          <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className={s.panelBody}>
            {tab === 'details' ? (
              <>
                {/* keyed so a save elsewhere (or another trainer) starts a fresh form */}
                <EmployeeDetailsForm key={employee.id} employee={employee} year={year} />
                <DeleteEmployee employee={employee} />
              </>
            ) : (
              <LimitationsTab employee={employee} employees={employees.data} />
            )}
          </div>
        </div>
        <LeaveCard employee={employee} year={year} />
      </div>
    </>
  )
}

function LeaveCard({ employee, year }: { employee: Employee; year: number }) {
  const balance = useLeaveBalance(employee.id, year)
  const b = balance.data
  return (
    <Card>
      <h2>Leave {year}</h2>
      {!b ? (
        balance.error ? (
          <QueryState isPending={false} error={balance.error} />
        ) : (
          <Spinner />
        )
      ) : (
        <>
          <div className={s.stat}>
            <span>Annual leave used</span>
            <strong>{b.used} days</strong>
          </div>
          <div className={s.stat}>
            <span>Allowance</span>
            <strong>{b.allowance ?? 'not set'}</strong>
          </div>
          {b.remaining !== null && (
            <div className={s.stat}>
              <span>Remaining</span>
              <strong className={b.remaining < 0 ? s.over : undefined}>{b.remaining} days</strong>
            </div>
          )}
          <div className={s.stat}>
            <span>Sick days</span>
            <strong>{b.byType.sick ?? 0}</strong>
          </div>
          <p className={`${s.small} ${s.spaced}`}>
            Counted {b.countingBasis === 5 ? 'Monday to Friday' : 'Monday to Saturday'}; public
            holidays inside leave don’t count
            {b.holidaysSkipped ? ` (${b.holidaysSkipped} this year)` : ''}.
          </p>
          <ButtonLink
            variant="secondary"
            className={s.spaced}
            to={`/leave?add=1&employee=${employee.id}`}
          >
            Add leave for {employee.name}
          </ButtonLink>
        </>
      )}
    </Card>
  )
}
