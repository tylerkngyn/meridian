import { useCallback, useEffect, useRef, useState } from 'react'
import {
  matchBlitzGuess,
  prepareBlitzBank,
  type BlitzCountry,
  type BlitzGuessResult,
} from '../lib/blitzGame'
import { saveBlitzSession } from '../lib/blitzSessions'
import { createRunLifecycle } from '../lib/runLifecycle'
import type { SaveSessionResult } from '../lib/sessionStore'
import type { ContentMode } from '../types'

export { formatBlitzTime } from '../lib/blitzGame'
export type { BlitzCountry, BlitzGuessResult } from '../lib/blitzGame'
export type BlitzPhase = 'idle' | 'playing' | 'finished'

interface BlitzState {
  phase: BlitzPhase
  bank: BlitzCountry[]
  namedCodes: string[]
  elapsedMs: number
  lastNamedCode: string | null
  won: boolean
  contentMode: ContentMode
}

const initialState: BlitzState = {
  phase: 'idle',
  bank: [],
  namedCodes: [],
  elapsedMs: 0,
  lastNamedCode: null,
  won: false,
  contentMode: 'countries',
}

export function useBlitz(userId: string | undefined) {
  const [state, setState] = useState<BlitzState>(initialState)
  const stateRef = useRef(state)
  const lifecycle = useRef(createRunLifecycle())
  const startedAtRef = useRef(0)
  const [saving, setSaving] = useState(false)
  const [saveResult, setSaveResult] = useState<SaveSessionResult | null>(null)

  const update = useCallback((next: BlitzState) => {
    stateRef.current = next
    setState(next)
  }, [])

  const reset = useCallback(() => {
    lifecycle.current.invalidate()
    startedAtRef.current = 0
    update(initialState)
    setSaving(false)
    setSaveResult(null)
  }, [update])

  useEffect(() => {
    const runs = lifecycle.current
    reset()
    return () => runs.invalidate()
  }, [userId, reset])

  useEffect(() => {
    if (state.phase !== 'playing') return
    const tick = () => {
      const current = stateRef.current
      if (current.phase === 'playing') {
        update({ ...current, elapsedMs: performance.now() - startedAtRef.current })
      }
    }
    const id = window.setInterval(tick, 200)
    return () => window.clearInterval(id)
  }, [state.phase, update])

  const startGame = useCallback((bank: BlitzCountry[], contentMode: ContentMode = 'countries') => {
    const list = prepareBlitzBank(bank, contentMode)
    lifecycle.current.begin(userId)
    startedAtRef.current = performance.now()
    update({ ...initialState, phase: list.length ? 'playing' : 'finished', bank: list, contentMode })
    setSaving(false)
    setSaveResult(list.length ? null : { ok: false, error: 'No countries available for this mode.' })
  }, [userId, update])

  const finishGame = useCallback(async (won: boolean) => {
    const current = stateRef.current
    const run = lifecycle.current.current()
    if (current.phase !== 'playing' || !run || !lifecycle.current.claimFinish(run)) return
    const elapsedMs = Math.max(0, Math.round(performance.now() - startedAtRef.current))
    update({ ...current, phase: 'finished', elapsedMs, won })
    if (!run.userId) {
      setSaveResult({ ok: false, error: 'Sign in or continue as guest to save progress.' })
      return
    }

    setSaving(true)
    let result: SaveSessionResult
    try {
      result = await saveBlitzSession({
        user_id: run.userId,
        score: current.namedCodes.length,
        total: current.bank.length,
        elapsed_ms: elapsedMs,
        completed: won,
        named_country_codes: current.namedCodes,
        content_mode: current.contentMode,
      })
    } catch (error) {
      result = { ok: false, error: error instanceof Error ? error.message : 'Save failed' }
    }
    if (!lifecycle.current.isCurrent(run)) return
    setSaving(false)
    setSaveResult(result)
  }, [update])

  const quit = useCallback(() => {
    if (stateRef.current.phase === 'playing') void finishGame(false)
  }, [finishGame])

  const submitGuess = useCallback((raw: string): BlitzGuessResult => {
    const current = stateRef.current
    if (current.phase !== 'playing') return { ok: false, error: 'Game is not running' }
    const result = matchBlitzGuess(raw, current.bank, new Set(current.namedCodes), current.contentMode)
    if (!result.ok) return result
    const namedCodes = [...current.namedCodes, result.code]
    update({
      ...current,
      namedCodes,
      lastNamedCode: result.code,
      elapsedMs: performance.now() - startedAtRef.current,
    })
    // Finish immediately; no delayed callback can finish a reset or newly started run.
    if (namedCodes.length >= current.bank.length) void finishGame(true)
    return result
  }, [finishGame, update])

  return {
    ...state,
    namedCount: state.namedCodes.length,
    total: state.bank.length,
    saving,
    saved: saveResult?.ok ?? false,
    saveError: saveResult && !saveResult.ok ? saveResult.error : null,
    saveStatus: saveResult?.ok ? saveResult.status : null,
    saveWarning: saveResult?.ok ? saveResult.warning : undefined,
    startGame,
    submitGuess,
    quit,
    reset,
  }
}
