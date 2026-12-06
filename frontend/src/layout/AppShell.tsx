import { useState } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router'
import { useAuth } from '../auth/useAuth'
import { config } from '../config'
import s from './AppShell.module.css'
import { MORE_ICON, NAV } from './nav'
import { SetupBar } from '../pages/setup/SetupStatus'

/** Sidebar on a laptop; top bar + bottom tabs on a phone (PRD §6.8). */
export function AppShell() {
  const { state, signOut } = useAuth()
  const [moreOpen, setMoreOpen] = useState(false)
  const location = useLocation()
  const [lastPath, setLastPath] = useState(location.pathname)
  if (lastPath !== location.pathname) {
    setLastPath(location.pathname)
    setMoreOpen(false) // close the "More" sheet after navigating
  }
  const user = state.status === 'signedIn' ? state.user : null
  const extra = NAV.filter((item) => !item.phone)

  return (
    <div className={[s.shell, config.mockApi && s.withDemo].filter(Boolean).join(' ')}>
      {config.mockApi && (
        <div className={s.demo}>Demo mode: fake data, nothing is saved.</div>
      )}

      <aside className={s.sidebar}>
        <Link to="/" className={s.brand}>
          Gym scheduler
        </Link>
        <nav aria-label="Main">
          <ul className={s.navList}>
            {NAV.map((item) => (
              <li key={item.to}>
                <NavLink to={item.to} end={item.to === '/'} className={s.link}>
                  {item.icon}
                  {item.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        {user && (
          <div className={s.user}>
            <strong>{user.name}</strong>
            <span>{user.email}</span>
            <button type="button" onClick={signOut}>
              Sign out
            </button>
          </div>
        )}
      </aside>

      <header className={s.topBar}>
        <Link to="/" className={s.brand}>
          Gym scheduler
        </Link>
      </header>

      <main className={s.main}>
        {user && <SetupBar />}
        <Outlet />
      </main>

      <nav className={s.bottomNav} aria-label="Phone">
        {NAV.filter((item) => item.phone).map((item) => (
          <NavLink key={item.to} to={item.to} end={item.to === '/'} className={s.tab}>
            {item.icon}
            {item.label}
          </NavLink>
        ))}
        <button
          type="button"
          className={s.tab}
          aria-expanded={moreOpen}
          aria-controls="more-menu"
          onClick={() => setMoreOpen((open) => !open)}
        >
          {MORE_ICON}
          More
        </button>
      </nav>
      {moreOpen && (
        <div id="more-menu" className={s.sheet}>
          <ul className={s.navList}>
            {extra.map((item) => (
              <li key={item.to}>
                <NavLink to={item.to} className={s.link}>
                  {item.icon}
                  {item.label}
                </NavLink>
              </li>
            ))}
            {user && (
              <li>
                <button type="button" className={s.link} onClick={signOut}>
                  Sign out
                </button>
              </li>
            )}
          </ul>
        </div>
      )}
    </div>
  )
}
