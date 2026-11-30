import assert from 'node:assert/strict'
import test from 'node:test'
import { appReducer, createAppState } from '../src/state/appState.ts'

test('opening a setup replaces study and clears selection atomically', () => {
  let state = appReducer(createAppState(), { type: 'toggle-study' })
  state = appReducer(state, { type: 'select-country', code: 'FR' })
  state = appReducer(state, { type: 'open-setup', game: 'quiz' })
  assert.equal(state.screen, 'quiz-setup')
  assert.equal(state.selectedCountry, null)
  state = appReducer(state, { type: 'open-setup', game: 'blitz' })
  assert.equal(state.screen, 'blitz-setup')
  assert.equal(appReducer(state, { type: 'close-setup' }).screen, 'browse')
})

test('games reject competing navigation and content changes until exit', () => {
  let state = appReducer(createAppState(), { type: 'open-setup', game: 'quiz' })
  state = appReducer(state, { type: 'start-game', game: 'quiz' })
  assert.equal(state.screen, 'quiz')
  assert.equal(appReducer(state, { type: 'open-setup', game: 'blitz' }), state)
  assert.equal(appReducer(state, { type: 'start-game', game: 'blitz' }), state)
  assert.equal(appReducer(state, { type: 'toggle-study' }), state)
  assert.equal(appReducer(state, { type: 'set-content', contentMode: 'capitals' }), state)
  assert.equal(appReducer(state, { type: 'select-country', code: 'FR' }), state)
  state = appReducer(state, { type: 'exit-game' })
  assert.equal(state.screen, 'browse')
  assert.equal(appReducer(state, { type: 'set-content', contentMode: 'capitals' }).contentMode, 'capitals')
})

test('replay stays in the same game and projection changes preserve the run', () => {
  let state = appReducer(createAppState(), { type: 'open-setup', game: 'blitz' })
  state = appReducer(state, { type: 'start-game', game: 'blitz' })
  state = appReducer(state, { type: 'set-projection', projection: 'map' })
  assert.equal(state.screen, 'blitz')
  assert.equal(state.projection, 'map')
  assert.equal(appReducer(state, { type: 'start-game', game: 'blitz' }).screen, 'blitz')
})

test('search flies are cleared on navigation and account changes reset private selections', () => {
  let state = appReducer(createAppState('capitals'), { type: 'select-country', code: 'FR', fly: true })
  assert.equal(state.flyTo?.code, 'FR')
  state = appReducer(state, { type: 'select-country', code: 'FR', fly: true })
  assert.equal(state.flyTo?.nonce, 2)
  state = appReducer(state, { type: 'user-changed' })
  assert.equal(state.screen, 'browse')
  assert.equal(state.selectedCountry, null)
  assert.equal(state.flyTo, null)
  assert.equal(state.contentMode, 'capitals')
})
