import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { MAP_COUNTRIES } from '../data/countryCatalog'
import type { ContentMode } from '../types'

export interface CountrySearchItem {
  code: string
  name: string
  numericId: string
}

interface CountrySearchProps {
  onSelect?: (country: CountrySearchItem) => void
  /** Blitz: submit typed name with Enter. Return true to clear the input. */
  onGuess?: (raw: string) => boolean | void
  variant?: 'browse' | 'blitz'
  /** Blitz only — countries vs capitals prompt copy. */
  contentMode?: ContentMode
  error?: string | null
  disabled?: boolean
}

function normalize(value: string) {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
}

export function CountrySearch({
  onSelect,
  onGuess,
  variant = 'browse',
  contentMode = 'countries',
  error = null,
  disabled = false,
}: CountrySearchProps) {
  const listId = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const isBlitz = variant === 'blitz'
  const blitzLabel = contentMode === 'capitals' ? 'capital' : 'country'

  const countries = MAP_COUNTRIES

  const results = useMemo(() => {
    if (isBlitz) return []
    const q = normalize(query)
    if (!q) return countries.slice(0, 8)
    return countries
      .filter((c) => {
        const name = normalize(c.name)
        const code = normalize(c.code)
        return name.includes(q) || code.includes(q) || name.split(/\s+/).some((w) => w.startsWith(q))
      })
      .slice(0, 10)
  }, [countries, query, isBlitz])

  useEffect(() => {
    setActiveIndex(0)
  }, [query, open])

  useEffect(() => {
    if (!isBlitz) return
    inputRef.current?.focus()
  }, [isBlitz])

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    return () => window.removeEventListener('pointerdown', onPointerDown)
  }, [])

  const choose = (country: CountrySearchItem) => {
    onSelect?.(country)
    setQuery(country.name)
    setOpen(false)
  }

  return (
    <div
      ref={rootRef}
      className={[
        'country-search',
        disabled ? 'country-search--disabled' : '',
        isBlitz ? 'country-search--blitz' : '',
        error ? 'country-search--error' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <label className="sr-only" htmlFor={`${listId}-input`}>
        {isBlitz ? `Name a ${blitzLabel}` : 'Search countries'}
      </label>
      <input
        ref={inputRef}
        id={`${listId}-input`}
        type="search"
        className="country-search-input"
        placeholder={isBlitz ? `Name a ${blitzLabel}…` : 'Search countries…'}
        value={query}
        disabled={disabled}
        autoComplete="off"
        spellCheck={false}
        role={isBlitz ? 'textbox' : 'combobox'}
        aria-expanded={isBlitz ? undefined : open}
        aria-controls={isBlitz ? undefined : `${listId}-list`}
        aria-autocomplete={isBlitz ? undefined : 'list'}
        aria-invalid={Boolean(error)}
        aria-activedescendant={
          !isBlitz && open && results[activeIndex]
            ? `${listId}-option-${results[activeIndex].code}`
            : undefined
        }
        onChange={(event) => {
          setQuery(event.target.value)
          if (!isBlitz) setOpen(true)
        }}
        onFocus={() => {
          if (!isBlitz) setOpen(true)
        }}
        onKeyDown={(event) => {
          if (isBlitz) {
            if (event.key === 'Enter') {
              event.preventDefault()
              const value = query.trim()
              if (!value) return
              const clear = onGuess?.(value)
              if (clear !== false) setQuery('')
            }
            return
          }

          if (!open && (event.key === 'ArrowDown' || event.key === 'Enter')) {
            setOpen(true)
            return
          }
          if (event.key === 'Escape') {
            setOpen(false)
            return
          }
          if (!results.length) return
          if (event.key === 'ArrowDown') {
            event.preventDefault()
            setActiveIndex((i) => Math.min(i + 1, results.length - 1))
          } else if (event.key === 'ArrowUp') {
            event.preventDefault()
            setActiveIndex((i) => Math.max(i - 1, 0))
          } else if (event.key === 'Enter') {
            event.preventDefault()
            const hit = results[activeIndex]
            if (hit) choose(hit)
          }
        }}
      />
      {error && <p className="country-search-error">{error}</p>}
      {!isBlitz && open && !disabled && results.length > 0 && (
        <ul id={`${listId}-list`} className="country-search-results" role="listbox">
          {results.map((country, index) => (
            <li key={country.code} role="presentation">
              <button
                id={`${listId}-option-${country.code}`}
                type="button"
                role="option"
                aria-selected={index === activeIndex}
                className={
                  index === activeIndex
                    ? 'country-search-option country-search-option-active'
                    : 'country-search-option'
                }
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => choose(country)}
              >
                <span className="country-search-option-name">{country.name}</span>
                <span className="country-search-option-code">{country.code}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {!isBlitz && open && !disabled && query && results.length === 0 && (
        <div className="country-search-empty">No countries match</div>
      )}
    </div>
  )
}
