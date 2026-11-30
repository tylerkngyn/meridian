import { useCallback, useMemo } from 'react'
import { createHeatColorScale, darkenColor, getHeatFill } from '../lib/heatmap'
import { MAP_COLORS } from '../lib/mapTheme'
import type { AppMode, AskFrequencyMap, MissFrequencyMap } from '../types'

interface StyleArgs {
  mode: AppMode
  missMap: MissFrequencyMap
  askMap?: AskFrequencyMap
  maxMisses: number
  targetCode: string | null
  selectedCode: string | null
  lastResult: 'correct' | 'wrong' | null
  hoveredId: string | null
  interactive: boolean
  showHoverNames: boolean
  namedCodes?: string[]
  resultCorrectCodes?: string[]
  resultMissedCodes?: string[]
}

export function useCountryFill({
  mode,
  missMap,
  askMap = {},
  maxMisses: _maxMisses = 0,
  targetCode,
  selectedCode,
  lastResult,
  hoveredId,
  interactive,
  showHoverNames,
  namedCodes = [],
  resultCorrectCodes = [],
  resultMissedCodes = [],
}: StyleArgs) {
  const heatColor = useMemo(() => createHeatColorScale(), [])
  const namedSet = useMemo(() => new Set(namedCodes), [namedCodes])
  const resultCorrectSet = useMemo(() => new Set(resultCorrectCodes), [resultCorrectCodes])
  const resultMissedSet = useMemo(() => new Set(resultMissedCodes), [resultMissedCodes])

  const fillFor = useCallback(
    (numericId: string, code?: string) => {
      if (mode === 'heatmap') {
        const missCount = code ? (missMap[code] ?? 0) : 0
        const askCount = code ? (askMap[code] ?? 0) : 0
        const base = getHeatFill(missCount, askCount, heatColor)
        const isColored = askCount > 0

        if (selectedCode && code === selectedCode) {
          return isColored ? darkenColor(base, 0.28) : MAP_COLORS.selected
        }
        if (hoveredId === numericId && interactive) {
          return isColored ? darkenColor(base, 0.14) : MAP_COLORS.hover
        }
        return base
      }

      if (mode === 'blitz') {
        if (code && namedSet.has(code)) {
          return code === selectedCode ? darkenColor(MAP_COLORS.correct, 0.12) : MAP_COLORS.correct
        }
        return MAP_COLORS.country
      }

      // Locate finished: paint this run's outcomes.
      if (code && resultMissedSet.has(code)) return MAP_COLORS.wrong
      if (code && resultCorrectSet.has(code)) return MAP_COLORS.correct

      if (selectedCode && code === selectedCode) {
        if (lastResult === 'correct') return MAP_COLORS.correct
        if (lastResult === 'wrong') return MAP_COLORS.wrong
        return MAP_COLORS.selected
      }
      if (lastResult === 'wrong' && code === targetCode) {
        return MAP_COLORS.correct
      }
      if (hoveredId === numericId && (interactive || showHoverNames)) {
        return MAP_COLORS.hover
      }
      return MAP_COLORS.country
    },
    [
      mode,
      missMap,
      askMap,
      heatColor,
      selectedCode,
      lastResult,
      targetCode,
      hoveredId,
      interactive,
      showHoverNames,
      namedSet,
      resultCorrectSet,
      resultMissedSet,
    ],
  )

  return { fillFor }
}
