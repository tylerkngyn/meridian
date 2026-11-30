import { useCallback, useEffect, useRef, useState } from 'react'
import {
  clampQuizQuestionCount,
  pickQuizCountries,
  pickQuizCountriesFromHeatmap,
  type LocatePickMode,
} from '../data/countries'
import { initialQuizState, quizReducer, type QuizAction } from '../lib/quizState'
import { createRunLifecycle } from '../lib/runLifecycle'
import { saveGameSession } from '../lib/sessions'
import type { SaveSessionResult } from '../lib/sessionStore'
import type { AskFrequencyMap, ContentMode, MissFrequencyMap } from '../types'

const DEFAULT_QUESTIONS = 10

export type { QuizPhase } from '../lib/quizState'
export type { LocatePickMode }

export function useQuiz(userId: string | undefined) {
  const [state, setState] = useState(initialQuizState)
  const stateRef = useRef(state)
  const lifecycle = useRef(createRunLifecycle())
  const [saving, setSaving] = useState(false)
  const [saveResult, setSaveResult] = useState<SaveSessionResult | null>(null)

  // Advance synchronously so rapid clicks cannot answer or finish a round twice.
  const transition = useCallback((action: QuizAction) => {
    const next = quizReducer(stateRef.current, action)
    stateRef.current = next
    setState(next)
    return next
  }, [])

  const reset = useCallback(() => {
    lifecycle.current.invalidate()
    transition({ type: 'reset' })
    setSaving(false)
    setSaveResult(null)
  }, [transition])

  useEffect(() => {
    const runs = lifecycle.current
    reset()
    return () => runs.invalidate()
  }, [userId, reset])

  const startGame = useCallback(
    (
      mode: LocatePickMode = 'random',
      missMap: MissFrequencyMap = {},
      askMap: AskFrequencyMap = {},
      questionCount: number = DEFAULT_QUESTIONS,
      contentMode: ContentMode = 'countries',
    ) => {
      const count = clampQuizQuestionCount(questionCount)
      const deck = mode === 'heatmap'
        ? pickQuizCountriesFromHeatmap(count, missMap, askMap)
        : pickQuizCountries(count)
      lifecycle.current.begin(userId)
      transition({ type: 'start', deck, contentMode })
      setSaving(false)
      setSaveResult(null)
    },
    [userId, transition],
  )

  const answer = useCallback((code: string) => {
    transition({ type: 'answer', code })
  }, [transition])

  const nextQuestion = useCallback(async () => {
    const previous = stateRef.current
    const finished = transition({ type: 'next' })
    if (previous.phase !== 'feedback' || finished.phase !== 'finished') return

    const run = lifecycle.current.current()
    if (!run || !lifecycle.current.claimFinish(run)) return
    if (!run.userId) {
      setSaveResult({ ok: false, error: 'Sign in or continue as guest to save progress.' })
      return
    }

    setSaving(true)
    let result: SaveSessionResult
    try {
      result = await saveGameSession({
        user_id: run.userId,
        total_questions: finished.deck.length,
        correct_answers: finished.correctCount,
        missed_country_codes: finished.missedCodes,
        asked_country_codes: finished.deck.map((country) => country.code),
        content_mode: finished.contentMode,
      })
    } catch (error) {
      result = { ok: false, error: error instanceof Error ? error.message : 'Save failed' }
    }
    if (!lifecycle.current.isCurrent(run)) return
    setSaving(false)
    setSaveResult(result)
  }, [transition])

  const askedCodes = [...new Set(state.deck.map((country) => country.code))]
  const missedSet = new Set(state.missedCodes)

  return {
    ...state,
    current: state.deck[state.index] ?? null,
    total: state.deck.length || DEFAULT_QUESTIONS,
    correctCodes: askedCodes.filter((code) => !missedSet.has(code)),
    askedCodes,
    saving,
    saveError: saveResult && !saveResult.ok ? saveResult.error : null,
    saved: saveResult?.ok ?? false,
    saveStatus: saveResult?.ok ? saveResult.status : null,
    saveWarning: saveResult?.ok ? saveResult.warning : undefined,
    startGame,
    answer,
    nextQuestion,
    reset,
  }
}
