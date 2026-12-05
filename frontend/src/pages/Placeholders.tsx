import { BulletList, ComingSoon, PageHeader } from '../ui'

/** Pages that later Phase 3 jobs fill in; each lists what is coming. */
function Placeholder({
  title,
  description,
  job,
  items,
}: {
  title: string
  description: string
  job: string
  items: string[]
}) {
  return (
    <>
      <PageHeader title={title} description={description} />
      <ComingSoon job={job}>
        <BulletList items={items} />
      </ComingSoon>
    </>
  )
}

export const MonthPage = () => (
  <Placeholder
    title="Month"
    description="Plan the whole month on the laptop."
    job="3f–3g"
    items={[
      'Roster grid: trainers × days, with week separators and per-person totals',
      'Coverage row that turns red when an hour is below the minimum',
      'Generate and re-plan, with what changed',
      'Edit, lock and unlock shifts, with live warnings',
    ]}
  />
)

export const WeekPage = () => (
  <Placeholder
    title="Week"
    description="The week you publish and share."
    job="3f, 3h–3j"
    items={[
      'Monday to Saturday grid; swipe between weeks on the phone',
      '“Who can cover?” when someone is out',
      'Publish the week, see what changed since the last share',
      'Roster image (PNG), print and CSV',
    ]}
  />
)

export const EmployeesPage = () => (
  <Placeholder
    title="Employees"
    description="Your trainers and their limitations."
    job="3d"
    items={[
      'Add, edit and remove trainers; quick-add many at once',
      'Limitations tab: mornings only, never Saturday, not with…',
      'Annual-leave allowance',
    ]}
  />
)

export const LeavePage = () => (
  <Placeholder
    title="Leave"
    description="ΑΔΕΙΑ and sick days."
    job="3e"
    items={['Calendar of who is off', 'Add leave from the phone', 'Balances per trainer and year']}
  />
)

export const ShiftsPage = () => (
  <Placeholder
    title="Shifts & staffing"
    description="Shift types and how many people each hour needs."
    job="3c"
    items={['Shift types (07–15, 15–23, …)', 'Minimum staff per hour and weekday', 'Holidays and special days']}
  />
)

export const SettingsPage = () => (
  <Placeholder
    title="Settings"
    description="Rules that apply to everyone."
    job="3c"
    items={['11-hour rest, 6th days, peak floor', 'How leave days are counted', 'Solver time limit']}
  />
)

export const SetupPage = () => (
  <Placeholder
    title="Setup"
    description="A one-time guide to describe your gym."
    job="3k"
    items={[
      'Review opening hours, shift types and staffing',
      'Add trainers, or import one of your weekly Excel sheets',
      'Limitations and leave, then generate the first month',
    ]}
  />
)
