export const MAP_COLORS = {
  canvas: '#FFFFFF',
  globe: '#F8FAFC',
  country: '#F1F5F9',
  border: '#94A3B8',
  /** Browse / default hover over natural country fill */
  hover: '#94A3B8',
  /** Browse-mode selected country after click */
  selected: '#BFDBFE',
  correct: '#22c55e',
  wrong: '#ef4444',
  /** Browse-mode capital location marker */
  capitalMarker: '#475569',
  atmosphere: '#CBD5E1',
  side: '#E2E8F0',
  ocean: '#FFFFFF',
} as const

export type MapProjection = 'globe' | 'map'
