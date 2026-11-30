import type { BlitzSession } from '../types'
import { sessionContentMode } from '../types'
import { supabase } from './supabase'
import { cloudSessionError, createSessionStore, fetchSessionPages } from './sessionStore'
import { isBlitzSession } from './sessionValidation'

const client = supabase
const store = createSessionStore<BlitzSession>({
  key: 'geo-blitz-local-sessions',
  validate: isBlitzSession,
  cloud: client ? {
    async insert(row) {
      const { error } = await client.from('blitz_sessions').insert({
        id: row.id,
        created_at: row.created_at,
        user_id: row.user_id,
        score: row.score,
        total: row.total,
        elapsed_ms: row.elapsed_ms,
        completed: row.completed,
        named_country_codes: row.named_country_codes,
        content_mode: sessionContentMode(row),
      })
      if (error && error.code !== '23505') throw cloudSessionError(error)
    },
    async fetch(userId) {
      return fetchSessionPages<BlitzSession>(async (from, to) => {
        const { data, error } = await client.from('blitz_sessions')
          .select('id, user_id, created_at, score, total, elapsed_ms, completed, named_country_codes, content_mode')
          .eq('user_id', userId)
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
          .range(from, to)
        if (error) throw cloudSessionError(error)
        if (!data?.every(isBlitzSession)) throw new Error('Cloud history contains invalid session data.')
        return data
      })
    },
  } : undefined,
})

export function saveBlitzSession(session: Omit<BlitzSession, 'id' | 'created_at'>) {
  return store.save({ ...session, content_mode: sessionContentMode(session) })
}

export const fetchBlitzSessions = store.fetch
