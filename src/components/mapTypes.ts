import type { AppMode, AskFrequencyMap, MissFrequencyMap } from '../types'

export interface MapViewProps {
  mode: AppMode
  missMap?: MissFrequencyMap
  askMap?: AskFrequencyMap
  maxMisses?: number
  targetCode?: string | null
  selectedCode?: string | null
  lastResult?: 'correct' | 'wrong' | null
  onCountryClick?: (isoA2: string, numericId: string) => void
  onCountryHover?: (isoA2: string | null) => void
  interactive?: boolean
  /** Country name tooltips on hover (browse, Locate/Blitz finished, Blitz playing). */
  showHoverNames?: boolean
  /**
   * When set with `showHoverNames`, only these ISO codes get name tooltips.
   * Omit/undefined = all countries.
   */
  hoverNameCodes?: string[] | null
  /**
   * Include capital under country in hover name tooltips (browse always,
   * plus Capitals content mode in Locate/Blitz when names are shown).
   */
  capitalHoverHints?: boolean
  /**
   * Browse selection only: show a capital marker pin on the selected country.
   * Independent of `capitalHoverHints` (Locate/Blitz Capitals show text, not pins).
   */
  showCapitalMarker?: boolean
  /** Incrementing signal for 3D camera fly-to (browse search). */
  flyToCode?: string | null
  flyToNonce?: number
  /** Blitz: countries successfully named */
  namedCodes?: string[]
  /** Locate finished: countries answered correctly this run */
  resultCorrectCodes?: string[]
  /** Locate finished: countries missed this run */
  resultMissedCodes?: string[]
}
