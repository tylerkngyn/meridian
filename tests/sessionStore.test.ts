import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  cloudSessionError,
  createSessionStore,
  fetchSessionPages,
  isSessionRecord,
  type CloudSessionStore,
  type SessionRecord,
} from '../src/lib/sessionStore.ts'
import { isBlitzSession, isGameSession } from '../src/lib/sessionValidation.ts'

interface TestSession extends SessionRecord { score: number }

function memoryStorage(initial = '') {
  let raw = initial
  return {
    getItem: () => raw || null,
    setItem: (_key: string, value: string) => { raw = value },
  }
}

function makeStore(storage = memoryStorage(), cloud?: CloudSessionStore<TestSession>) {
  return createSessionStore<TestSession>({
    key: 'test-sessions',
    storage: () => storage,
    validate: (value): value is TestSession => isSessionRecord(value) &&
      'score' in value && typeof value.score === 'number',
    cloud,
  })
}

test('local saves use stable IDs, preserve other users, and sort newest first', async () => {
  const store = makeStore()
  await store.save({ id: 'first', user_id: 'alice', created_at: '2026-01-01', score: 1 })
  await store.save({ id: 'other', user_id: 'bob', score: 2 })
  await store.save({ id: 'second', user_id: 'alice', created_at: '2026-01-02', score: 3 })
  assert.deepEqual((await store.fetch('alice')).map((row) => row.id), ['second', 'first'])
  assert.equal((await store.fetch('bob')).length, 1)
  await store.save({ id: 'first', user_id: 'alice', created_at: '2026-01-01', score: 4 })
  assert.equal((await store.fetch('alice')).length, 2)
})

test('a full or blocked browser store reports failure instead of pretending to save', async () => {
  const store = makeStore({
    getItem: () => null,
    setItem: () => { throw new Error('Quota exceeded') },
  })
  const result = await store.save({ user_id: 'alice', score: 1 })
  assert.equal(result.ok, false)
  if (!result.ok) assert.match(result.error, /Quota exceeded/)
})

test('corrupt browser history is preserved and cannot be overwritten by a new save', async () => {
  const storage = memoryStorage('{broken json')
  const store = makeStore(storage)
  assert.equal((await store.save({ user_id: 'alice', score: 1 })).ok, false)
  assert.equal(storage.getItem(), '{broken json')
  await assert.rejects(store.fetch('alice'))
})

test('an offline run stays visible, then syncs with the same ID without duplicate history', async () => {
  let online = false
  const remote = new Map<string, TestSession>()
  const attempts: string[] = []
  const store = makeStore(memoryStorage(), {
    async insert(row) {
      attempts.push(row.id!)
      if (!online) throw new Error('Network offline')
      assert.equal('pending_sync' in row, false)
      remote.set(row.id!, row)
    },
    async fetch() {
      if (!online) throw new Error('Network offline')
      return [...remote.values()]
    },
  })

  assert.deepEqual(await store.save({ user_id: 'alice', score: 5 }), {
    ok: true, status: 'pending', warning: 'Network offline',
  })
  const offlineHistory = await store.fetch('alice')
  assert.equal(offlineHistory.length, 1)
  const id = offlineHistory[0].id
  online = true
  const syncedHistory = await store.fetch('alice')
  assert.equal(syncedHistory.length, 1)
  assert.equal(syncedHistory[0].id, id)
  assert.equal(remote.size, 1)
  const countAfterSync = attempts.length
  await store.fetch('alice')
  assert.equal(attempts.length, countAfterSync, 'synced rows are not uploaded again')
  assert.equal(new Set(attempts).size, 1)
})

test('pending records are merged even when cloud reads succeed but inserts still fail', async () => {
  const store = makeStore(memoryStorage(), {
    async insert() { throw new Error('Cloud write unavailable') },
    async fetch() { return [{ id: 'remote', user_id: 'alice', created_at: '2026-01-01', score: 2 }] },
  })
  await store.save({ id: 'pending', user_id: 'alice', created_at: '2026-01-02', score: 1 })
  assert.deepEqual((await store.fetch('alice')).map((row) => row.id), ['pending', 'remote'])
})

test('successful cloud save remains successful when local caching fails', async () => {
  let saved: TestSession | undefined
  const store = makeStore({
    getItem: () => { throw new Error('Browser storage disabled') },
    setItem: () => { throw new Error('Browser storage disabled') },
  }, {
    async insert(row) { saved = row },
    async fetch() { return saved ? [saved] : [] },
  })
  assert.deepEqual(await store.save({ user_id: 'alice', score: 7 }), { ok: true, status: 'cloud' })
  assert.equal((await store.fetch('alice'))[0].score, 7)
})

