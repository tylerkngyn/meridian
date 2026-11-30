import { SaveNotice, type SaveNoticeProps } from './SaveNotice'
import { useState } from 'react'
import { getName } from 'i18n-iso-countries'
import {
  clampQuizQuestionCount,
  COUNTRY_BY_CODE,
  QUIZ_BANK_SIZE,
} from '../data/countries'
import type { LocatePickMode, QuizPhase } from '../hooks/useQuiz'
import type { ContentMode, Country } from '../types'
import { CountryFlag } from './CountryFlag'

const DEFAULT_QUESTION_COUNT = 10

function countryLabel(code: string | null | undefined): string | null {
  if (!code) return null
  return COUNTRY_BY_CODE[code]?.name ?? getName(code, 'en') ?? code
}

interface QuizPanelProps extends SaveNoticeProps {
  phase: QuizPhase
  current: Country | null
  index: number
  total: number
  correctCount: number
  missedCodes: string[]
  lastResult: 'correct' | 'wrong' | null
  selectedCode: string | null
  contentMode?: ContentMode
  /** How many countries exist in the user's Locate heatmap history. */
  heatmapPoolSize?: number
  onStart: (mode: LocatePickMode, questionCount: number) => void
  onNext: () => void
  onReset: () => void
}

function PanelCloseButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      className="panel-close-btn"
      onClick={onClick}
      aria-label="Exit locate"
      title="Exit locate"
    >
      ✕
    </button>
  )
}

function LocateModePicker({
  mode,
  onChange,
  heatmapPoolSize,
  questionCount,
  contentMode,
}: {
  mode: LocatePickMode
  onChange: (mode: LocatePickMode) => void
  heatmapPoolSize: number
  questionCount: number
  contentMode: ContentMode
}) {
  const heatmapReady = heatmapPoolSize > 0
  const unit = contentMode === 'capitals' ? 'capital' : 'country'
  const units = contentMode === 'capitals' ? 'capitals' : 'countries'
  const countLabel = `${questionCount} ${questionCount === 1 ? unit : units}`

  return (
    <div className="space-y-2">
      <p className="panel-copy">
        Choose how {contentMode === 'capitals' ? 'capitals' : 'countries'} are selected:
      </p>
      <div className="locate-mode-toggle" role="group" aria-label="Locate country source">
        <button
          type="button"
          className={mode === 'random' ? 'mode-btn mode-btn-active' : 'mode-btn'}
          onClick={() => onChange('random')}
        >
          Random
        </button>
        <button
          type="button"
          className={mode === 'heatmap' ? 'mode-btn mode-btn-active' : 'mode-btn'}
          onClick={() => onChange('heatmap')}
          disabled={!heatmapReady}
          title={
            heatmapReady
              ? contentMode === 'capitals'
                ? 'Prefer capitals from your Capitals Locate history'
                : 'Prefer countries from your Locate history'
              : 'Play some Random rounds first to build a heatmap'
          }
        >
          From heatmap
        </button>
      </div>
      <p className="panel-copy">
        {mode === 'random'
          ? `${countLabel} chosen at random from the ${QUIZ_BANK_SIZE}-country practice set.`
          : heatmapReady
            ? `Drawn from ${heatmapPoolSize} previously quizzed ${
                heatmapPoolSize === 1 ? unit : units
              }, favoring higher miss rates.`
            : 'No heatmap history yet — finish a Random run first.'}
      </p>
    </div>
  )
}

function QuestionCountField({
  draft,
  onDraftChange,
  onCommit,
}: {
  draft: string
  onDraftChange: (next: string) => void
  onCommit: () => void
}) {
  return (
    <label className="locate-count-field">
      <span></span>
      <span className="panel-copy">Length:</span>
      <div className="locate-count-row">
        <input
          type="number"
          className="locate-count-input"
          inputMode="numeric"
          min={1}
          max={QUIZ_BANK_SIZE}
          step={1}
          value={draft}
          onChange={(e) => onDraftChange(e.target.value)}
          onBlur={onCommit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              onCommit()
              ;(e.target as HTMLInputElement).blur()
            }
          }}
          aria-describedby="locate-count-hint"
        />
        <span id="locate-count-hint" className="panel-copy">
          1–{QUIZ_BANK_SIZE}
        </span>
      </div>
    </label>
  )
}

