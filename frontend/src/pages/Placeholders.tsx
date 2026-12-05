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
