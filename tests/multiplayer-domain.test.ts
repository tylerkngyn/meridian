import assert from 'node:assert/strict'
import test from 'node:test'
import { currentTimer, parseCommand, scoreAnswer, snapshotFor, type GameConfig, type Room } from '../multiplayer/domain.ts'
import { MemoryRoomStore } from '../multiplayer/memoryStore.ts'
import { MultiplayerService } from '../multiplayer/service.ts'
import type { ClientCommand, PlayerCredential, ServerEvent, TimerToken } from '../multiplayer/shared.ts'

type Payload = Omit<ClientCommand, 'requestId'> | Record<string, unknown>

function harness(config: Partial<GameConfig> = {}) {
  let now = 1_000_000
  let sequence = 0
  const store = new MemoryRoomStore()
  const events = new Map<string, ServerEvent[]>()
  const scheduled: TimerToken[] = []
  let failSend = false
  let failSchedule = false
  const service = new MultiplayerService({
    store, now: () => now,
    config: { roundCount: 2, roundDurationMs: 1000, resultDurationMs: 100, roomLifetimeMs: 100_000, ...config },
    questions: [{ code: 'FR', name: 'France' }, { code: 'US', name: 'United States' }],
    send: async (id, event) => {
      if (failSend) throw new Error('transport failed')
      events.set(id, [...(events.get(id) ?? []), structuredClone(event)])
    },
    schedule: async (timer) => {
      if (failSchedule) throw new Error('scheduler failed')
      scheduled.push(timer)
    },
  })
  async function command(id: string, payload: Payload, requestId = `request-${++sequence}`): Promise<ServerEvent> {
    const before = events.get(id)?.length ?? 0
    await service.handle(id, { ...payload, requestId })
    const response = events.get(id)?.slice(before).find((event) => 'requestId' in event && event.requestId === requestId)
    assert.ok(response, `missing response to ${JSON.stringify(payload)}`)
    return response
  }
  async function create(id = 'host', name = 'Host'): Promise<PlayerCredential> {
    const event = await command(id, { type: 'create', name })
    assert.equal(event.type, 'welcome')
    if (event.type !== 'welcome') throw new Error('expected welcome')
    return event.credential
  }
  async function join(code: string, id = 'guest', name = 'Guest'): Promise<PlayerCredential> {
    const event = await command(id, { type: 'join', roomCode: code, name })
    assert.equal(event.type, 'welcome')
    if (event.type !== 'welcome') throw new Error('expected welcome')
    return event.credential
  }
  async function room(code: string): Promise<Room> {
    const found = await store.getRoom(code)
    assert.ok(found)
    return found
  }
  async function ready(id: string, code: string) {
    assert.equal((await command(id, { type: 'ready', roomCode: code, ready: true })).type, 'ack')
  }
  async function start(code: string) {
    await ready('host', code)
    await ready('guest', code)
    assert.equal((await command('host', { type: 'start', roomCode: code })).type, 'ack')
    return room(code)
  }
  async function two(startMatch = true) {
    const host = await create()
    const guest = await join(host.roomCode)
    if (startMatch) await start(host.roomCode)
    return { host, guest }
  }
  async function transition(code: string) {
    const timer = currentTimer(await room(code))
    assert.ok(timer)
    now = Math.max(now, timer.deadline)
    return service.advance(timer)
  }
  function answerPayload(state: Room, countryCode = state.rounds[state.roundIndex].question.code) {
    return { type: 'answer', roomCode: state.code, matchId: state.matchId!, roundId: state.rounds[state.roundIndex].id, countryCode }
  }
  return {
    store, service, events, scheduled, command, create, join, room, start, ready, two, transition, answerPayload,
    setNow: (value: number) => { now = value },
    getNow: () => now,
    failSend: (value: boolean) => { failSend = value },
    failSchedule: (value: boolean) => { failSchedule = value },
  }
}

function errorCode(event: ServerEvent): string {
  assert.equal(event.type, 'error')
  return event.type === 'error' ? event.code : ''
}

test('multiplayer scoring uses server timing with strict absolute deadline', () => {
  assert.equal(scoreAnswer(true, 100, 100, 1100), 1500)
  assert.equal(scoreAnswer(true, 600, 100, 1100), 1250)
  assert.equal(scoreAnswer(true, 1099, 100, 1100), 1000)
  assert.equal(scoreAnswer(true, 1100, 100, 1100), 0)
  assert.equal(scoreAnswer(false, 100, 100, 1100), 0)
  assert.equal(scoreAnswer(true, 99, 100, 1100), 0)
})

