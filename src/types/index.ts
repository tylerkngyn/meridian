export type AppMode = 'quiz' | 'heatmap' | 'blitz'

/** What the player is quizzed on — countries (default) vs capitals. */
export type ContentMode = 'countries' | 'capitals'

export interface Country {
  /** ISO 3166-1 alpha-2 */
  code: string
  /** ISO 3166-1 numeric (matches world-atlas feature ids) */
  numericId: string
  name: string
  capital: string
}

export interface GameSession {
  id?: string
  user_id: string
  created_at?: string
  total_questions: number
  correct_answers: number
  missed_country_codes: string[]
  /** Countries presented as Locate targets this session (may include repeats). */
  asked_country_codes?: string[]
  /** Older sessions without this field are treated as countries. */
  content_mode?: ContentMode
}

export interface BlitzSession {
  id?: string
  user_id: string
  created_at?: string
  score: number
  total: number
  elapsed_ms: number
  completed: boolean
  named_country_codes: string[]
  /** Older sessions without this field are treated as countries. */
  content_mode?: ContentMode
}

/** Resolve content mode with backward-compatible default. */
export function sessionContentMode(
  session: { content_mode?: ContentMode | null },
): ContentMode {
  return session.content_mode === 'capitals' ? 'capitals' : 'countries'
}

export interface MissStat {
  countryCode: string
  missCount: number
}

export type MissFrequencyMap = Record<string, number>
/** Times a country was presented as a Locate target. */
export type AskFrequencyMap = Record<string, number>
