import { scaleSequential } from 'd3-scale'
import { interpolateYlOrRd } from './interpolate.ts'
import type {
  AskFrequencyMap,
  ContentMode,
  GameSession,
  MissFrequencyMap,
} from '../types/index.ts'
import { sessionContentMode } from '../types/index.ts'

/** Keep sessions matching the active Countries / Capitals mode. */
export function filterSessionsByContentMode<T extends { content_mode?: ContentMode | null }>(
  sessions: T[],
  mode: ContentMode,
): T[] {
  return sessions.filter((s) => sessionContentMode(s) === mode)
}

const NEUTRAL = '#F1F5F9'
/** Asked at least once with zero misses — readable vs untested gray. */
const CLEAR = '#BBF7D0'

export function aggregateMisses(sessions: { missed_country_codes: string[] }[]): MissFrequencyMap {
  const counts: MissFrequencyMap = {}
  for (const session of sessions) {
    for (const code of session.missed_country_codes) {
      counts[code] = (counts[code] ?? 0) + 1
    }
  }
  return counts
}

/**
 * Count how often each country was presented in Locate.
 * Legacy sessions without `asked_country_codes` fall back to missed codes only
 * (so known misses still count as “was quizzed”).
 */
export function aggregateAsks(sessions: GameSession[]): AskFrequencyMap {
  const counts: AskFrequencyMap = {}
  for (const session of sessions) {
    const asked =
      session.asked_country_codes && session.asked_country_codes.length > 0
        ? session.asked_country_codes
        : session.missed_country_codes
    for (const code of asked) {
      counts[code] = (counts[code] ?? 0) + 1
    }
  }
  return counts
}

export function createHeatColorScale() {
  return scaleSequential(interpolateYlOrRd).domain([0, 1])
}

/** Misses as a fraction of times asked (0–1). */
export function missRate(missCount: number | undefined, askCount: number | undefined): number {
  const asks = askCount ?? 0
  if (asks <= 0) return 0
  const misses = Math.min(missCount ?? 0, asks)
  return misses / asks
}

/**
 * Push low miss rates toward cool colors so ~17% doesn’t read like ~50%.
 * ~17% → ~0.05 on the palette; ~50% → ~0.30; 100% → 1.
 */
function heatScaleInput(rate: number): number {
  return Math.pow(Math.min(1, Math.max(0, rate)), 1.9)
}

export function getHeatFill(
  missCount: number | undefined,
  askCount: number | undefined,
  colorFor: (rate: number) => string,
): string {
  const misses = missCount ?? 0
  const asks = askCount ?? 0
  if (asks <= 0) return NEUTRAL
  if (misses <= 0) return CLEAR
  return colorFor(heatScaleInput(missRate(misses, asks)))
}

/** Darken hex / rgb() colors for hover and selection feedback */
export function darkenColor(color: string, amount = 0.14): string {
  const channels = parseRgb(color)
  if (!channels) return color
  const [r, g, b] = channels.map((c) => Math.max(0, Math.round(c * (1 - amount))))
  return `rgb(${r}, ${g}, ${b})`
}

function parseRgb(color: string): [number, number, number] | null {
  const rgbMatch = color.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i)
  if (rgbMatch) {
    return [Number(rgbMatch[1]), Number(rgbMatch[2]), Number(rgbMatch[3])]
  }

  const hex = color.trim().replace('#', '')
  if (/^[0-9a-f]{3}$/i.test(hex)) {
    return [
      parseInt(hex[0] + hex[0], 16),
      parseInt(hex[1] + hex[1], 16),
      parseInt(hex[2] + hex[2], 16),
    ]
  }
  if (/^[0-9a-f]{6}$/i.test(hex)) {
    return [
      parseInt(hex.slice(0, 2), 16),
      parseInt(hex.slice(2, 4), 16),
      parseInt(hex.slice(4, 6), 16),
    ]
  }
  return null
}

export function missBandLabel(missCount: number, askCount = 0): string {
  if (askCount <= 0 && missCount <= 0) return 'Never quizzed'
  if (askCount <= 0) return 'No quizzes recorded'
  if (missCount <= 0) return 'No misses'
  const rate = missRate(missCount, askCount)
  if (rate >= 0.66) return 'High miss rate'
  if (rate >= 0.33) return 'Moderate miss rate'
  return 'Low miss rate'
}

export function formatMissRate(missCount: number, askCount: number): string {
  if (askCount <= 0) return '—'
  return `${Math.round(missRate(missCount, askCount) * 100)}% miss rate`
}
