import { COUNTRY_BY_CODE } from '../data/countries'
import { formatMissRate, missBandLabel } from '../lib/heatmap'
import type { AskFrequencyMap, ContentMode, MissFrequencyMap } from '../types'
import { CountryFlag } from './CountryFlag'

interface HeatmapPanelProps {
  loading: boolean
  error: string | null
  missMap: MissFrequencyMap
  askMap: AskFrequencyMap
  maxMisses: number
  sessionCount: number
  selectedCode: string | null
  contentMode?: ContentMode
  onRefresh: () => void
}

export function HeatmapPanel({
  loading,
  error,
  missMap,
  askMap,
  sessionCount,
  selectedCode,
  contentMode = 'countries',
  onRefresh,
}: HeatmapPanelProps) {
  const selected = selectedCode ? COUNTRY_BY_CODE[selectedCode] : null
  const missCount = selectedCode ? (missMap[selectedCode] ?? 0) : 0
  const askCount = selectedCode ? (askMap[selectedCode] ?? 0) : 0
  const totalMissEvents = Object.values(missMap).reduce((a, b) => a + b, 0)
  const uniqueAsked = Object.keys(askMap).length
  const isCapitals = contentMode === 'capitals'

  return (
    <div className="panel space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="panel-title">
            {isCapitals ? 'Capitals heatmap' : 'Countries heatmap'}
          </h2>
          <p className="panel-copy mt-1">
            {isCapitals
              ? 'Warm colors mark high miss rates when locating by capital. Green means asked with no misses; gray means not yet asked in Capitals mode.'
              : 'Warm colors mark high miss rates. Green means quizzed with no misses; gray means not yet asked.'}
          </p>
        </div>
        <button type="button" className="btn-ghost shrink-0" onClick={onRefresh}>
          Refresh
        </button>
      </div>

      {loading && <p className="text-sm text-[var(--ink-muted)]">Loading history…</p>}
      {error && <p className="text-sm text-[#b33a2b]">{error}</p>}

      {!loading && !error && (
        <dl className="stat-row">
          <div>
            <dt>Sessions</dt>
            <dd>{sessionCount}</dd>
          </div>
          <div>
            <dt>Miss events</dt>
            <dd>{totalMissEvents}</dd>
          </div>
          <div>
            <dt>Quizzed</dt>
            <dd>{uniqueAsked}</dd>
          </div>
        </dl>
      )}

      <div className="legend" aria-hidden>
        <span className="legend-swatch" style={{ background: '#F1F5F9' }} />
        <span>Untested</span>
        <span className="legend-swatch" style={{ background: '#BBF7D0' }} />
        <span>0%</span>
        <span className="legend-swatch" style={{ background: '#fec45c' }} />
        <span>~50%</span>
        <span className="legend-swatch" style={{ background: '#bd0026' }} />
        <span>100%</span>
      </div>

      {selected ? (
        <div className="detail-block">
          <div className="flex items-center gap-3">
            <CountryFlag code={selected.code} title={selected.name} className="country-flag-lg" />
            <div>
              <h3 className="text-lg text-[var(--ink)]">
                {isCapitals ? selected.capital : selected.name}
              </h3>
              <p className="mt-1 text-sm text-[var(--ink-muted)]">
                {isCapitals
                  ? `Country: ${selected.name} · Code: ${selected.code}`
                  : `Capital: ${selected.capital} · Code: ${selected.code}`}
              </p>
            </div>
          </div>
          <p className="mt-3 text-sm text-[var(--ink)]">
            <strong>{missCount}</strong> miss{missCount === 1 ? '' : 'es'} ·{' '}
            <strong>{askCount}</strong> quiz{askCount === 1 ? '' : 'zes'}
            {` · ${formatMissRate(missCount, askCount)}`}
            {` · ${missBandLabel(missCount, askCount)}`}
          </p>
        </div>
      ) : (
        <p className="text-sm text-[var(--ink-muted)]">
          {isCapitals
            ? 'Click a country to see its capital miss rate and quiz count.'
            : 'Click a country to see its miss rate and quiz count.'}
        </p>
      )}
    </div>
  )
}
