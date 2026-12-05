import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { Link, type LinkProps } from 'react-router'
import { ApiError } from '../api/client'
import s from './ui.module.css'

type Variant = 'primary' | 'secondary' | 'ghost'

const buttonClass = (variant: Variant = 'primary', extra = '') =>
  [s.button, variant !== 'primary' && s[variant], extra].filter(Boolean).join(' ')

export function Button({
  variant,
  className,
  type = 'button',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return <button type={type} className={buttonClass(variant, className)} {...props} />
}

/** A link that looks like a button. */
export function ButtonLink({ variant, className, ...props }: LinkProps & { variant?: Variant }) {
  return <Link className={buttonClass(variant, className)} {...props} />
}

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <section className={[s.card, className].filter(Boolean).join(' ')}>{children}</section>
}

export function PageHeader({
  title,
  description,
  actions,
  compact,
}: {
  title: string
  description?: ReactNode
  actions?: ReactNode
  /** Leave out the description on a phone, where the page needs the room. */
  compact?: boolean
}) {
  return (
    <header className={compact ? `${s.pageHeader} ${s.compactHeader}` : s.pageHeader}>
      <div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className={s.actions}>{actions}</div>}
    </header>
  )
}

export function Notice({
  tone = 'neutral',
  title,
  children,
}: {
  tone?: 'neutral' | 'info' | 'error' | 'success'
  title?: string
  children?: ReactNode
}) {
  return (
    <div
      className={[s.notice, tone !== 'neutral' && s[tone]].filter(Boolean).join(' ')}
      role={tone === 'error' ? 'alert' : 'status'}
    >
      <div>
        {title && <strong>{title} </strong>}
        {children}
      </div>
    </div>
  )
}

export function Spinner({ label = 'Loading…' }: { label?: string }) {
  return (
    <span className={s.spinner} role="status">
      {label}
    </span>
  )
}

/** Loading and error states for a query, so pages only render the happy path. */
export function QueryState({
  isPending,
  error,
  retry,
}: {
  isPending: boolean
  error: Error | null
  retry?: () => void
}) {
  if (error) {
    const message = error instanceof ApiError ? error.message : 'Something went wrong.'
    return (
      <Notice tone="error" title="Couldn’t load this.">
        {message}{' '}
        {retry && (
          <Button variant="ghost" onClick={retry}>
            Try again
          </Button>
        )}
      </Notice>
    )
  }
  return isPending ? <Spinner /> : null
}

/** Placeholder for a page that a later Phase 3 job builds. */
export function ComingSoon({ job, children }: { job: string; children: ReactNode }) {
  return (
    <Card className={s.soon}>
      <span className={s.tag}>Coming in {job}</span>
      {children}
    </Card>
  )
}

/** A small label next to a name: "Inactive", "Must"… */
export function Badge({
  tone = 'neutral',
  children,
}: {
  tone?: 'neutral' | 'accent' | 'danger'
  children: ReactNode
}) {
  return (
    <span className={[s.badge, tone !== 'neutral' && s[`badge-${tone}`]].filter(Boolean).join(' ')}>
      {children}
    </span>
  )
}

export function BulletList({ items }: { items: ReactNode[] }) {
  return (
    <ul className={s.list}>
      {items.map((item, i) => (
        <li key={i}>{item}</li>
      ))}
    </ul>
  )
}
