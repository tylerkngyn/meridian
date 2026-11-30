import { useCallback, useEffect, useReducer, useState } from 'react'
import { AppHeader } from './components/AppHeader'
import { BlitzPanel } from './components/BlitzPanel'
import {
  CountrySearch,
  type CountrySearchItem,
} from './components/CountrySearch'
import { CountryStatCard } from './components/CountryStatCard'
import { HeatmapPanel } from './components/HeatmapPanel'
import { PanelModal } from './components/PanelModal'
import { QuizPanel } from './components/QuizPanel'
import { WorldMap } from './components/WorldMap'
import { useAuth } from './hooks/useAuth'
import { countHeatmapPoolSize } from './data/countries'
import { useBlitz } from './hooks/useBlitz'
import { useMissStats } from './hooks/useMissStats'
import { useQuiz, type LocatePickMode } from './hooks/useQuiz'
import { MAP_COUNTRIES } from './data/countryCatalog'
import { appReducer, createAppState, isGameScreen } from './state/appState'
import type { AppMode, ContentMode } from './types'

const CONTENT_MODE_KEY = 'meridian-content-mode'

function readStoredContentMode(): ContentMode {
  try {
    const raw = localStorage.getItem(CONTENT_MODE_KEY)
    if (raw === 'capitals') return 'capitals'
  } catch {
    // ignore
  }
  return 'countries'
}

