import { useEffect, useRef, useState } from 'react'
import { CountryFlag } from './CountryFlag'
import { useCountryDetails } from '../hooks/useCountryDetails'
import { formatArea, formatPopulation } from '../lib/restCountries'

const EXIT_MS = 320

interface CountryStatCardProps {
  /** Selected country, or null to close (animates out). */
  code: string | null
  onClose: () => void
  /** Prefer bottom-right when map controls occupy the left */
  placement?: 'left' | 'right'
  /** Show the dismiss control. */
  closable?: boolean
}

export function CountryStatCard({
  code,
  onClose,
  placement = 'right',
  closable = true,
}: CountryStatCardProps) {
  const [displayCode, setDisplayCode] = useState<string | null>(code)
  const [open, setOpen] = useState(false)
  const exitTimerRef = useRef(0)

  useEffect(() => {
    window.clearTimeout(exitTimerRef.current)

    if (code) {
      setDisplayCode(code)
      // Double rAF so the closed styles paint before opening.
      const frame = requestAnimationFrame(() => {
        requestAnimationFrame(() => setOpen(true))
      })
      return () => cancelAnimationFrame(frame)
    }

    setOpen(false)
    exitTimerRef.current = window.setTimeout(() => {
      setDisplayCode(null)
    }, EXIT_MS)

    return () => window.clearTimeout(exitTimerRef.current)
  }, [code])

  const { loading, error, details, wit } = useCountryDetails(displayCode)
  if (!displayCode) return null

  return (
    <aside
      className={[
        'country-stat-card',
        `country-stat-card-${placement}`,
        open ? 'country-stat-card--open' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      role="dialog"
      aria-label={details?.name ? `${details.name} details` : 'Country details'}
      aria-hidden={!open}
    >
      {closable && (
        <button
          type="button"
          className="panel-close-btn"
          onClick={onClose}
          aria-label="Close country card"
        >
          ✕
        </button>
      )}

      <div key={displayCode} className="country-stat-swap">
        {loading && (
          <div className="country-stat-loading">
            <div className="country-stat-skeleton country-stat-skeleton-title" />
            <div className="country-stat-skeleton" />
            <div className="country-stat-skeleton" />
            <div className="country-stat-skeleton country-stat-skeleton-wide" />
          </div>
        )}

        {error && !loading && (
          <div className="country-stat-body">
            <p className="panel-title">Couldn’t load</p>
            <p className="panel-copy mt-2">{error}</p>
          </div>
        )}

        {details && !loading && (
          <div className="country-stat-body">
            <div className="country-stat-header">
              <CountryFlag code={details.code} title={details.name} className="country-flag-lg" />
              <div className="min-w-0">
                <h2 className="panel-title">{details.name}</h2>
                <p className="panel-copy mt-1">
                  {details.region}
                  {details.subregion ? ` · ${details.subregion}` : ''}
                </p>
              </div>
            </div>

            {wit && <p className="country-stat-wit">{wit}</p>}

            <dl className="country-stat-grid">
              <div>
                <dt>Capital</dt>
                <dd>{details.capital}</dd>
              </div>
              <div>
                <dt>Population</dt>
                <dd>{formatPopulation(details.population)}</dd>
              </div>
              <div>
                <dt>Area</dt>
                <dd>{formatArea(details.area)}</dd>
              </div>
              <div>
                <dt>Language</dt>
                <dd>{details.languages[0] ?? '—'}</dd>
              </div>
            </dl>

            {details.languages.length > 1 && (
              <p className="country-stat-langs">
                Also spoken: {details.languages.slice(1, 4).join(', ')}
                {details.languages.length > 4 ? '…' : ''}
              </p>
            )}
          </div>
        )}
      </div>
    </aside>
  )
}