test('strict payload schemas reject client authority, control characters and invalid codes', () => {
  assert.throws(() => parseCommand({ type: 'create', name: 'Host', requestId: 'r', score: 10000 }))
  assert.throws(() => parseCommand({ type: 'create', name: 'bad\nname', requestId: 'r' }))
  assert.throws(() => parseCommand({ type: 'answer', requestId: 'r', roomCode: 'ABCDEF', matchId: 'm', roundId: 'r', countryCode: 'ZZ' }))
  assert.equal(parseCommand({ type: 'join', requestId: 'r', roomCode: 'abcdef', name: ' José ' }).type, 'join')
})

test('create and join retries preserve player identity and welcome credentials', async () => {
  const h = harness()
  const first = await h.command('host', { type: 'create', name: 'Host' }, 'create-id')
  const repeated = await h.command('host', { type: 'create', name: 'Host' }, 'create-id')
  assert.equal(first.type, 'welcome')
  assert.deepEqual(repeated, first)
  if (first.type !== 'welcome') return
  const payload = { type: 'join', roomCode: first.credential.roomCode, name: 'Guest' }
  const guest = await h.command('guest', payload, 'join-id')
  assert.deepEqual(await h.command('guest', payload, 'join-id'), guest)
  const state = await h.room(first.credential.roomCode)
  assert.equal(Object.keys(state.players).length, 2)
  assert.notEqual(state.players[first.credential.playerId].tokenHash, first.credential.reconnectToken)
  assert.ok(!JSON.stringify(first.snapshot).includes(first.credential.reconnectToken))
  assert.ok(!JSON.stringify(first.snapshot).includes('tokenHash'))
  assert.equal(errorCode(await h.command('host', { type: 'create', name: 'Other' }, 'create-id')), 'REQUEST_ID_REUSED')
})

test('one socket cannot concurrently own multiple rooms; leaving releases its binding atomically', async () => {
  const h = harness()
  const responses = await Promise.all([
    h.command('host', { type: 'create', name: 'First' }, 'create-one'),
    h.command('host', { type: 'create', name: 'Second' }, 'create-two'),
  ])
  assert.equal(responses.filter((event) => event.type === 'welcome').length, 1)
  assert.equal(h.store.rooms.size, 1)
  const created = responses.find((event) => event.type === 'welcome')
  assert.ok(created?.type === 'welcome')
  assert.equal((await h.command('host', { type: 'leave', roomCode: created.credential.roomCode })).type, 'ack')
  assert.equal(await h.store.getConnection('host'), null)
  assert.equal((await h.command('host', { type: 'create', name: 'New room' })).type, 'welcome')
})

test('lobby enforces membership, host privilege, readiness, unique names and eight-player capacity', async () => {
  const h = harness()
  const { host } = await h.two(false)
  assert.equal(errorCode(await h.command('stranger', { type: 'start', roomCode: host.roomCode })), 'NOT_AUTHENTICATED')
  assert.equal(errorCode(await h.command('guest', { type: 'start', roomCode: host.roomCode })), 'HOST_ONLY')
  assert.equal(errorCode(await h.command('host', { type: 'start', roomCode: host.roomCode })), 'NOT_READY')
  assert.equal(errorCode(await h.command('same-name', { type: 'join', roomCode: host.roomCode, name: 'host' })), 'NAME_TAKEN')
  for (let index = 2; index < 8; index += 1) await h.join(host.roomCode, `player-${index}`, `Player ${index}`)
  assert.equal(errorCode(await h.command('ninth', { type: 'join', roomCode: host.roomCode, name: 'Ninth' })), 'ROOM_FULL')
  assert.equal(Object.keys((await h.room(host.roomCode)).players).length, 8)
})

test('simultaneous players and duplicate answer requests award each player at most once', async () => {
  const h = harness()
  const { host, guest } = await h.two()
  const initial = await h.room(host.roomCode)
  const payload = h.answerPayload(initial)
  h.setNow(initial.rounds[0].startedAt + 500)
  const events = await Promise.all([
    h.command('host', payload, 'host-answer'), h.command('host', payload, 'host-answer'),
    h.command('guest', payload, 'guest-answer'),
  ])
  assert.ok(events.every((event) => event.type === 'ack'))
  const state = await h.room(host.roomCode)
  assert.equal(state.players[host.playerId].score, 1250)
  assert.equal(state.players[guest.playerId].score, 1250)
  assert.equal(Object.keys(state.rounds[0].submissions).length, 2)
  assert.equal(h.store.submissions.size, 2)
  await h.command('host', payload, 'new-replay-request')
  assert.equal((await h.room(host.roomCode)).players[host.playerId].score, 1250)
})