export default function App() {
  const { user, loading: authLoading } = useAuth()
  const [state, dispatch] = useReducer(appReducer, undefined, () => createAppState(readStoredContentMode()))
  const { screen, projection, contentMode, selectedCountry, flyTo } = state
  const [blitzError, setBlitzError] = useState<string | null>(null)
  const quiz = useQuiz(user?.id)
  const blitz = useBlitz(user?.id)
  const missStats = useMissStats(user?.id, contentMode)
  const { refresh } = missStats
  const quizLive = screen === 'quiz'
  const blitzLive = screen === 'blitz'
  const studyOn = screen === 'study'
  const browseMode = screen === 'browse'
  const quizLaunchOpen = screen === 'quiz-setup'
  const blitzLaunchOpen = screen === 'blitz-setup'
  const contentLocked = isGameScreen(screen)
  const mode: AppMode = studyOn ? 'heatmap' : blitzLive ? 'blitz' : 'quiz'
  const heatmapPoolSize = countHeatmapPoolSize(missStats.missMap, missStats.askMap)

  const closeQuizLaunch = useCallback(() => dispatch({ type: 'close-setup' }), [])
  const closeBlitzLaunch = closeQuizLaunch
  const closeBrowseCountry = useCallback(() => dispatch({ type: 'close-country' }), [])

  // Effects synchronize external state; mode changes happen only in event handlers.
  useEffect(() => {
    try {
      localStorage.setItem(CONTENT_MODE_KEY, contentMode)
    } catch {
      // The preference is optional; gameplay remains available without storage.
    }
  }, [contentMode])

  useEffect(() => {
    dispatch({ type: 'user-changed' })
  }, [user?.id])

  useEffect(() => {
    if (!blitzError) return
    const timer = window.setTimeout(() => setBlitzError(null), 2200)
    return () => window.clearTimeout(timer)
  }, [blitzError])

  useEffect(() => {
    if (quiz.phase === 'finished' && quiz.saved) refresh()
  }, [quiz.phase, quiz.saved, refresh])

  function openQuizLaunch() {
    if (contentLocked || authLoading) return
    quiz.reset()
    blitz.reset()
    refresh()
    dispatch({ type: 'open-setup', game: 'quiz' })
  }

  function openBlitzLaunch() {
    if (contentLocked || authLoading) return
    quiz.reset()
    blitz.reset()
    setBlitzError(null)
    dispatch({ type: 'open-setup', game: 'blitz' })
  }

  function startQuiz(pickMode: LocatePickMode = 'random', questionCount = 10) {
    if (screen !== 'quiz-setup' && screen !== 'quiz') return
    blitz.reset()
    quiz.startGame(pickMode, missStats.missMap, missStats.askMap, questionCount, contentMode)
    dispatch({ type: 'start-game', game: 'quiz' })
  }

  function startBlitz() {
    if (screen !== 'blitz-setup' && screen !== 'blitz') return
    quiz.reset()
    setBlitzError(null)
    blitz.startGame(MAP_COUNTRIES, contentMode)
    dispatch({ type: 'start-game', game: 'blitz' })
  }

  function exitGame() {
    quiz.reset()
    blitz.reset()
    setBlitzError(null)
    dispatch({ type: 'exit-game' })
  }

  function toggleStudy() {
    if (contentLocked) return
    quiz.reset()
    blitz.reset()
    refresh()
    dispatch({ type: 'toggle-study' })
  }

  function handleCountrySelect(code: string, opts?: { fly?: boolean }) {
    if (quizLive) quiz.answer(code)
    else dispatch({ type: 'select-country', code, fly: opts?.fly })
  }

  function handleSearchSelect(country: CountrySearchItem) {
    handleCountrySelect(country.code, { fly: true })
  }

  function handleBlitzGuess(raw: string) {
    const result = blitz.submitGuess(raw)
    setBlitzError(result.ok ? null : result.error)
    return result.ok
  }

  const mapInteractive = browseMode || studyOn || (quizLive && quiz.phase === 'playing')
  const showSidePanel = quizLive || studyOn || blitzLive

  return (
    <div className="app-root">
      <div className="globe-stage">
        <WorldMap
          projection={projection}
          mode={mode}
          missMap={missStats.missMap}
          askMap={missStats.askMap}
          maxMisses={missStats.maxMisses}
          targetCode={
            quizLive && quiz.phase !== 'finished' ? (quiz.current?.code ?? null) : null
          }
          selectedCode={
            quizLive && quiz.phase !== 'finished'
              ? quiz.selectedCode
              : blitzLive
                ? blitz.lastNamedCode
                : selectedCountry
          }
          lastResult={
            quizLive && quiz.phase !== 'finished' ? quiz.lastResult : null
          }
          interactive={mapInteractive}
          showHoverNames={
            browseMode ||
            quiz.phase === 'finished' ||
            blitz.phase === 'finished' ||
            blitz.phase === 'playing'
          }
          capitalHoverHints={browseMode || contentMode === 'capitals'}
          showCapitalMarker={browseMode}
          hoverNameCodes={blitz.phase === 'playing' ? blitz.namedCodes : undefined}
          flyToCode={flyTo?.code ?? null}
          flyToNonce={flyTo?.nonce ?? 0}
          namedCodes={blitzLive ? blitz.namedCodes : []}
          resultCorrectCodes={quiz.phase === 'finished' ? quiz.correctCodes : []}
          resultMissedCodes={quiz.phase === 'finished' ? quiz.missedCodes : []}
          onCountryClick={(code) => {
            handleCountrySelect(code)
          }}
        />
      </div>

      <AppHeader
        screen={screen}
        projection={projection}
        contentMode={contentMode}
        loading={authLoading}
        onProjectionChange={(next) => dispatch({ type: 'set-projection', projection: next })}
        onContentChange={(next) => dispatch({ type: 'set-content', contentMode: next })}
        onOpenQuiz={openQuizLaunch}
        onOpenBlitz={openBlitzLaunch}
        onToggleStudy={toggleStudy}
      >
        {browseMode && <CountrySearch onSelect={handleSearchSelect} />}
        {blitzLive && blitz.phase === 'playing' && (
          <CountrySearch variant="blitz" contentMode={contentMode} error={blitzError} onGuess={handleBlitzGuess} />
        )}
      </AppHeader>

      <CountryStatCard
        code={browseMode ? selectedCountry : null}
        placement="right"
        onClose={closeBrowseCountry}
      />

      {showSidePanel && (
        <aside className="side-panel">
          {quizLive ? (
            <QuizPanel
              phase={quiz.phase}
              current={quiz.current}
              index={quiz.index}
              total={quiz.total}
              correctCount={quiz.correctCount}
              missedCodes={quiz.missedCodes}
              lastResult={quiz.lastResult}
              selectedCode={quiz.selectedCode}
              saving={quiz.saving}
              saveError={quiz.saveError}
              saved={quiz.saved}
              saveStatus={quiz.saveStatus}
              saveWarning={quiz.saveWarning}
              contentMode={contentMode}
              heatmapPoolSize={heatmapPoolSize}
              onStart={startQuiz}
              onNext={quiz.nextQuestion}
              onReset={exitGame}
            />
          ) : blitzLive ? (
            <BlitzPanel
              phase={blitz.phase}
              namedCount={blitz.namedCount}
              total={blitz.total}
              elapsedMs={blitz.elapsedMs}
              won={blitz.won}
              saving={blitz.saving}
              saved={blitz.saved}
              saveStatus={blitz.saveStatus}
              saveWarning={blitz.saveWarning}
              saveError={blitz.saveError}
              contentMode={contentMode}
              userId={user?.id}
              onStart={startBlitz}
              onQuit={blitz.quit}
              onReset={exitGame}
            />
          ) : (
            <HeatmapPanel
              loading={missStats.loading}
              error={missStats.error}
              missMap={missStats.missMap}
              askMap={missStats.askMap}
              maxMisses={missStats.maxMisses}
              sessionCount={missStats.sessions.length}
              selectedCode={selectedCountry}
              contentMode={contentMode}
              onRefresh={missStats.refresh}
            />
          )}
        </aside>
      )}

      <PanelModal open={quizLaunchOpen && !quizLive} title="Locate" onClose={closeQuizLaunch}>
        <QuizPanel
          phase="idle"
          current={null}
          index={0}
          total={10}
          correctCount={0}
          missedCodes={[]}
          lastResult={null}
          selectedCode={null}
          saving={false}
          saveError={null}
          saved={false}
          contentMode={contentMode}
          heatmapPoolSize={heatmapPoolSize}
          onStart={startQuiz}
          onNext={() => undefined}
          onReset={closeQuizLaunch}
        />
      </PanelModal>

      <PanelModal open={blitzLaunchOpen && !blitzLive} title="Blitz" onClose={closeBlitzLaunch}>
        <BlitzPanel
          phase="idle"
          namedCount={0}
          total={
            contentMode === 'capitals'
              ? MAP_COUNTRIES.filter((c) => c.capital).length
              : MAP_COUNTRIES.length
          }
          elapsedMs={0}
          won={false}
          saving={false}
          saved={false}
          saveError={null}
          contentMode={contentMode}
          userId={user?.id}
          onStart={startBlitz}
          onQuit={closeBlitzLaunch}
          onReset={closeBlitzLaunch}
        />
      </PanelModal>
    </div>
  )
}
