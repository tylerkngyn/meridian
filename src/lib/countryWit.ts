import type { RestCountryDetails } from './restCountries'

type WitCatalog = Record<string, string>

let catalogPromise: Promise<WitCatalog> | null = null
const cache = new Map<string, string>()

async function loadWits(): Promise<WitCatalog> {
  if (!catalogPromise) {
    catalogPromise = fetch('/data/country-wits.json')
      .then(async (res) => {
        if (!res.ok) throw new Error('Country wits catalog missing')
        return (await res.json()) as WitCatalog
      })
      .catch((err) => {
        catalogPromise = null
        throw err
      })
  }
  return catalogPromise
}

function fallbackWit(details: RestCountryDetails): string {
  const bits = [
    details.region && details.region !== '—' ? details.region : null,
    details.languages[0] ?? null,
    details.area >= 1_000_000
      ? 'room to roam'
      : details.area > 0 && details.area < 30_000
        ? 'compact intensity'
        : null,
  ].filter(Boolean)
  return bits.length
    ? `${bits.join(', ')} — worth a longer look.`
    : 'Worth a longer look than the map suggests.'
}

/** Unique witty one-liner per country — never includes the country name */
export async function getCountryWit(details: RestCountryDetails): Promise<string> {
  const cached = cache.get(details.code)
  if (cached) return cached

  try {
    const catalog = await loadWits()
    const wit = catalog[details.code] ?? fallbackWit(details)
    cache.set(details.code, wit)
    return wit
  } catch {
    const wit = fallbackWit(details)
    cache.set(details.code, wit)
    return wit
  }
}