test('concurrent conflicting answers lock the first accepted answer', async () => {
  const h = harness()
  const { host } = await h.two()
  const state = await h.room(host.roomCode)
  const responses = await Promise.all([
    h.command('host', h.answerPayload(state, 'FR'), 'answer-fr'),
    h.command('host', h.answerPayload(state, 'US'), 'answer-us'),
  ])
  assert.equal(responses.filter((event) => event.type === 'ack').length, 1)
  assert.equal(responses.filter((event) => event.type === 'error').length, 1)
  assert.equal(h.store.submissions.size, 1)
  assert.equal(Object.keys((await h.room(host.roomCode)).rounds[0].submissions).length, 1)
})

test('late answers are rejected even while the round worker is delayed', async () => {
  const h = harness()
  const { host } = await h.two()
  const state = await h.room(host.roomCode)
  h.setNow(state.rounds[0].deadline)
  const event = await h.command('host', h.answerPayload(state))
  assert.equal(errorCode(event), 'ROUND_CLOSED')
  assert.equal((await h.room(host.roomCode)).phase, 'round')
  assert.equal(h.store.submissions.size, 0)
  assert.equal((await h.room(host.roomCode)).players[host.playerId].score, 0)
})

test('accepted answers can be safely retried after the deadline without earning more points', async () => {
  const h = harness()
  const { host } = await h.two()
  const state = await h.room(host.roomCode)
  const payload = h.answerPayload(state)
  assert.equal((await h.command('host', payload)).type, 'ack')
  h.setNow(state.rounds[0].deadline + 9999)
  assert.equal((await h.command('host', payload)).type, 'ack')
  assert.equal((await h.room(host.roomCode)).players[host.playerId].score, 1500)
  assert.equal(h.store.submissions.size, 1)
})

test('refresh resumes the same identity and delayed disconnect cannot evict the new socket', async () => {
  const h = harness()
  const { host } = await h.two()
  const before = await h.room(host.roomCode)
  await h.command('host', h.answerPayload(before))
  await h.service.disconnect('host')
  const welcome = await h.command('host-refreshed', { type: 'resume', ...host })
  assert.equal(welcome.type, 'welcome')
  const current = await h.room(host.roomCode)
  assert.equal(current.players[host.playerId].connectionId, 'host-refreshed')
  assert.equal(current.players[host.playerId].score, 1500)
  assert.equal(Object.keys(current.players).length, 2)
  await h.service.disconnect('host')
  assert.equal((await h.room(host.roomCode)).players[host.playerId].connectionId, 'host-refreshed')
  assert.equal(errorCode(await h.command('host', { type: 'sync', roomCode: host.roomCode })), 'NOT_AUTHENTICATED')
  const wrong = { type: 'resume', ...host, reconnectToken: 'x'.repeat(43) }
  assert.equal(errorCode(await h.command('imposter', wrong)), 'INVALID_CREDENTIAL')
  assert.equal((await h.command('host-refreshed', h.answerPayload(before))).type, 'ack')
  assert.equal(h.store.submissions.size, 1)
})

test('lobby host disconnect preserves ownership; explicit host leave transfers it', async () => {
  const h = harness()
  const { host, guest } = await h.two(false)
  await h.service.disconnect('host')
  let state = await h.room(host.roomCode)
  assert.equal(state.hostId, host.playerId)
  assert.equal(state.players[host.playerId].connectionId, null)
  assert.equal(errorCode(await h.command('guest', { type: 'start', roomCode: host.roomCode })), 'HOST_ONLY')
  await h.command('host-new', { type: 'resume', ...host })
  await h.command('host-new', { type: 'leave', roomCode: host.roomCode })
  state = await h.room(host.roomCode)
  assert.equal(state.hostId, guest.playerId)
  assert.equal(Object.keys(state.players).length, 1)
})

