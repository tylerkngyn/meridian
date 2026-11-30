import type { Country } from '../types'
import { COUNTRY_CATALOG } from './countryCatalog.ts'

export { COUNTRY_BY_CODE, COUNTRY_BY_NUMERIC } from './countryCatalog.ts'
export const COUNTRIES: Country[] = COUNTRY_CATALOG.filter((country) => country.locateEligible)
const LOCATE_BY_CODE = Object.fromEntries(COUNTRIES.map((country) => [country.code, country]))

function shuffleInPlace<T>(pool: T[]) {
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[pool[i], pool[j]] = [pool[j], pool[i]]
  }
  return pool
}

export const QUIZ_BANK_SIZE = COUNTRIES.length

export function clampQuizQuestionCount(value: number): number {
  if (!Number.isFinite(value)) return 1
  return Math.min(QUIZ_BANK_SIZE, Math.max(1, Math.floor(value)))
}

export function pickQuizCountries(count: number): Country[] {
  const pool = shuffleInPlace([...COUNTRIES])
  return pool.slice(0, Math.min(clampQuizQuestionCount(count), pool.length))
}

export type LocatePickMode = 'random' | 'heatmap'

/**
 * Prefer previously quizzed countries, weighted by miss rate.
 * Falls back to pure random when the heatmap pool is empty.
 */
export function pickQuizCountriesFromHeatmap(
  count: number,
  missMap: Record<string, number> = {},
  askMap: Record<string, number> = {},
): Country[] {
  const n = Math.min(clampQuizQuestionCount(count), COUNTRIES.length)
  if (n <= 0) return []

  const askedCodes = Object.keys(askMap).filter((code) => (askMap[code] ?? 0) > 0)
  // Legacy: misses with no ask rows still count as quizzed.
  for (const code of Object.keys(missMap)) {
    if ((missMap[code] ?? 0) > 0 && !askedCodes.includes(code)) askedCodes.push(code)
  }

  const pool = askedCodes
    .map((code) => LOCATE_BY_CODE[code])
    .filter((c): c is Country => Boolean(c))

  if (pool.length === 0) return pickQuizCountries(n)

  const weighted = pool.map((country) => {
    const asks = Math.max(askMap[country.code] ?? 0, missMap[country.code] ?? 0, 1)
    const misses = Math.min(missMap[country.code] ?? 0, asks)
    const rate = misses / asks
    // Keep some weight even at 0% miss so cleared countries can still appear.
    const weight = 0.35 + rate ** 1.25 * (1 + Math.log2(1 + asks) * 0.25)
    return { country, weight }
  })

  const picked: Country[] = []
  const used = new Set<string>()
  const live = [...weighted]

  while (picked.length < n && live.length > 0) {
    const total = live.reduce((sum, row) => sum + row.weight, 0)
    let r = Math.random() * total
    let idx = 0
    for (; idx < live.length; idx += 1) {
      r -= live[idx].weight
      if (r <= 0) break
    }
    const pick = live[Math.min(idx, live.length - 1)]
    picked.push(pick.country)
    used.add(pick.country.code)
    live.splice(Math.min(idx, live.length - 1), 1)
  }

  if (picked.length < n) {
    const fillers = shuffleInPlace(COUNTRIES.filter((c) => !used.has(c.code)))
    for (const country of fillers) {
      if (picked.length >= n) break
      picked.push(country)
    }
  }

  return shuffleInPlace(picked)
}

export function countHeatmapPoolSize(
  missMap: Record<string, number> = {},
  askMap: Record<string, number> = {},
): number {
  const codes = new Set<string>()
  for (const [code, n] of Object.entries(askMap)) {
    if (n > 0 && LOCATE_BY_CODE[code]) codes.add(code)
  }
  for (const [code, n] of Object.entries(missMap)) {
    if (n > 0 && LOCATE_BY_CODE[code]) codes.add(code)
  }
  return codes.size
}
