/**
 * world-atlas / Natural Earth includes a few territories without ISO 3166-1 numeric ids.
 * These use widely adopted user-assigned or app-local alpha-2 stand-ins so every
 * drawn polygon stays selectable.
 *
 * - XK: Kosovo (common user-assigned code)
 * - XL: Somaliland (no official ISO alpha-2)
 * - XA: Northern Cyprus (no official ISO alpha-2)
 */
export const TERRITORY_BY_NAME: Record<
  string,
  { code: string; name: string; numericId: string }
> = {
  Kosovo: { code: 'XK', name: 'Kosovo', numericId: 'x-xk' },
  Somaliland: { code: 'XL', name: 'Somaliland', numericId: 'x-xl' },
  'N. Cyprus': { code: 'XA', name: 'Northern Cyprus', numericId: 'x-xa' },
}

/**
 * Preferred English labels when Natural Earth orthography is misleading
 * (quiz-bank names still win via COUNTRY_BY_NUMERIC).
 */
export const DISPLAY_NAME_BY_CODE: Record<string, string> = {
  // SiSwati camelCase in Natural Earth looks like a capital “S”, not “E”.
  SZ: 'Eswatini',
}

/** Stable fallback when a future atlas feature has neither ISO id nor override. */
export function syntheticCodeFromName(name: string): string {
  const cleaned = name.replace(/[^A-Za-z]/g, '').toUpperCase() || 'XX'
  let hash = 2166136261
  for (let i = 0; i < cleaned.length; i += 1) {
    hash ^= cleaned.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
  // Prefer unused-looking user-assigned X* codes (XK/XL/XA reserved above).
  return `X${alphabet[(hash >>> 0) % 26]}`
}