export function QuizPanel({
  phase,
  current,
  index,
  total,
  correctCount,
  missedCodes,
  lastResult,
  selectedCode,
  saving,
  saveError,
  saveStatus,
  saveWarning,
  saved,
  contentMode = 'countries',
  heatmapPoolSize = 0,
  onStart,
  onNext,
  onReset,
}: QuizPanelProps) {
  const [pickMode, setPickMode] = useState<LocatePickMode>('random')
  const [questionCount, setQuestionCount] = useState(DEFAULT_QUESTION_COUNT)
  const [countDraft, setCountDraft] = useState(String(DEFAULT_QUESTION_COUNT))
  const clickedName = countryLabel(selectedCode)
  const canStartHeatmap = heatmapPoolSize > 0
  const effectiveMode =
    pickMode === 'heatmap' && !canStartHeatmap ? 'random' : pickMode
  const isCapitals = contentMode === 'capitals'
  const showAnswer = phase === 'feedback' || phase === 'finished'

  const parsedDraft = Number(countDraft)
  const liveQuestionCount =
    countDraft.trim() !== '' && Number.isFinite(parsedDraft)
      ? clampQuizQuestionCount(parsedDraft)
      : questionCount

  const commitCount = () => {
    const next = clampQuizQuestionCount(Number(countDraft))
    setQuestionCount(next)
    setCountDraft(String(next))
  }

  const startWithOptions = () => {
    const count = clampQuizQuestionCount(Number(countDraft) || questionCount)
    setQuestionCount(count)
    setCountDraft(String(count))
    onStart(effectiveMode, count)
  }

  if (phase === 'idle') {
    return (
      <div className="panel space-y-4">
        <p className="panel-copy">
          {isCapitals
            ? 'You\'ll see a capital — click the country on the map that has it. Misses feed the Capitals study heatmap.'
            : 'Click the matching country on the map. Your misses feed the study heatmap.'}
        </p>
        <QuestionCountField
          draft={countDraft}
          onDraftChange={setCountDraft}
          onCommit={commitCount}
        />
        <LocateModePicker
          mode={effectiveMode}
          onChange={setPickMode}
          heatmapPoolSize={heatmapPoolSize}
          questionCount={liveQuestionCount}
          contentMode={contentMode}
        />
        <div className="panel-cta">
          <button type="button" className="btn-primary" onClick={startWithOptions}>
            Start
          </button>
        </div>
      </div>
    )
  }

  if (phase === 'finished') {
    return (
      <div className="panel panel-with-close space-y-4">
        <PanelCloseButton onClick={onReset} />
        <h2 className="panel-title">Round complete</h2>
        <p className="panel-copy">
          Score: {correctCount}/{total}
          {missedCodes.length > 0
            ? ` · Missed ${missedCodes.length} ${
                missedCodes.length === 1 ? 'country' : 'countries'
              }`
            : ' · Perfect run'}
        </p>
        <p className="panel-copy">
          Map: <span style={{ color: '#16a34a' }}>green</span> correct ·{' '}
          <span style={{ color: '#dc2626' }}>red</span> missed
        </p>
        {missedCodes.length > 0 && (
          <div className="flag-row">
            {missedCodes.map((code, i) => (
              <CountryFlag
                key={`${code}-${i}`}
                code={code}
                title={
                  isCapitals
                    ? `${countryLabel(code) ?? code} · ${COUNTRY_BY_CODE[code]?.capital ?? ''}`
                    : (countryLabel(code) ?? code)
                }
                className="country-flag-sm"
              />
            ))}
          </div>
        )}
        <SaveNotice saving={saving} saved={saved} saveError={saveError} saveStatus={saveStatus} saveWarning={saveWarning} />
        <QuestionCountField
          draft={countDraft}
          onDraftChange={setCountDraft}
          onCommit={commitCount}
        />
        <LocateModePicker
          mode={effectiveMode}
          onChange={setPickMode}
          heatmapPoolSize={heatmapPoolSize}
          questionCount={liveQuestionCount}
          contentMode={contentMode}
        />
        <div className="panel-cta">
          <button type="button" className="btn-primary" onClick={startWithOptions}>
            Play again
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="panel panel-with-close space-y-4">
      <PanelCloseButton onClick={onReset} />
      <div className="flex items-start justify-between gap-3 pr-7">
        <div className="flex min-w-0 items-center gap-3">
          {current && (!isCapitals || showAnswer) && (
            <CountryFlag
              code={current.code}
              title={current.name}
              className="country-flag-lg"
            />
          )}
          <div className="min-w-0">
            {isCapitals ? (
              <>
                <p className="panel-copy">Find the country whose capital is</p>
                <h2 className="panel-title">{current?.capital}</h2>
                {showAnswer && (
                  <p className="panel-copy mt-1">
                    Country: <span className="text-[var(--ink)]">{current?.name}</span>
                  </p>
                )}
              </>
            ) : (
              <>
                <h2 className="panel-title">Find {current?.name}</h2>
                <p className="panel-copy mt-1">
                  Capital: <span className="text-[var(--ink)]">{current?.capital}</span>
                </p>
              </>
            )}
          </div>
        </div>
        <span className="score-pill shrink-0">
          {index + 1}/{total} · {correctCount} correct
        </span>
      </div>

      {phase === 'feedback' && (
        <div className="space-y-3">
          <p
            className={
              lastResult === 'correct'
                ? 'text-sm font-medium text-[#2f6b45]'
                : 'text-sm font-medium text-[#b33a2b]'
            }
          >
            {lastResult === 'correct' ? (
              isCapitals ? (
                <>
                  Correct — {current?.capital} is the capital of {current?.name}.
                </>
              ) : (
                'Correct.'
              )
            ) : (
              <span className="inline-flex flex-wrap items-center gap-2">
                Not quite — you clicked
                {selectedCode && clickedName ? (
                  <>
                    <CountryFlag
                      code={selectedCode}
                      title={clickedName}
                      className="country-flag-sm"
                    />
                    <span>{clickedName}</span>
                  </>
                ) : (
                  ' another country'
                )}
                {isCapitals && current ? (
                  <span>
                    . Answer: {current.name} ({current.capital})
                  </span>
                ) : (
                  '.'
                )}
              </span>
            )}
          </p>
          <button type="button" className="btn-primary" onClick={onNext}>
            {index + 1 >= total
              ? 'See results'
              : isCapitals
                ? 'Next capital'
                : 'Next country'}
          </button>
        </div>
      )}

      {phase === 'playing' && (
        <p className="text-sm text-[var(--ink-muted)]">Click a country on the map.</p>
      )}
    </div>
  )
}
