import { createContext } from 'react'

export interface User {
  name: string
  email: string
}

export type AuthState =
  | { status: 'signedIn'; user: User }
  | { status: 'signedOut' }
  | { status: 'unavailable'; reason: string }

export interface Auth {
  state: AuthState
  signIn: () => void
  signOut: () => void
}

export const AuthContext = createContext<Auth | null>(null)
