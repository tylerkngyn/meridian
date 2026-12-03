import type { PlayerCredential, RoomSnapshot } from '../../multiplayer/shared'

export const MULTIPLAYER_SESSION_KEY = 'meridian-multiplayer-session-v1'

/** Guest credentials are bearer secrets. Keep them in browser storage, never URLs or logs. */
export function readSavedSession(): PlayerCredential | null {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(MULTIPLAYER_SESSION_KEY) ?? 'null')
    if (!parsed || typeof parsed !== 'object') return null
    const value = parsed as Partial<PlayerCredential>
    return typeof value.roomCode === 'string' && /^[A-Z0-9]{6}$/.test(value.roomCode) &&
      typeof value.playerId === 'string' && value.playerId.length >= 16 &&
      typeof value.reconnectToken === 'string' && value.reconnectToken.length >= 32
      ? value as PlayerCredential : null
  } catch {
    return null
  }
}

export function saveSession(credential: PlayerCredential): boolean {
  try {
    localStorage.setItem(MULTIPLAYER_SESSION_KEY, JSON.stringify(credential))
    return true
  } catch {
    return false
  }
}

export function removeSavedSession(): void {
  try { localStorage.removeItem(MULTIPLAYER_SESSION_KEY) } catch { /* Browser storage may be blocked. */ }
}

/** Ignore delayed revisions and snapshots from another room after leaving/rejoining. */
export function canApplySnapshot(current: RoomSnapshot | null, next: RoomSnapshot, roomCode: string): boolean {
  if (next.roomCode !== roomCode || !Number.isInteger(next.revision)) return false
  if (!current || current.roomCode !== next.roomCode) return true
  return next.revision > current.revision ||
    (next.revision === current.revision && next.serverTime >= current.serverTime)
}

export function multiplayerEndpoint(): string | null {
  const configured = import.meta.env.VITE_MULTIPLAYER_WS_URL?.trim()
  if (configured) {
    try {
      const url = new URL(configured)
      if (url.protocol === 'wss:' || (import.meta.env.DEV && url.protocol === 'ws:')) return url.href
    } catch { /* Show configuration guidance rather than opening an invalid socket. */ }
    return null
  }
  return import.meta.env.DEV ? 'ws://127.0.0.1:8787' : null
}

const MATCH_ARCHIVE_KEY = 'meridian-multiplayer-results-v1'
export interface SavedMatchReference {
  credential: PlayerCredential
  savedAt: number
  finishedAt?: number
}

export function readSavedMatches(): SavedMatchReference[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(MATCH_ARCHIVE_KEY) ?? '[]')
    if (!Array.isArray(value)) return []
    return value.flatMap((item): SavedMatchReference[] => {
      if (!item || typeof item !== 'object') return []
      const row = item as Partial<SavedMatchReference>
      const credential = row.credential
      const savedAt = row.savedAt ?? row.finishedAt
      if (!Number.isFinite(savedAt) || !credential || typeof credential.roomCode !== 'string' ||
        !/^[A-Z0-9]{6}$/.test(credential.roomCode) || typeof credential.playerId !== 'string' ||
        credential.playerId.length < 16 || typeof credential.reconnectToken !== 'string' || credential.reconnectToken.length < 32) return []
      return [{ credential, savedAt: savedAt!, ...(Number.isFinite(row.finishedAt) ? { finishedAt: row.finishedAt } : {}) }]
    }).slice(0, 20)
  } catch {
    return []
  }
}

/** Retain participant credentials from entry, including players who leave before finalization. */
export function archiveMatch(credential: PlayerCredential, finishedAt?: number): SavedMatchReference[] {
  const previous = readSavedMatches()
  const existing = previous.find((item) => item.credential.roomCode === credential.roomCode)
  const reference: SavedMatchReference = { credential, savedAt: existing?.savedAt ?? Date.now() }
  const completedAt = finishedAt ?? existing?.finishedAt
  if (completedAt !== undefined) reference.finishedAt = completedAt
  const archive = [reference, ...previous.filter((item) => item.credential.roomCode !== credential.roomCode)]
    .sort((a, b) => (b.finishedAt ?? b.savedAt) - (a.finishedAt ?? a.savedAt)).slice(0, 20)
  try { localStorage.setItem(MATCH_ARCHIVE_KEY, JSON.stringify(archive)) } catch { /* Keep in-memory results usable. */ }
  return archive
}
