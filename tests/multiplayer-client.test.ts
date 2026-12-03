import assert from 'node:assert/strict'
import test from 'node:test'
import { canApplySnapshot } from '../src/multiplayer/client.ts'
import type { RoomSnapshot } from '../multiplayer/shared.ts'
import { appReducer, createAppState } from '../src/state/appState.ts'

const room: RoomSnapshot = { roomCode: 'ABC234', revision: 5, serverTime: 1000, expiresAt: 10000, phase: 'lobby', hostId: 'player', players: [], matchId: null, roundCount: 10, round: null }

test('client rejects old revisions and another room while accepting current authoritative recovery', () => {
  assert.equal(canApplySnapshot(room, { ...room, revision: 4, serverTime: 2000 }, room.roomCode), false)
  assert.equal(canApplySnapshot(room, { ...room, revision: 6, roomCode: 'XYZ234' }, room.roomCode), false)
  assert.equal(canApplySnapshot(room, { ...room, serverTime: 999 }, room.roomCode), false)
  assert.equal(canApplySnapshot(room, { ...room, revision: 6 }, room.roomCode), true)
  assert.equal(canApplySnapshot(room, { ...room, serverTime: 2000 }, room.roomCode), true)
})

test('multiplayer navigation is exclusive and independent of Supabase identity changes', () => {
  const multiplayer = appReducer(createAppState(), { type: 'open-multiplayer' })
  assert.equal(multiplayer.screen, 'multiplayer')
  assert.equal(appReducer(multiplayer, { type: 'user-changed' }), multiplayer)
  assert.equal(appReducer(multiplayer, { type: 'open-setup', game: 'quiz' }), multiplayer)
  assert.equal(appReducer(multiplayer, { type: 'toggle-study' }), multiplayer)
  assert.equal(appReducer(multiplayer, { type: 'set-content', contentMode: 'capitals' }), multiplayer)
  assert.equal(appReducer(multiplayer, { type: 'exit-game' }).screen, 'browse')
})

test('participant references survive leaving, preserve completion and stay bounded for later result review', async () => {
  const { archiveMatch, readSavedMatches, removeSavedSession, saveSession } = await import('../src/multiplayer/client.ts')
  const entries = new Map<string, string>()
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => { entries.set(key, value) },
    removeItem: (key: string) => { entries.delete(key) },
  } })
  try {
    const credential = { roomCode: 'ABC234', playerId: 'player-identity-12345678', reconnectToken: 'a'.repeat(43) }
    assert.equal(saveSession(credential), true)
    archiveMatch(credential)
    removeSavedSession()
    assert.equal(readSavedMatches()[0].credential.playerId, credential.playerId)
    archiveMatch(credential, 12345)
    archiveMatch(credential)
    assert.equal(readSavedMatches().length, 1)
    assert.equal(readSavedMatches()[0].finishedAt, 12345)
    for (let index = 0; index < 30; index += 1) archiveMatch({ ...credential, roomCode: `AB${String(index).padStart(4, '0')}` })
    assert.equal(readSavedMatches().length, 20)
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  }
})
