/** Shared persistence for quiz and Blitz history. Pending rows stay visible offline. */
export interface SessionRecord {
  id?: string
  user_id: string
  created_at?: string
}

export type SaveStatus = 'local' | 'cloud' | 'pending'
export type SaveSessionResult =
  | { ok: true; status: SaveStatus; warning?: string }
  | { ok: false; error: string }

export interface CloudSessionStore<T> {
  insert: (row: T) => Promise<void>
  fetch: (userId: string) => Promise<T[]>
}

type StoredSession<T> = T & { id: string; created_at: string; pending_sync?: boolean }
type StorageAccess = Pick<Storage, 'getItem' | 'setItem'>

interface SessionStoreOptions<T> {
  key: string
  validate: (value: unknown) => value is T
  cloud?: CloudSessionStore<T>
  storage?: () => StorageAccess
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Session storage is unavailable.'
}

/** Missing schema fields should be migrated, rather than silently discarding data. */
export function cloudSessionError(error: { message: string; code?: string }): Error {
  const schemaMissing = error.code === 'PGRST204' || error.code === '42P01' || error.code === '42703'
  return new Error(schemaMissing
    ? 'Cloud history needs a database update. Run supabase/schema.sql in your Supabase project.'
    : error.message)
}

export function createSessionStore<T extends SessionRecord>({
  key,
  validate,
  cloud,
  storage = () => localStorage,
}: SessionStoreOptions<T>) {
  function readLocal(): StoredSession<T>[] {
    const raw = storage().getItem(key)
    if (!raw) return []
    const rows: unknown = JSON.parse(raw)
    if (!Array.isArray(rows) || !rows.every((row) =>
      validate(row) && typeof row.id === 'string' && typeof row.created_at === 'string' &&
      (!('pending_sync' in row) || typeof row.pending_sync === 'boolean'),
    )) {
      throw new Error('Saved history is unreadable. Existing browser data has been preserved.')
    }
    return rows as StoredSession<T>[]
  }

  function writeLocal(row: StoredSession<T>) {
    const rows = readLocal().filter((existing) => existing.id !== row.id)
    storage().setItem(key, JSON.stringify([...rows, row]))
  }

  function markSynced(id: string) {
    const rows = readLocal().map((row) => row.id === id ? { ...row, pending_sync: false } : row)
    storage().setItem(key, JSON.stringify(rows))
  }

  async function save(session: T): Promise<SaveSessionResult> {
    if (!validate(session)) return { ok: false, error: 'Session data is invalid and could not be saved.' }
    const row: StoredSession<T> = {
      ...session,
      id: session.id ?? crypto.randomUUID(),
      created_at: session.created_at ?? new Date().toISOString(),
    }
    const remote = session.user_id.startsWith('guest-') ? undefined : cloud
    let cloudError: string | undefined
    if (remote) {
      try {
        await remote.insert(row)
        // A full/blocked browser store must not turn a successful cloud save into failure.
        try { writeLocal(row) } catch { /* Cloud is authoritative for this row. */ }
        return { ok: true, status: 'cloud' }
      } catch (error) {
        cloudError = errorMessage(error)
      }
    }

    try {
      writeLocal({ ...row, pending_sync: Boolean(remote) })
      return remote
        ? { ok: true, status: 'pending', warning: cloudError }
        : { ok: true, status: 'local' }
    } catch (error) {
      return { ok: false, error: `Session could not be saved. ${errorMessage(error)}` }
    }
  }

  async function fetch(userId: string): Promise<T[]> {
    const remote = userId.startsWith('guest-') ? undefined : cloud
    let local: StoredSession<T>[] = []
    let localError: unknown
    try {
      local = readLocal().filter((row) => row.user_id === userId)
    } catch (error) {
      localError = error
    }
    if (!remote) {
      if (localError) throw new Error(errorMessage(localError))
      return newestFirst(local)
    }

    // Each row keeps its original ID when retried, making retries safe after a lost response.
    // Bound recovery work per refresh; an outage should not trigger a request for every run.
    for (const row of local.filter((item) => item.pending_sync).slice(0, 20)) {
      try {
        const payload = { ...row }
        delete payload.pending_sync
        await remote.insert(payload)
        try { markSynced(row.id) } catch { /* A repeat insert uses the same ID. */ }
      } catch {
        // Keep all pending rows visible and try again on the next refresh.
        break
      }
    }

    try {
      const remoteRows = await remote.fetch(userId)
      const merged = new Map<string, T>(local.map((row) => [row.id, row]))
      for (const row of remoteRows) {
        if (row.id) merged.set(row.id, row)
      }
      return newestFirst([...merged.values()])
    } catch (error) {
      if (local.length > 0) return newestFirst(local)
      throw new Error(errorMessage(error))
    }
  }

  return { save, fetch }
}

function newestFirst<T extends SessionRecord>(rows: T[]): T[] {
  return [...rows].sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? ''))
}

export function isSessionRecord(value: unknown): value is SessionRecord {
  return typeof value === 'object' && value !== null &&
    'user_id' in value && typeof value.user_id === 'string' && value.user_id.length > 0 &&
    (!('id' in value) || (typeof value.id === 'string' && value.id.length > 0)) &&
    (!('created_at' in value) || (typeof value.created_at === 'string' && Number.isFinite(Date.parse(value.created_at))))
}

/** Supabase returns at most one page per query; history must not stop at that page. */
export async function fetchSessionPages<T>(loadPage: (from: number, to: number) => Promise<T[]>): Promise<T[]> {
  const pageSize = 1000
  const rows: T[] = []
  for (let from = 0; ; from += pageSize) {
    const page = await loadPage(from, from + pageSize - 1)
    rows.push(...page)
    if (page.length < pageSize) return rows
  }
}
