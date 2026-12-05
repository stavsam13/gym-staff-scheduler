import { useSearchParams } from 'react-router'
import { PageHeader } from '../../ui'
import { Tabs } from '../../ui/forms'
import { ShiftTypesTab } from './ShiftTypesTab'
import { SpecialDaysTab } from './SpecialDaysTab'
import { StaffingTab } from './StaffingTab'

const TABS = [
  { id: 'types', label: 'Shift types' },
  { id: 'staffing', label: 'Staffing' },
  { id: 'special', label: 'Special days' },
] as const
type TabId = (typeof TABS)[number]['id']

export function ShiftsPage() {
  const [params, setParams] = useSearchParams()
  const requested = params.get('tab')
  const tab: TabId = TABS.some((t) => t.id === requested) ? (requested as TabId) : 'types'
  return (
    <>
      <PageHeader
        title="Shifts & staffing"
        description="The shifts people can work and how many people each hour needs."
      />
      <Tabs
        label="Section"
        tabs={[...TABS]}
        value={tab}
        onChange={(id) => setParams({ tab: id }, { replace: true })}
      />
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === 'types' && <ShiftTypesTab />}
        {tab === 'staffing' && <StaffingTab />}
        {tab === 'special' && <SpecialDaysTab />}
      </div>
    </>
  )
}
