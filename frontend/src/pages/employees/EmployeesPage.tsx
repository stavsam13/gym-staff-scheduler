import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useEmployees, useRules } from '../../api/queries'
import type { Employee, Rule } from '../../api/types.gen'
import { contractMix } from '../../lib/format'
import { nameKey } from '../../lib/quickAdd'
import { describeRule } from '../../lib/rules'
import { Badge, Button, Card, PageHeader, QueryState } from '../../ui'
import { TextField, Toggle } from '../../ui/forms'
import { NewEmployeeForm } from './EmployeeForm'
import s from './employees.module.css'
import { ExcelImport } from './ExcelImport'
import { QuickAdd } from './QuickAdd'
import setup from '../setup/setup.module.css'

type Panel = 'quick' | 'excel' | 'new' | null

/** The trainers (FR-1), with quick-add for many at once (FR-30). */
export function EmployeesPage() {
  const employees = useEmployees()
  const rules = useRules()
  const [params, setParams] = useSearchParams()
  const panel = (params.get('add') as Panel) ?? null
  const setPanel = (next: Panel) => setParams(next ? { add: next } : {}, { replace: true })
  const [query, setQuery] = useState('')
  const [showInactive, setShowInactive] = useState(false)

  const list = employees.data ?? []
  const active = list.filter((e) => e.active !== false)
  const inactive = list.length - active.length
  const shown = list
    .filter((e) => showInactive || e.active !== false)
    .filter((e) => nameKey(e.name).includes(nameKey(query)))
    .sort((a, b) => a.name.localeCompare(b.name, 'el'))

  return (
    <>
      <PageHeader
        title="Employees"
        description={
          employees.data
            ? active.length
              ? `${active.length} trainers: ${contractMix(list)}.`
              : 'No trainers yet: import your Excel sheet or type them in.'
            : 'Your trainers and their limitations.'
        }
        actions={
          // with nobody yet, the two choices below are the way in
          (!employees.data || list.length > 0) && (
            <>
              <Button variant="secondary" onClick={() => setPanel('excel')}>
                Import from Excel
              </Button>
              <Button variant="secondary" onClick={() => setPanel('quick')}>
                Quick-add several
              </Button>
              <Button onClick={() => setPanel('new')}>Add trainer</Button>
            </>
          )
        }
      />

      {panel === 'quick' && (
        <Card className={s.panel}>
          <QuickAdd existing={list} onClose={() => setPanel(null)} />
        </Card>
      )}
      {panel === 'excel' && (
        <Card className={s.panel}>
          <ExcelImport onCancel={() => setPanel(null)} />
        </Card>
      )}
      {panel === 'new' && (
        <Card className={s.panel}>
          <NewEmployeeForm onClose={() => setPanel(null)} />
        </Card>
      )}

      {!employees.data ? (
        <QueryState
          isPending={!employees.error}
          error={employees.error}
          retry={() => employees.refetch()}
        />
      ) : list.length === 0 ? (
        // nobody yet: the two ways in, each with what it does, instead of a blank page
        !panel && (
          <>
          <div className={setup.choices}>
            <button type="button" className={setup.choice} onClick={() => setPanel('excel')}>
              <strong>Import my Excel sheet</strong>
              <span>
                Upload one of your weekly sheets: we find the trainers, their hours, leave and the
                week itself. You check it before anything is saved.
              </span>
            </button>
            <button type="button" className={setup.choice} onClick={() => setPanel('quick')}>
              <strong>Type them in</strong>
              <span>A name and hours a day per row, or paste a list of names.</span>
            </button>
          </div>
          <p>
            <Button variant="ghost" onClick={() => setPanel('new')}>
              Or add one trainer with all the details
            </Button>
          </p>
          </>
        )
      ) : (
        <>
          <div className={s.toolbar}>
            <div className={s.search}>
              <TextField
                label="Find a trainer"
                type="search"
                placeholder="Type a name"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            {inactive > 0 && (
              <Toggle
                label={`Show inactive (${inactive})`}
                checked={showInactive}
                onChange={setShowInactive}
              />
            )}
          </div>
          {shown.length === 0 ? (
            <p className={s.dim}>No trainer matches “{query}”.</p>
          ) : (
            <ul className={s.rows} aria-label="Trainers">
              {shown.map((e) => (
                <EmployeeRow
                  key={e.id}
                  employee={e}
                  rules={(rules.data ?? []).filter((r) => r.employeeId === e.id)}
                  nameOf={(id) => list.find((x) => x.id === id)?.name ?? 'someone removed'}
                />
              ))}
            </ul>
          )}
        </>
      )}
    </>
  )
}

function EmployeeRow({
  employee: e,
  rules,
  nameOf,
}: {
  employee: Employee
  rules: Rule[]
  nameOf: (id: string) => string
}) {
  const limits = rules.filter((r) => r.type !== 'PINNED_ASSIGNMENT').map((r) => describeRule(r, nameOf))
  return (
    <li className={s.row} data-inactive={e.active === false}>
      <span className={s.name}>
        {/* the whole row opens the trainer: the link stretches over it */}
        <Link to={`/employees/${e.id}`} className={s.rowLink}>
          {e.name}
        </Link>
        {e.active === false && <Badge tone="danger">Inactive</Badge>}
      </span>
      <span className={s.dim}>
        {e.contractHours}h × {e.daysPerWeek ?? 5}
      </span>
      {/* only what's special about someone: an empty line means "any shift" */}
      <span className={s.limits} title={limits.join(' · ') || undefined}>
        {limits.join(' · ')}
      </span>
      {/* most trainers have none: their row opens the page where one can be added */}
      {limits.length > 0 && (
        <Link
          to={`/employees/${e.id}?tab=limitations`}
          className={`${s.small} ${s.aboveRow}`}
          aria-label={`Limitations of ${e.name}`}
        >
          Edit limitations
        </Link>
      )}
    </li>
  )
}
