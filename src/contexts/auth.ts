import { createContext } from 'react'
import type { Session, User } from '@supabase/supabase-js'

export type AuthUser = Pick<User, 'id' | 'email' | 'is_anonymous'>

export interface AuthContextValue {
  user: AuthUser | null
  session: Session | null
  loading: boolean
  isConfigured: boolean
  isGuest: boolean
  signUp: (email: string, password: string) => Promise<string | null>
  signIn: (email: string, password: string) => Promise<string | null>
  signInAsGuest: () => Promise<string | null>
  signOut: () => Promise<string | null>
}

export const AuthContext = createContext<AuthContextValue | null>(null)
