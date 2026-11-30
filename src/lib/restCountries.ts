export interface RestCountryDetails {
  code: string
  name: string
  officialName: string
  capital: string
  region: string
  subregion: string
  population: number
  area: number
  languages: string[]
  flagPng?: string
  flagSvg?: string
}

type CountryStatsFile = Record<string, RestCountryDetails>

let catalogPromise: Promise<CountryStatsFile> | null = null

async function loadCatalog(): Promise<CountryStatsFile> {
  if (!catalogPromise) {
    catalogPromise = fetch('/data/country-stats.json')
      .then(async (res) => {
        if (!res.ok) throw new Error('Country stats catalog missing')
        return (await res.json()) as CountryStatsFile
      })
      .catch((err) => {
        catalogPromise = null
        throw err
      })
  }
  return catalogPromise
}

const cache = new Map<string, RestCountryDetails>()

/**
 * Load country details from the local catalog.
 * (REST Countries v3/v4 were deprecated; v5 requires an API key.)
 */
export async function fetchCountryDetails(code: string): Promise<RestCountryDetails> {
  const key = code.toUpperCase()
  const cached = cache.get(key)
  if (cached) return cached

  const catalog = await loadCatalog()
  const details = catalog[key]
  if (!details) {
    throw new Error(`No details available for ${key}`)
  }

  const normalized: RestCountryDetails = {
    ...details,
    code: key,
    languages: details.languages ?? [],
  }

  cache.set(key, normalized)
  return normalized
}

export function formatPopulation(n: number): string {
  if (!n) return '—'
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`
  return n.toLocaleString()
}

export function formatArea(n: number): string {
  if (!n) return '—'
  return `${Math.round(n).toLocaleString()} km²`
}
