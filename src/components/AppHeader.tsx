import type { ReactNode } from 'react'
import type { MapProjection } from '../lib/mapTheme'
import { isGameScreen, type Screen } from '../state/appState'
import type { ContentMode } from '../types'
import { AuthPanel } from './AuthPanel'

interface AppHeaderProps {
  screen: Screen
  projection: MapProjection
  contentMode: ContentMode
  loading: boolean
  onProjectionChange: (projection: MapProjection) => void
  onContentChange: (mode: ContentMode) => void
  onOpenQuiz: () => void
  onOpenBlitz: () => void
  onToggleStudy: () => void
  onOpenMultiplayer: () => void
  children: ReactNode
}

export function AppHeader({
  screen, projection, contentMode, loading, onProjectionChange, onContentChange,
  onOpenQuiz, onOpenBlitz, onToggleStudy, onOpenMultiplayer, children,
}: AppHeaderProps) {
  const playing = isGameScreen(screen)
  return (
    <header className="app-header">
      <div className="brand-block">
        <p className="brand">Meridian</p>
        <p className="tagline">Learn the map by where you stumble.</p>
      </div>
      <div className="app-search-slot">{children}</div>
      <div className="header-actions">
        <div className="mode-toggle" role="group" aria-label="View mode">
          {(['globe', 'map'] as const).map((value) => (
            <button key={value} type="button" aria-pressed={projection === value}
              className={projection === value ? 'mode-btn mode-btn-active' : 'mode-btn'}
              onClick={() => onProjectionChange(value)}>
              {value === 'globe' ? '3D' : '2D'}
            </button>
          ))}
        </div>
        <div className="mode-toggle" role="group" aria-label="Quiz content">
          {(['countries', 'capitals'] as const).map((value) => (
            <button key={value} type="button" aria-pressed={contentMode === value}
              className={contentMode === value ? 'mode-btn mode-btn-active' : 'mode-btn'}
              disabled={playing} onClick={() => onContentChange(value)}
              title={playing ? 'Finish or exit the current run to switch' : `Quiz ${value}`}>
              {value === 'countries' ? 'Countries' : 'Capitals'}
            </button>
          ))}
        </div>
        <button type="button" className={screen.startsWith('quiz') ? 'overlay-btn overlay-btn-active' : 'overlay-btn'}
          onClick={onOpenQuiz} disabled={loading || screen === 'quiz'} hidden={screen === 'blitz' || screen === 'multiplayer'}>Locate</button>
        <button type="button" className={screen.startsWith('blitz') ? 'overlay-btn overlay-btn-active' : 'overlay-btn'}
          onClick={onOpenBlitz} disabled={loading || screen === 'blitz'} hidden={screen === 'quiz' || screen === 'multiplayer'}>Blitz</button>
        <button type="button" className={screen === 'study' ? 'overlay-btn overlay-btn-active' : 'overlay-btn'}
          onClick={onToggleStudy} aria-pressed={screen === 'study'} hidden={playing}>Study</button>
        <button type="button" className={screen === 'multiplayer' ? 'overlay-btn overlay-btn-active' : 'overlay-btn'}
          onClick={onOpenMultiplayer} disabled={playing} hidden={screen === 'quiz' || screen === 'blitz'}>Multiplayer</button>
        <AuthPanel />
      </div>
    </header>
  )
}