test('fetch only retries the requested user’s pending history', async () => {
  const uploads: string[] = []
  let online = false
  const store = makeStore(memoryStorage(), {
    async insert(row) {
      if (!online) throw new Error('Offline')
      uploads.push(row.user_id)
    },
    async fetch() { return [] },
  })
  await store.save({ user_id: 'alice', score: 1 })
  await store.save({ user_id: 'bob', score: 2 })
  online = true
  await store.fetch('alice')
  assert.deepEqual(uploads, ['alice'])
})

test('schema errors request a migration without discarding content mode', () => {
  assert.match(cloudSessionError({ code: 'PGRST204', message: 'Missing content_mode' }).message, /schema.sql/)
  assert.equal(cloudSessionError({ message: 'Network offline' }).message, 'Network offline')
})

test('local guests never use configured cloud storage or become pending', async () => {
  let cloudCalls = 0
  const store = makeStore(memoryStorage(), {
    async insert() { cloudCalls += 1 },
    async fetch() { cloudCalls += 1; return [] },
  })
  assert.deepEqual(await store.save({ user_id: 'guest-local', score: 3 }), { ok: true, status: 'local' })
  assert.equal((await store.fetch('guest-local')).length, 1)
  assert.equal(cloudCalls, 0)
})

test('pending retries stop at the first failure during an outage', async () => {
  const pending = Array.from({ length: 30 }, (_, index) => ({
    id: String(index), user_id: 'alice', created_at: '2026-01-01', score: 1, pending_sync: true,
  }))
  let retries = 0
  const store = makeStore(memoryStorage(JSON.stringify(pending)), {
    async insert() { retries += 1; throw new Error('Offline') },
    async fetch() { throw new Error('Offline') },
  })
  assert.equal((await store.fetch('alice')).length, 30)
  assert.equal(retries, 1)
})

test('a large recovery backlog is bounded without losing pending records', async () => {
  const pending = Array.from({ length: 30 }, (_, index) => ({
    id: String(index), user_id: 'alice', created_at: '2026-01-01', score: 1, pending_sync: true,
  }))
  let retries = 0
  const store = makeStore(memoryStorage(JSON.stringify(pending)), {
    async insert() { retries += 1 },
    async fetch() { return [] },
  })
  assert.equal((await store.fetch('alice')).length, 30)
  assert.equal(retries, 20)
  assert.equal((await store.fetch('alice')).length, 30)
  assert.equal(retries, 30)
})

test('cloud pagination reads beyond the first thousand records', async () => {
  const records = Array.from({ length: 2050 }, (_, index) => index)
  const ranges: [number, number][] = []
  const history = await fetchSessionPages(async (from, to) => {
    ranges.push([from, to])
    return records.slice(from, to + 1)
  })
  assert.deepEqual(history, records)
  assert.deepEqual(ranges, [[0, 999], [1000, 1999], [2000, 2999]])
})

test('session validation rejects corrupt country arrays, modes, and counts', () => {
  const quiz = { user_id: 'alice', total_questions: 2, correct_answers: 1, missed_country_codes: ['US'] }
  const blitz = { user_id: 'alice', total: 2, score: 1, elapsed_ms: 123, completed: false, named_country_codes: ['US'] }
  assert.equal(isGameSession(quiz), true)
  assert.equal(isGameSession({ ...quiz, missed_country_codes: [null] }), false)
  assert.equal(isGameSession({ ...quiz, asked_country_codes: [12] }), false)
  assert.equal(isGameSession({ ...quiz, content_mode: 'flags' }), false)
  assert.equal(isGameSession({ ...quiz, correct_answers: 3 }), false)
  assert.equal(isGameSession({ ...quiz, correct_answers: 1.5 }), false)
  assert.equal(isBlitzSession(blitz), true)
  assert.equal(isBlitzSession({ ...blitz, named_country_codes: [{}] }), false)
  assert.equal(isBlitzSession({ ...blitz, content_mode: 'flags' }), false)
  assert.equal(isBlitzSession({ ...blitz, elapsed_ms: -1 }), false)
  assert.equal(isBlitzSession({ ...blitz, score: Infinity }), false)
})

test('invalid saves never touch local or remote storage', async () => {
  let writes = 0
  const store = createSessionStore({
    key: 'quiz-sessions',
    storage: () => ({ getItem: () => null, setItem: () => { writes += 1 } }),
    validate: isGameSession,
    cloud: { async insert() { writes += 1 }, async fetch() { return [] } },
  })
  const result = await store.save({ user_id: 'alice', total_questions: 1, correct_answers: 2, missed_country_codes: [] })
  assert.equal(result.ok, false)
  assert.equal(writes, 0)
})
