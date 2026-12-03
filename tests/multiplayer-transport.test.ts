import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { WebSocket } from 'ws'
import { createLocalServer } from '../multiplayer/localServer.ts'
import { QUESTION_BANK } from '../multiplayer/domain.ts'
import type { ClientCommand, ServerEvent } from '../multiplayer/shared.ts'

async function player(port: number) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}`)
  const events: ServerEvent[] = []
  const listeners = new Set<() => void>()
  socket.on('message', (body) => {
    events.push(JSON.parse(body.toString()) as ServerEvent)
    for (const listener of listeners) listener()
  })
  await new Promise<void>((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject) })
  return {
    socket,
    async command(command: ClientCommand): Promise<ServerEvent> {
      socket.send(JSON.stringify(command))
      return this.wait((event) => 'requestId' in event && event.requestId === command.requestId)
    },
    wait(predicate: (event: ServerEvent) => boolean): Promise<ServerEvent> {
      const match = events.find(predicate)
      if (match) return Promise.resolve(match)
      return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => { listeners.delete(check); reject(new Error('Timed out waiting for server event')) }, 8000)
        const check = () => {
          const match = events.find(predicate)
          if (match) { clearTimeout(timeout); listeners.delete(check); resolve(match) }
        }
        listeners.add(check)
      })
    },
  }
}

const requestId = () => randomUUID()

test('real sockets complete an autonomous timed match, resume identity and cannot replay score', { timeout: 15_000 }, async () => {
  const server = await createLocalServer({ port: 0, config: { roundCount: 1, roundDurationMs: 1500, resultDurationMs: 100 } })
  const sockets: WebSocket[] = []
  try {
    const host = await player(server.port); sockets.push(host.socket)
    const guest = await player(server.port); sockets.push(guest.socket)
    const outsider = await player(server.port); sockets.push(outsider.socket)
    const welcome = await host.command({ type: 'create', requestId: requestId(), name: 'Host' })
    assert.equal(welcome.type, 'welcome')
    if (welcome.type !== 'welcome') throw new Error('Host not welcomed')
    const roomCode = welcome.credential.roomCode
    const joined = await guest.command({ type: 'join', requestId: requestId(), roomCode, name: 'Guest' })
    assert.equal(joined.type, 'welcome')
    if (joined.type !== 'welcome') throw new Error('Guest not welcomed')
    const denied = await outsider.command({ type: 'start', requestId: requestId(), roomCode })
    assert.equal(denied.type, 'error')
    await Promise.all([
      host.command({ type: 'ready', requestId: requestId(), roomCode, ready: true }),
      guest.command({ type: 'ready', requestId: requestId(), roomCode, ready: true }),
    ])
    const start = await host.command({ type: 'start', requestId: requestId(), roomCode })
    assert.equal(start.type, 'ack')
    if (start.type !== 'ack' || !start.snapshot.round || !start.snapshot.matchId) throw new Error('Round not started')
    const round = start.snapshot.round
    const matchId = start.snapshot.matchId
    const correctCode = QUESTION_BANK.find((country) => country.name === round.prompt.name)!.code
    const answer: ClientCommand = { type: 'answer', requestId: requestId(), roomCode, matchId, roundId: round.id, countryCode: correctCode }
    const accepted = await host.command(answer)
    assert.equal(accepted.type, 'ack')
    if (accepted.type !== 'ack') throw new Error('Answer not acknowledged')
    assert.ok(accepted.submission?.points && accepted.submission.points >= 1000)
    const duplicate = await host.command({ ...answer, requestId: requestId() })
    assert.equal(duplicate.type, 'ack')
    if (duplicate.type !== 'ack') throw new Error('Duplicate not acknowledged')
    assert.equal(duplicate.submission?.points, accepted.submission.points)
    guest.socket.terminate()
    const resumed = await player(server.port); sockets.push(resumed.socket)
    const restored = await resumed.command({ type: 'resume', requestId: requestId(), ...joined.credential })
    assert.equal(restored.type, 'welcome')
    if (restored.type !== 'welcome') throw new Error('Player not restored')
    assert.equal(restored.credential.playerId, joined.credential.playerId)
    assert.equal(restored.snapshot.players.length, 2)
    // No more commands: only the server's timer can finish this match.
    const [hostFinal, guestFinal] = await Promise.all([
      host.wait((event) => event.type === 'snapshot' && event.snapshot.phase === 'finished'),
      resumed.wait((event) => event.type === 'snapshot' && event.snapshot.phase === 'finished'),
    ])
    if (hostFinal.type !== 'snapshot' || guestFinal.type !== 'snapshot') throw new Error('Final snapshots missing')
    assert.deepEqual(hostFinal.snapshot.result, guestFinal.snapshot.result)
    assert.equal(hostFinal.snapshot.players.find((item) => item.id === welcome.credential.playerId)?.score, accepted.submission.points)
    const history = await resumed.command({ type: 'history', requestId: requestId(), ...joined.credential })
    assert.equal(history.type, 'history')
    if (history.type === 'history') assert.deepEqual(history.results[0], hostFinal.snapshot.result)
  } finally {
    for (const socket of sockets) socket.terminate()
    await server.close()
  }
})
