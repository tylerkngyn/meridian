import type { BlitzSession, GameSession } from '../types'
import { isSessionRecord } from './sessionStore.ts'

function isCountryCodeList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((code) => typeof code === 'string' && /^[A-Z]{2}$/.test(code))
}

function hasValidContentMode(value: { content_mode?: unknown }): boolean {
  return value.content_mode === undefined || value.content_mode === 'countries' || value.content_mode === 'capitals'
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

export function isGameSession(value: unknown): value is GameSession {
  if (!isSessionRecord(value)) return false
  const row = value as Partial<GameSession>
  return isCount(row.total_questions) && row.total_questions > 0 &&
    isCount(row.correct_answers) && row.correct_answers <= row.total_questions &&
    isCountryCodeList(row.missed_country_codes) &&
    (row.asked_country_codes === undefined || isCountryCodeList(row.asked_country_codes)) &&
    hasValidContentMode(row)
}

export function isBlitzSession(value: unknown): value is BlitzSession {
  if (!isSessionRecord(value)) return false
  const row = value as Partial<BlitzSession>
  return isCount(row.total) && row.total > 0 &&
    isCount(row.score) && row.score <= row.total &&
    isCount(row.elapsed_ms) &&
    typeof row.completed === 'boolean' && isCountryCodeList(row.named_country_codes) &&
    hasValidContentMode(row)
}
