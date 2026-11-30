import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  aggregateAsks,
  aggregateMisses,
  filterSessionsByContentMode,
} from '../lib/heatmap'
import { fetchUserSessions } from '../lib/sessions'
import type {
  AskFrequencyMap,
  ContentMode,
  GameSession,
  MissFrequencyMap,
} from '../types'

export function useMissStats(userId: string | undefined, contentMode: ContentMode) {
  const [result, setResult] = useState<{ userId?: string; sessions: GameSession[] }>({ sessions: [] })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)

  const refresh = useCallback(() => setReloadToken((n) => n + 1), [])

  useEffect(() => {
    if (!userId) {
      setResult({ sessions: [] })
      setLoading(false)
      setError(null)
      return
    }

    let cancelled = false
    setLoading(true)
    setError(null)

    fetchUserSessions(userId)
      .then((data) => {
        if (!cancelled) setResult({ userId, sessions: data })
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load sessions')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [userId, reloadToken])

  const filtered = useMemo(
    () => filterSessionsByContentMode(result.userId === userId ? result.sessions : [], contentMode),
    [result, userId, contentMode],
  )

  const missMap: MissFrequencyMap = useMemo(() => aggregateMisses(filtered), [filtered])
  const askMap: AskFrequencyMap = useMemo(() => aggregateAsks(filtered), [filtered])
  const maxMisses = useMemo(
    () => Object.values(missMap).reduce((max, n) => Math.max(max, n), 0),
    [missMap],
  )

  return {
    sessions: filtered,
    missMap,
    askMap,
    maxMisses,
    loading,
    error,
    refresh,
  }
}