test('active-match joins are rejected and leaving forfeits further answers without losing earned points', async () => {
  const h = harness()
  const { host } = await h.two()
  const state = await h.room(host.roomCode)
  await h.command('host', h.answerPayload(state))
  assert.equal(errorCode(await h.command('late', { type: 'join', roomCode: host.roomCode, name: 'Late' })), 'MATCH_STARTED')
  await h.command('host', { type: 'leave', roomCode: host.roomCode })
  const next = await h.room(host.roomCode)
  assert.equal(next.players[host.playerId].left, true)
  assert.equal(next.players[host.playerId].score, 1500)
  assert.equal(errorCode(await h.command('again', { type: 'resume', ...host })), 'INVALID_CREDENTIAL')
})

test('stale and early timers are no-ops, and stale round and match answers cannot affect a new round', async () => {
  const h = harness()
  const { host } = await h.two()
  const first = await h.room(host.roomCode)
  const firstTimer = currentTimer(first)!
  await h.service.advance(firstTimer)
  assert.equal((await h.room(host.roomCode)).revision, first.revision)
  await h.transition(host.roomCode)
  await h.transition(host.roomCode)
  const second = await h.room(host.roomCode)
  assert.equal(second.roundIndex, 1)
  const next = await h.service.advance(firstTimer)
  assert.deepEqual(next, currentTimer(second))
  assert.equal((await h.room(host.roomCode)).revision, second.revision)
  assert.equal(errorCode(await h.command('host', h.answerPayload(first))), 'STALE_ROUND')
  assert.equal(errorCode(await h.command('host', { ...h.answerPayload(second), matchId: 'old-match' })), 'STALE_MATCH')
  assert.equal((await h.room(host.roomCode)).players[host.playerId].score, 0)
})

test('durable timer flow completes with everyone disconnected and finalization is idempotent', async () => {
  const h = harness()
  const { host, guest } = await h.two()
  await h.service.disconnect('host')
  await h.service.disconnect('guest')
  await h.transition(host.roomCode)
  await h.transition(host.roomCode)
  await h.transition(host.roomCode)
  const lastTimer = currentTimer(await h.room(host.roomCode))!
  h.setNow(lastTimer.deadline)
  await Promise.all([h.service.advance(lastTimer), h.service.advance(lastTimer)])
  const finished = await h.room(host.roomCode)
  assert.equal(finished.phase, 'finished')
  assert.equal(h.store.results.size, 1)
  assert.equal(await h.service.advance(lastTimer), null)
  assert.equal((await h.room(host.roomCode)).revision, finished.revision)
  assert.deepEqual(snapshotFor(finished, host.playerId, h.getNow()).result, snapshotFor(finished, guest.playerId, h.getNow()).result)
  assert.deepEqual(finished.result?.standings.map((player) => player.rank), [1, 1])
})

test('completed results remain private to participants and readable after room expiry', async () => {
  const h = harness({ roundCount: 1 })
  const { host } = await h.two()
  const before = await h.room(host.roomCode)
  await h.command('host', h.answerPayload(before))
  await h.transition(host.roomCode)
  await h.transition(host.roomCode)
  const finished = await h.room(host.roomCode)
  h.setNow(finished.expiresAt + 1)
  const history = await h.command('history-browser', { type: 'history', ...host })
  assert.equal(history.type, 'history')
  if (history.type === 'history') assert.deepEqual(history.results, [finished.result])
  assert.equal(errorCode(await h.command('imposter', { type: 'history', ...host, reconnectToken: 'x'.repeat(43) })), 'INVALID_CREDENTIAL')
  assert.equal(errorCode(await h.command('expired-resume', { type: 'resume', ...host })), 'ROOM_EXPIRED')
})

test('logical room expiration is enforced before TTL cleanup', async () => {
  const h = harness()
  const host = await h.create()
  const state = await h.room(host.roomCode)
  h.setNow(state.expiresAt)
  assert.ok(await h.store.getRoom(host.roomCode))
  assert.equal(errorCode(await h.command('guest', { type: 'join', roomCode: host.roomCode, name: 'Guest' })), 'ROOM_EXPIRED')
  assert.equal(errorCode(await h.command('host', { type: 'sync', roomCode: host.roomCode })), 'ROOM_EXPIRED')
  assert.equal(await h.service.ensureProgress(host.roomCode), null)
})

