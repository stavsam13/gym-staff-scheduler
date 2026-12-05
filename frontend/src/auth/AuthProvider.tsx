import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { setTokenGetter } from '../api/client'
import { config } from '../config'
import { AuthContext, type AuthState, type User } from './context'

const DEMO_USER: User = { name: 'Demo manager', email: 'manager@example.com' }

/**
 * Who is signed in. Development and tests use a demo manager ("mock" mode); the real
 * Cognito managed login (passkey + authenticator code) is wired in with hosting, in
 * Phase 3l, behind this same interface.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const mode = config.authMode
  const [state, setState] = useState<AuthState>(() =>
    mode === 'mock'
      ? { status: 'signedIn', user: DEMO_USER }
      : { status: 'unavailable', reason: 'Sign-in with your gym account arrives with hosting.' },
  )

  useEffect(() => {
    setTokenGetter(async () => (state.status === 'signedIn' && mode === 'mock' ? 'mock-token' : null))
  }, [state, mode])

  const signIn = useCallback(() => {
    if (mode === 'mock') setState({ status: 'signedIn', user: DEMO_USER })
  }, [mode])
  const signOut = useCallback(() => setState({ status: 'signedOut' }), [])

  const value = useMemo(() => ({ state, signIn, signOut }), [state, signIn, signOut])
  return <AuthContext value={value}>{children}</AuthContext>
}
