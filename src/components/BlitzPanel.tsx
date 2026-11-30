import { SaveNotice, type SaveNoticeProps } from './SaveNotice'
import { useEffect, useRef, useState } from 'react'
import { formatBlitzTime, type BlitzPhase } from '../hooks/useBlitz'
import { fetchBlitzSessions } from '../lib/blitzSessions'
import { filterSessionsByContentMode } from '../lib/heatmap'
import type { BlitzSession, ContentMode } from '../types'

interface BlitzPanelProps extends SaveNoticeProps {
  phase: BlitzPhase
  namedCount: number
  total: number
  elapsedMs: number
  won: boolean
  contentMode?: ContentMode
  userId?: string
  onStart: () => void
  onQuit: () => void
  onReset: () => void
}

function formatRunDate(iso?: string) {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

function BlitzHistory({
  sessions,
  loading,
  contentMode,
}: {
  sessions: BlitzSession[]
  loading: boolean
  contentMode: ContentMode
}) {
  const label = contentMode === 'capitals' ? 'capitals' : 'countries'
  return (
    <div className="blitz-history">
      <h3 className="blitz-history-title">Past {label} runs</h3>
      {loading && <p className="panel-copy">Loading history…</p>}
      {!loading && sessions.length === 0 && (
        <p className="panel-copy">No runs yet — start one to build your log.</p>
      )}
      {!loading && sessions.length > 0 && (
        <ul className="blitz-history-list">
          {sessions.map((run) => (
            <li key={run.id ?? `${run.created_at}-${run.score}-${run.elapsed_ms}`}>
              <div className="blitz-history-row">
                <div className="blitz-history-main">
                  <span className="blitz-history-score">
                    {run.score}
                    <span className="blitz-total">/{run.total}</span>
                  </span>
                  <span className="blitz-history-meta">
                    {formatBlitzTime(run.elapsed_ms)} · {run.completed ? 'Cleared' : 'Quit'}
                  </span>
                </div>
                <span className="blitz-history-date">{formatRunDate(run.created_at)}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function BlitzPanel({
  phase,
  namedCount,
  total,
  elapsedMs,
  won,
  saving,
  saved,
  saveError,
  saveStatus,
  saveWarning,
  contentMode = 'countries',
  userId,
  onStart,
  onQuit,
  onReset,
}: BlitzPanelProps) {
  const [sessions, setSessions] = useState<BlitzSession[]>([])
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyError, setHistoryError] = useState<string | null>(null)
  const [plusFlash, setPlusFlash] = useState<{ id: number; amount: number } | null>(null)
  const prevNamedRef = useRef(namedCount)
  const isCapitals = contentMode === 'capitals'

  useEffect(() => {
    const prev = prevNamedRef.current
    prevNamedRef.current = namedCount
    if (phase !== 'playing' || namedCount <= prev) return
    const amount = namedCount - prev
    setPlusFlash({ id: Date.now(), amount })
  }, [namedCount, phase])

  useEffect(() => {
    if (!plusFlash) return
    const timer = window.setTimeout(() => setPlusFlash(null), 700)
    return () => window.clearTimeout(timer)
  }, [plusFlash])

  useEffect(() => {
    if (phase === 'playing' || saving) return
    let cancelled = false
    setSessions([])
    setHistoryError(null)
    if (!userId) {
      setHistoryLoading(false)
      return
    }
    setHistoryLoading(true)
    fetchBlitzSessions(userId)
      .then((rows) => {
        if (!cancelled) setSessions(filterSessionsByContentMode(rows, contentMode).slice(0, 12))
      })
      .catch((error: unknown) => {
        if (!cancelled) setHistoryError(error instanceof Error ? error.message : 'History could not be loaded.')
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false)
      })
    return () => { cancelled = true }
  }, [phase, saving, saved, userId, contentMode])

  if (phase === 'idle') {
    return (
      <div className="panel space-y-4">
        <p className="panel-copy">
          {isCapitals
            ? 'Name as many capitals as you can from the map bank. Type a capital in the search bar and press Enter. The clock runs until you finish the list or quit.'
            : 'Name as many countries as you can from the map bank. Type a name in the search bar and press Enter. The clock runs until you finish the list or quit.'}
        </p>
        <div className="panel-cta blitz-idle-cta">
          <button type="button" className="btn-primary" onClick={onStart}>
            Start
          </button>
        </div>
        {historyError && <p className="panel-copy" role="alert">{historyError}</p>}
        <BlitzHistory
          sessions={sessions}
          loading={historyLoading}
          contentMode={contentMode}
        />
      </div>
    )
  }

  if (phase === 'finished') {
    return (
      <div className="panel panel-with-close space-y-4">
        <button
          type="button"
          className="panel-close-btn"
          onClick={onReset}
          aria-label="Exit blitz"
          title="Exit blitz"
        >
          ✕
        </button>
        <h2 className="panel-title">{won ? 'Bank cleared' : 'Blitz over'}</h2>
        <p className="panel-copy">
          {won
            ? isCapitals
              ? 'You named every capital in the bank.'
              : 'You named every country in the bank.'
            : 'Jump back in whenever you want another attempt.'}
        </p>
        <dl className="stat-row">
          <div>
            <dt>Score</dt>
            <dd>
              {namedCount}
              <span className="blitz-total">/{total}</span>
            </dd>
          </div>
          <div>
            <dt>Time</dt>
            <dd>{formatBlitzTime(elapsedMs)}</dd>
          </div>
          <div>
            <dt>Result</dt>
            <dd>{won ? 'Win' : 'Quit'}</dd>
          </div>
        </dl>
        <SaveNotice saving={saving} saved={saved} saveError={saveError} saveStatus={saveStatus} saveWarning={saveWarning} />
        <div className="panel-cta">
          <button type="button" className="btn-primary" onClick={onStart}>
            Play again
          </button>
        </div>
        {historyError && <p className="panel-copy" role="alert">{historyError}</p>}
        <BlitzHistory
          sessions={sessions}
          loading={historyLoading}
          contentMode={contentMode}
        />
      </div>
    )
  }

  return (
    <div className="panel panel-with-close space-y-4">
      <button
        type="button"
        className="panel-close-btn"
        onClick={onQuit}
        aria-label="Quit blitz"
        title="Quit and save score"
      >
        ✕
      </button>
      <div>
        <h2 className="panel-title">{isCapitals ? 'Capitals Blitz' : 'Blitz'}</h2>
        <p className="panel-copy mt-1">
          {isCapitals ? 'Type a capital name, then Enter.' : 'Type a country name, then Enter.'}
        </p>
      </div>
      <dl className="stat-row">
        <div className="blitz-named-stat">
          <dt>Named</dt>
          <dd>
            {namedCount}
            <span className="blitz-total">/{total}</span>
          </dd>
          {plusFlash && (
            <span key={plusFlash.id} className="blitz-plus-one" aria-hidden>
              +{plusFlash.amount}
            </span>
          )}
        </div>
        <div>
          <dt>Time</dt>
          <dd>{formatBlitzTime(elapsedMs)}</dd>
        </div>
        <div>
          <dt>Left</dt>
          <dd>{Math.max(0, total - namedCount)}</dd>
        </div>
      </dl>
      <button type="button" className="btn-secondary" onClick={onQuit}>
        Quit & save
      </button>
    </div>
  )
}