test('accepted state survives failed delivery and scheduling can recover after a lost startup effect', async () => {
  const h = harness()
  const { host } = await h.two(false)
  h.failSchedule(true)
  const room = await h.start(host.roomCode)
  assert.equal(room.phase, 'round')
  h.failSchedule(false)
  assert.deepEqual(await h.service.ensureProgress(host.roomCode), currentTimer(room))
  assert.ok(h.scheduled.length > 0)
  h.failSend(true)
  await h.service.handle('host', { ...h.answerPayload(room), requestId: 'lost-ack' })
  assert.equal(h.store.submissions.size, 1)
  h.failSend(false)
  const replay = await h.command('host', h.answerPayload(room), 'lost-ack')
  assert.equal(replay.type, 'ack')
  assert.equal((await h.room(host.roomCode)).players[host.playerId].score, 1500)
})


test('a lost leave acknowledgement can be retried after membership was removed', async () => {
  const h = harness()
  const host = await h.create()
  const payload = { type: 'leave', roomCode: host.roomCode }
  assert.equal((await h.command('host', payload, 'leave-id')).type, 'ack')
  const revision = (await h.room(host.roomCode)).revision
  assert.equal((await h.command('host', payload, 'leave-id')).type, 'ack')
  assert.equal((await h.room(host.roomCode)).revision, revision)
})

test('configuration bounds final snapshot size by limiting player-round combinations', () => {
  assert.throws(() => harness({ roundCount: 20, maxPlayers: 8 }))
  assert.doesNotThrow(() => harness({ roundCount: 20, maxPlayers: 4 }))
})


test('a timer belonging to another match cannot take over current progression', async () => {
  const h = harness()
  const { host } = await h.two()
  const room = await h.room(host.roomCode)
  const timer = currentTimer(room)!
  assert.equal(await h.service.advance({ ...timer, matchId: 'another-match' }), null)
  assert.equal((await h.room(host.roomCode)).revision, room.revision)
})

test('repeated lobby join and leave cycles never accumulate departed players or bindings', async () => {
  const h = harness()
  const host = await h.create()
  for (let index = 0; index < 30; index += 1) {
    const connectionId = `guest-cycle-${index}`
    await h.join(host.roomCode, connectionId, `Guest ${index}`)
    assert.equal(Object.keys((await h.room(host.roomCode)).players).length, 2)
    assert.equal((await h.command(connectionId, { type: 'leave', roomCode: host.roomCode })).type, 'ack')
    const room = await h.room(host.roomCode)
    assert.equal(Object.keys(room.players).length, 1)
    assert.equal(snapshotFor(room, host.playerId, h.getNow()).players.length, 1)
    assert.equal(await h.store.getConnection(connectionId), null)
  }
  assert.equal(h.store.connections.size, 1)
})

test('snapshots expose only the current prompt and reveal its answer after closing the round', async () => {
  const h = harness()
  const { host } = await h.two()
  const room = await h.room(host.roomCode)
  const current = snapshotFor(room, host.playerId, h.getNow())
  assert.ok(current.round)
  assert.deepEqual(Object.keys(current.round), ['id', 'number', 'prompt', 'deadline'])
  assert.equal(current.round.prompt.name, room.rounds[0].question.name)
  const encoded = JSON.stringify(current)
  assert.ok(!encoded.includes(room.rounds[1].id))
  assert.ok(!encoded.includes(room.rounds[1].question.name))
  assert.ok(!encoded.includes('tokenHash'))
  assert.ok(!encoded.includes('reconnectToken'))
  assert.ok(!encoded.includes('connectionId'))
  await h.transition(host.roomCode)
  const results = snapshotFor(await h.room(host.roomCode), host.playerId, h.getNow())
  assert.equal(results.round?.answerCode, room.rounds[0].question.code)
  assert.ok(!JSON.stringify(results).includes(room.rounds[1].id))
})


test('a nearly expired lobby cannot start a match that would outlive its room', async () => {
  const h = harness()
  const { host } = await h.two(false)
  await h.ready('host', host.roomCode)
  await h.ready('guest', host.roomCode)
  const lobby = await h.room(host.roomCode)
  const requiredLifetime = lobby.config.roundCount * (lobby.config.roundDurationMs + lobby.config.resultDurationMs) + 60_000
  h.setNow(lobby.expiresAt - requiredLifetime)
  const event = await h.command('host', { type: 'start', roomCode: host.roomCode })
  assert.equal(errorCode(event), 'ROOM_EXPIRING')
  const unchanged = await h.room(host.roomCode)
  assert.equal(unchanged.phase, 'lobby')
  assert.equal(unchanged.revision, lobby.revision)
  assert.equal(unchanged.matchId, null)
})
