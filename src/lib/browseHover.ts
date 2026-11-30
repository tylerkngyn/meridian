import CAPITAL_COORDS from '../data/capitalCoords.json'
import MAP_EXTRA_CAPITALS from '../data/mapExtraCapitals.json'
import { COUNTRY_BY_CODE } from '../data/countries'

/** Static [lat, lng] by ISO A2 — quiz bank + Natural Earth map countries (no runtime fetch). */
const COORDS = CAPITAL_COORDS as Record<string, number[]>
/** Capital names for map countries outside the quiz bank. */
const EXTRA_CAPITALS = MAP_EXTRA_CAPITALS as Record<string, string>

export type BrowseHoverParts = {
  name: string
  capital?: string
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** Capital name for browse labels: quiz bank first, then map extras. */
export function getBrowseCapitalName(code: string | undefined | null): string | undefined {
  if (!code) return undefined
  const key = code.toUpperCase()
  const fromQuiz = COUNTRY_BY_CODE[key]?.capital?.trim()
  if (fromQuiz) return fromQuiz
  const fromExtra = EXTRA_CAPITALS[key]?.trim()
  return fromExtra || undefined
}

/** Country + optional capital for hover tooltips (browse / Capitals mode). */
export function getBrowseHoverParts(
  code: string | undefined,
  fallbackName: string,
): BrowseHoverParts {
  const key = code?.toUpperCase()
  const country = key ? COUNTRY_BY_CODE[key] : undefined
  const name = country?.name ?? fallbackName
  const capital = getBrowseCapitalName(key)
  return capital ? { name, capital } : { name }
}

/** Plain-text fallback: two lines when capital known. */
export function formatBrowseHoverLabel(
  code: string | undefined,
  fallbackName: string,
): string {
  const { name, capital } = getBrowseHoverParts(code, fallbackName)
  return capital ? `${name}\n${capital}` : name
}

/** HTML for globe.gl polygonLabel — country, then capital underneath. */
export function formatBrowseHoverLabelHtml(
  code: string | undefined,
  fallbackName: string,
): string {
  const { name, capital } = getBrowseHoverParts(code, fallbackName)
  if (!capital) return escapeHtml(name)
  return (
    `<div class="map-hover-country">${escapeHtml(name)}</div>` +
    `<div class="map-hover-capital">${escapeHtml(capital)}</div>`
  )
}

/** ISO code for the browse-selection capital marker (selected country only). */
export function browseCapitalMarkerCode(
  showMarker: boolean,
  selectedCode: string | null | undefined,
): string | null {
  if (!showMarker || !selectedCode) return null
  return selectedCode
}

/** Capital lat/lng for browse selection marker; null if unknown. */
export function getCapitalLatLng(
  code: string | undefined | null,
): [number, number] | null {
  if (!code) return null
  const pair = COORDS[code.toUpperCase()]
  if (!pair || pair.length < 2) return null
  const [lat, lng] = pair
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
  return [lat, lng]
}
