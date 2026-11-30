import type { ContentMode, Country } from '../types'

export type QuizPhase = 'idle' | 'playing' | 'feedback' | 'finished'

export interface QuizState {
  phase: QuizPhase
  deck: Country[]
  index: number
  correctCount: number
  missedCodes: string[]
  lastResult: 'correct' | 'wrong' | null
  selectedCode: string | null
  contentMode: ContentMode
}

export const initialQuizState: QuizState = {
  phase: 'idle',
  deck: [],
  index: 0,
  correctCount: 0,
  missedCodes: [],
  lastResult: null,
  selectedCode: null,
  contentMode: 'countries',
}

export type QuizAction =
  | { type: 'start'; deck: Country[]; contentMode: ContentMode }
  | { type: 'answer'; code: string }
  | { type: 'next' }
  | { type: 'reset' }

export function quizReducer(state: QuizState, action: QuizAction): QuizState {
  switch (action.type) {
    case 'start':
      return {
        ...initialQuizState,
        phase: action.deck.length ? 'playing' : 'idle',
        deck: action.deck,
        contentMode: action.contentMode,
      }
    case 'answer': {
      const current = state.deck[state.index]
      if (state.phase !== 'playing' || !current) return state
      const correct = action.code === current.code
      return {
        ...state,
        phase: 'feedback',
        selectedCode: action.code,
        lastResult: correct ? 'correct' : 'wrong',
        correctCount: state.correctCount + (correct ? 1 : 0),
        missedCodes: correct ? state.missedCodes : [...state.missedCodes, current.code],
      }
    }
    case 'next':
      if (state.phase !== 'feedback') return state
      if (state.index + 1 >= state.deck.length) return { ...state, phase: 'finished' }
      return {
        ...state,
        phase: 'playing',
        index: state.index + 1,
        lastResult: null,
        selectedCode: null,
      }
    case 'reset':
      return initialQuizState
  }
}
