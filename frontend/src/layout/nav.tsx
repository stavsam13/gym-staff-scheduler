import type { ReactNode } from 'react'

export interface NavItem {
  to: string
  label: string
  icon: ReactNode
  /** Shown in the phone's bottom bar (PRD §6.8); the rest go under "More". */
  phone?: boolean
}

const icon = (path: ReactNode) => (
  <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none"
    stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    {path}
  </svg>
)

export const NAV: NavItem[] = [
  { to: '/', label: 'Overview', phone: true, icon: icon(<path d="M3 11 12 4l9 7M5 10v10h14V10" />) },
  { to: '/week', label: 'Week', phone: true, icon: icon(<><rect x="3" y="5" width="18" height="15" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></>) },
  { to: '/month', label: 'Month', icon: icon(<><rect x="3" y="5" width="18" height="15" rx="2" /><path d="M3 10h18M8 14h2M14 14h2M8 17h2M14 17h2" /></>) },
  { to: '/employees', label: 'Employees', phone: true, icon: icon(<><circle cx="9" cy="8" r="3" /><path d="M3 20c0-3 3-5 6-5s6 2 6 5M16 5a3 3 0 0 1 0 6M18 15c2 .5 3 2 3 5" /></>) },
  { to: '/leave', label: 'Leave', phone: true, icon: icon(<path d="M4 20c4-1 6-4 7-9M20 4c-6 0-11 3-11 9 3 0 9-1 11-9Z" />) },
  { to: '/shifts', label: 'Shifts & staffing', icon: icon(<><circle cx="12" cy="12" r="8" /><path d="M12 8v4l3 2" /></>) },
  { to: '/settings', label: 'Settings', icon: icon(<><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2" /></>) },
]

export const MORE_ICON = icon(<path d="M4 7h16M4 12h16M4 17h16" />)
