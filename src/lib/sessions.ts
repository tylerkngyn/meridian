import type { GameSession } from '../types'
import { sessionContentMode } from '../types'
import { supabase } from './supabase'
import { cloudSessionError, createSessionStore, fetchSessionPages } from './sessionStore'
import { isGameSession } from './sessionValidation'

const client = supabase
const store = createSessionStore<GameSession>({
  key: 'geo-quiz-local-sessions',
  validate: isGameSession,
  cloud: client ? {
    async insert(row) {
      const { error } = await client.from('game_sessions').insert({
        id: row.id,
        created_at: row.created_at,
        user_id: row.user_id,
        total_questions: row.total_questions,
        correct_answers: row.correct_answers,
        missed_country_codes: row.missed_country_codes,
        asked_country_codes: row.asked_country_codes ?? [],
        content_mode: sessionContentMode(row),
      })
      // The same stable ID may already exist if a previous response was lost.
      if (error && error.code !== '23505') throw cloudSessionError(error)
    },
    async fetch(userId) {
      return fetchSessionPages<GameSession>(async (from, to) => {
        const { data, error } = await client.from('game_sessions')
          .select('id, user_id, created_at, total_questions, correct_answers, missed_country_codes, asked_country_codes, content_mode')
          .eq('user_id', userId)
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
          .range(from, to)
        if (error) throw cloudSessionError(error)
        if (!data?.every(isGameSession)) throw new Error('Cloud history contains invalid session data.')
        return data
      })
    },
  } : undefined,
})

export function saveGameSession(session: Omit<GameSession, 'id' | 'created_at'>) {
  return store.save({ ...session, content_mode: sessionContentMode(session) })
}

export const fetchUserSessions = store.fetch
