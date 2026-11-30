import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import type { Session } from '@supabase/supabase-js'
import { AuthContext, type AuthContextValue, type AuthUser } from './auth'
import { isSupabaseConfigured, supabase } from '../lib/supabase'

const GUEST_KEY = 'geo-quiz-guest-user'

let memoryGuest: AuthUser | null = null

function ensureLocalGuest(): AuthUser {
  if (memoryGuest) return memoryGuest
  try {
    const existing = localStorage.getItem(GUEST_KEY)
    const id = existing || `guest-${crypto.randomUUID()}`
    localStorage.setItem(GUEST_KEY, id)
    memoryGuest = { id, is_anonymous: true }
  } catch {
    // Gameplay still works when browser storage is unavailable; saves report failures.
    memoryGuest = { id: `guest-${crypto.randomUUID()}`, is_anonymous: true }
  }
  return memoryGuest
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null)
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!supabase || !isSupabaseConfigured) {
      setUser(ensureLocalGuest())
      setLoading(false)
      return
    }

    let mounted = true

    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return
      setSession(data.session)
      setUser(data.session?.user ?? null)
      setLoading(false)
    }).catch(() => {
      if (mounted) setLoading(false)
    })

    const { data: sub } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next)
      setUser(next?.user ?? null)
      setLoading(false)
    })

    return () => {
      mounted = false
      sub.subscription.unsubscribe()
    }
  }, [])

  const signUp = useCallback(async (email: string, password: string) => {
    if (!supabase) return 'Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.'
    const { error } = await supabase.auth.signUp({ email, password })
    return error?.message ?? null
  }, [])

  const signIn = useCallback(async (email: string, password: string) => {
    if (!supabase) return 'Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.'
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    return error?.message ?? null
  }, [])

  const signInAsGuest = useCallback(async () => {
    if (!supabase || !isSupabaseConfigured) {
      setUser(ensureLocalGuest())
      return null
    }
    const { error } = await supabase.auth.signInAnonymously()
    return error?.message ?? null
  }, [])

  const signOut = useCallback(async () => {
    if (supabase && isSupabaseConfigured) {
      const { error } = await supabase.auth.signOut()
      if (error) return error.message
    }
    // Keep the local guest identity so signing back in restores browser history.
    setUser(null)
    setSession(null)
    return null
  }, [])

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      session,
      loading,
      isConfigured: isSupabaseConfigured,
      isGuest: Boolean(user && (user.is_anonymous || user.id.startsWith('guest-'))),
      signUp,
      signIn,
      signInAsGuest,
      signOut,
    }),
    [user, session, loading, signUp, signIn, signInAsGuest, signOut],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
