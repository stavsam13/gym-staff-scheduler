import { isRouteErrorResponse, useRouteError } from 'react-router'
import { ButtonLink, Card, PageHeader } from '../ui'

export function NotFound() {
  return (
    <>
      <PageHeader title="Page not found" />
      <Card>
        <p>This page doesn’t exist.</p>
        <ButtonLink to="/">Go to overview</ButtonLink>
      </Card>
    </>
  )
}

export function RouteError() {
  const error = useRouteError()
  const detail = isRouteErrorResponse(error) ? `${error.status} ${error.statusText}` : null
  return (
    <>
      <PageHeader title="Something went wrong" />
      <Card>
        <p>The page hit an unexpected error. Reloading usually fixes it.</p>
        {detail && <p>{detail}</p>}
        <ButtonLink to="/">Go to overview</ButtonLink>
      </Card>
    </>
  )
}
