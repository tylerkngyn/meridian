import type { MapProjection } from '../lib/mapTheme'
import type { ContentMode } from '../types'

export type Screen = 'browse' | 'quiz-setup' | 'quiz' | 'blitz-setup' | 'blitz' | 'study' | 'multiplayer'
type Game = 'quiz' | 'blitz'

export interface AppState {
  screen: Screen
  projection: MapProjection
  contentMode: ContentMode
  selectedCountry: string | null
  flyTo: { code: string; nonce: number } | null
}

export type AppAction =
  | { type: 'open-setup'; game: Game }
  | { type: 'close-setup' }
  | { type: 'start-game'; game: Game }
  | { type: 'exit-game' }
  | { type: 'toggle-study' }
  | { type: 'select-country'; code: string; fly?: boolean }
  | { type: 'close-country' }
  | { type: 'set-projection'; projection: MapProjection }
  | { type: 'set-content'; contentMode: ContentMode }
  | { type: 'user-changed' }
  | { type: 'open-multiplayer' }

export function createAppState(contentMode: ContentMode = 'countries'): AppState {
  return { screen: 'browse', projection: 'globe', contentMode, selectedCountry: null, flyTo: null }
}

export function isGameScreen(screen: Screen): boolean {
  return screen === 'quiz' || screen === 'blitz' || screen === 'multiplayer'
}

function navigate(state: AppState, screen: Screen): AppState {
  return { ...state, screen, selectedCountry: null, flyTo: null }
}

/** Navigation is exclusive; gameplay phases belong to the individual game hooks. */
export function appReducer(state: AppState, action: AppAction): AppState {
  switch (action.type) {
    case 'open-setup':
      return isGameScreen(state.screen) ? state : navigate(state, `${action.game}-setup`)
    case 'close-setup':
      return state.screen.endsWith('-setup') ? navigate(state, 'browse') : state
    case 'start-game':
      return state.screen === `${action.game}-setup` || state.screen === action.game
        ? navigate(state, action.game)
        : state
    case 'exit-game':
      return isGameScreen(state.screen) ? navigate(state, 'browse') : state
    case 'toggle-study':
      return isGameScreen(state.screen) ? state : navigate(state, state.screen === 'study' ? 'browse' : 'study')
    case 'select-country':
      if (state.screen !== 'browse' && state.screen !== 'study') return state
      return {
        ...state,
        selectedCountry: action.code,
        flyTo: action.fly && state.screen === 'browse' && state.projection === 'globe'
          ? { code: action.code, nonce: (state.flyTo?.nonce ?? 0) + 1 }
          : state.flyTo,
      }
    case 'close-country':
      return { ...state, selectedCountry: null }
    case 'set-projection':
      return { ...state, projection: action.projection, flyTo: null }
    case 'set-content':
      return isGameScreen(state.screen) ? state : { ...state, contentMode: action.contentMode, selectedCountry: null }
    case 'user-changed':
      // Multiplayer guests have a separate server-issued identity from Supabase.
      return state.screen === 'multiplayer' ? state : navigate(state, 'browse')
    case 'open-multiplayer':
      return isGameScreen(state.screen) ? state : navigate(state, 'multiplayer')
  }
}
