import type { ContentMode } from '../types'

export interface BlitzCountry {
  code: string
  name: string
  capital?: string
}

export function normalizeBlitzGuess(value: string) {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Common alternate spellings / shorthand → ISO code */
const ALIASES: Record<string, string> = {
  usa: 'US',
  us: 'US',
  'united states': 'US',
  'united states of america': 'US',
  america: 'US',
  uk: 'GB',
  'u k': 'GB',
  'united kingdom': 'GB',
  britain: 'GB',
  'great britain': 'GB',
  england: 'GB',
  russia: 'RU',
  'russian federation': 'RU',
  'south korea': 'KR',
  'north korea': 'KP',
  'czech republic': 'CZ',
  czechia: 'CZ',
  'ivory coast': 'CI',
  "cote divoire": 'CI',
  'cote d ivoire': 'CI',
  swaziland: 'SZ',
  eswatini: 'SZ',
  'east timor': 'TL',
  'timor leste': 'TL',
  tobago: 'TT',
  trinidad: 'TT',
  'trinidad and tobago': 'TT',
  uae: 'AE',
  'united arab emirates': 'AE',
  vatican: 'VA',
  'vatican city': 'VA',
  'democratic republic of congo': 'CD',
  'dr congo': 'CD',
  drc: 'CD',
  congo: 'CG',
  'republic of congo': 'CG',
  burma: 'MM',
  myanmar: 'MM',
  persia: 'IR',
  holland: 'NL',
  netherlands: 'NL',
  'n cyprus': 'XA',
  'northern cyprus': 'XA',
  somaliland: 'XL',
  kosovo: 'XK',
}

export type BlitzGuessResult =
  | { ok: true; code: string; name: string }
  | { ok: false; error: string }

export function prepareBlitzBank(bank: BlitzCountry[], contentMode: ContentMode): BlitzCountry[] {
  const unique = new Map<string, BlitzCountry>()
  for (const item of bank) {
    if (!item.code || unique.has(item.code)) continue
    if (contentMode === 'capitals' && !item.capital?.trim()) continue
    unique.set(item.code, item)
  }
  return [...unique.values()].sort((a, b) =>
    contentMode === 'capitals'
      ? (a.capital ?? '').localeCompare(b.capital ?? '')
      : a.name.localeCompare(b.name),
  )
}

export function matchBlitzGuess(
  raw: string,
  bank: BlitzCountry[],
  namedCodes: ReadonlySet<string>,
  contentMode: ContentMode,
): BlitzGuessResult {
  const query = normalizeBlitzGuess(raw)
  if (!query) {
    return { ok: false, error: contentMode === 'capitals' ? 'Type a capital name' : 'Type a country name' }
  }

  let match: BlitzCountry | undefined
  if (contentMode === 'capitals') {
    const candidates = bank.filter((country) => country.capital && normalizeBlitzGuess(country.capital) === query)
    // Repeated capital names can be entered once for each country that shares them.
    match = candidates.find((country) => !namedCodes.has(country.code))
    if (!match) return { ok: false, error: candidates.length ? 'Already named' : 'Not in the capital list' }
  } else {
    match = bank.find((country) => normalizeBlitzGuess(country.name) === query)
    if (!match && ALIASES[query]) match = bank.find((country) => country.code === ALIASES[query])
    if (!match) return { ok: false, error: 'Not in the country list' }
    if (namedCodes.has(match.code)) return { ok: false, error: 'Already named' }
  }

  return {
    ok: true,
    code: match.code,
    name: contentMode === 'capitals' ? (match.capital ?? match.name) : match.name,
  }
}

export function formatBlitzTime(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000))
  const m = Math.floor(totalSec / 60)
  const s = totalSec % 60
  return `${m}:${s.toString().padStart(2, '0')}`
}
