import assert from 'node:assert/strict'
import test from 'node:test'
import { matchBlitzGuess, prepareBlitzBank } from '../src/lib/blitzGame.ts'
import { initialQuizState, quizReducer } from '../src/lib/quizState.ts'
import { createRunLifecycle } from '../src/lib/runLifecycle.ts'

const deck = [
  { code: 'FR', numericId: '250', name: 'France', capital: 'Paris' },
  { code: 'US', numericId: '840', name: 'United States', capital: 'Washington, D.C.' },
]

test('quiz scores each answer once and records the target that was missed', () => {
  let state = quizReducer(initialQuizState, { type: 'start', deck, contentMode: 'countries' })
  state = quizReducer(state, { type: 'answer', code: 'FR' })
  const firstAnswer = state
  state = quizReducer(state, { type: 'answer', code: 'US' })
  assert.equal(state, firstAnswer)
  assert.equal(state.correctCount, 1)
  state = quizReducer(state, { type: 'next' })
  assert.equal(state.phase, 'playing')
  assert.equal(state.index, 1)
  assert.equal(state.selectedCode, null)
  state = quizReducer(state, { type: 'answer', code: 'FR' })
  state = quizReducer(state, { type: 'next' })
  assert.equal(state.phase, 'finished')
  assert.equal(state.correctCount, 1)
  assert.deepEqual(state.missedCodes, ['US'])
  assert.equal(quizReducer(state, { type: 'next' }), state)
})

test('quiz cannot skip unanswered targets and new games clear previous results', () => {
  let state = quizReducer(initialQuizState, { type: 'start', deck, contentMode: 'capitals' })
  assert.equal(quizReducer(state, { type: 'next' }), state)
  state = quizReducer(state, { type: 'answer', code: 'XX' })
  state = quizReducer(state, { type: 'start', deck: [deck[1]], contentMode: 'countries' })
  assert.equal(state.correctCount, 0)
  assert.deepEqual(state.missedCodes, [])
  assert.equal(state.index, 0)
  assert.equal(state.contentMode, 'countries')
  assert.equal(quizReducer(state, { type: 'reset' }).phase, 'idle')
})

test('a run can finish once and captures the user who started it', () => {
  const lifecycle = createRunLifecycle()
  const run = lifecycle.begin('first-user')
  assert.equal(run.userId, 'first-user')
  assert.equal(lifecycle.claimFinish(run), true)
  assert.equal(lifecycle.claimFinish(run), false)
  const next = lifecycle.begin('second-user')
  assert.equal(lifecycle.isCurrent(run), false)
  assert.equal(lifecycle.claimFinish(run), false)
  assert.equal(lifecycle.claimFinish(next), true)
})

test('a save resolving after restart cannot apply its result to the new run', async () => {
  const lifecycle = createRunLifecycle()
  const old = lifecycle.begin('user')
  lifecycle.claimFinish(old)
  let release!: () => void
  const pending = new Promise<void>((resolve) => { release = resolve })
  let displayed = 'new run'
  const save = pending.then(() => {
    if (lifecycle.isCurrent(old)) displayed = 'old run saved'
  })
  lifecycle.begin('user')
  release()
  await save
  assert.equal(displayed, 'new run')
})

test('reset and unmount invalidate pending work', () => {
  const lifecycle = createRunLifecycle()
  const run = lifecycle.begin('user')
  lifecycle.invalidate()
  assert.equal(lifecycle.current(), null)
  assert.equal(lifecycle.isCurrent(run), false)
  assert.equal(lifecycle.claimFinish(run), false)
})

test('Blitz accepts normalized spellings and aliases, but rejects already named countries', () => {
  const bank = [...deck, { code: 'CI', name: 'Côte d’Ivoire', capital: 'Yamoussoukro' }]
  assert.deepEqual(matchBlitzGuess('USA', bank, new Set(), 'countries'), { ok: true, code: 'US', name: 'United States' })
  assert.deepEqual(matchBlitzGuess('cote d ivoire', bank, new Set(), 'countries'), { ok: true, code: 'CI', name: 'Côte d’Ivoire' })
  assert.deepEqual(matchBlitzGuess('France', bank, new Set(['FR']), 'countries'), { ok: false, error: 'Already named' })
  assert.equal(matchBlitzGuess('unknown', bank, new Set(), 'countries').ok, false)
})

test('Blitz capitals with a shared name remain solvable', () => {
  const bank = [
    { code: 'A', name: 'First country', capital: 'Shared city' },
    { code: 'B', name: 'Second country', capital: 'Shared city' },
  ]
  const first = matchBlitzGuess('Shared city', bank, new Set(), 'capitals')
  assert.equal(first.ok, true)
  const second = matchBlitzGuess('Shared city', bank, new Set(['A']), 'capitals')
  assert.deepEqual(second, { ok: true, code: 'B', name: 'Shared city' })
  assert.deepEqual(matchBlitzGuess('Shared city', bank, new Set(['A', 'B']), 'capitals'), { ok: false, error: 'Already named' })
})

test('Blitz bank deduplicates countries and excludes missing capitals in capitals mode', () => {
  const bank = [...deck, deck[0], { code: 'AQ', name: 'Antarctica' }]
  assert.equal(prepareBlitzBank(bank, 'countries').length, 3)
  assert.equal(prepareBlitzBank(bank, 'capitals').length, 2)
})
