import { createHash, randomUUID } from 'node:crypto'
import {
  chooseQuestions, currentTimer, DEFAULT_CONFIG, finishResult, GameError, hashToken,
  issueCredential, makeRoomCode, parseCommand, scoreAnswer, snapshotFor, tokenMatches,
  type AcceptedSubmission, type GameConfig, type Player, type Question, type Room, type StoredResult,
} from './domain.ts'
import type { ClientCommand, PlayerCredential, ServerEvent, TimerToken } from './shared.ts'

export interface ConnectionBinding {
  connectionId: string
  roomCode: string
  playerId: string
  expiresAt: number
}

export interface RequestReceipt {
  key: string
  requestId: string
  connectionId: string
  commandType: ClientCommand['type']
  fingerprint: string
  roomCode: string
  playerId: string
  expiresAt: number
  /** Short-lived private welcome receipt, encrypted by DynamoDB at rest; never logged. */
  credential?: PlayerCredential
}

export interface RoomCommit {
  now?: number
  room: Room
  /** null = atomically create only if the code is unused. */
  expectedRevision: number | null
  connection?: ConnectionBinding
  removeConnection?: { connectionId: string; roomCode: string; playerId: string }
  receipt?: RequestReceipt
  submission?: AcceptedSubmission
  result?: StoredResult
}

export interface RoomStore {
  getRoom(roomCode: string): Promise<Room | null>
  getConnection(connectionId: string): Promise<ConnectionBinding | null>
  deleteConnection(connectionId: string): Promise<void>
  getReceipt(key: string): Promise<RequestReceipt | null>
  getResult(roomCode: string): Promise<StoredResult | null>
  /** Atomically condition room revision, fresh request receipt, accepted submission and result. */
  commit(change: RoomCommit): Promise<boolean>
}

export interface ServiceOptions {
  store: RoomStore
  send: (connectionId: string, event: ServerEvent) => Promise<void>
  /** Durable production scheduling comes from the room stream outbox; local uses this hook. */
  schedule?: (timer: TimerToken) => Promise<void>
  now?: () => number
  config?: Partial<GameConfig>
  questions?: readonly Question[]
  onEvent?: (name: string, details: Record<string, string | number>) => void
}

const MAX_RETRIES = 24
const MATCH_START_WORKER_GRACE_MS = 60_000

export class MultiplayerService {
  readonly store: RoomStore
  readonly config: GameConfig
  private readonly options: ServiceOptions
  private readonly now: () => number

  constructor(options: ServiceOptions) {
    this.options = options
    this.store = options.store
    this.now = options.now ?? Date.now
    this.config = { ...DEFAULT_CONFIG, ...options.config }
    const config = this.config
    if (!Number.isInteger(config.roundCount) || config.roundCount < 1 || config.roundCount > 20 ||
      !Number.isInteger(config.maxPlayers) || config.maxPlayers < 2 || config.maxPlayers > 8 ||
      config.roundCount * config.maxPlayers > 80 ||
      config.roundDurationMs < 100 || config.roundDurationMs > 120_000 ||
      config.resultDurationMs < 100 || config.resultDurationMs > 30_000 ||
      config.roomLifetimeMs <= config.roundCount * (config.roundDurationMs + config.resultDurationMs) ||
      !Object.values(config).every((value) => Number.isFinite(value) && value > 0)) {
      throw new Error('Invalid multiplayer configuration.')
    }
  }

  async handle(connectionId: string, input: unknown): Promise<void> {
    let requestId: string | undefined
    if (typeof input === 'object' && input !== null && 'requestId' in input && typeof input.requestId === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(input.requestId)) requestId = input.requestId
    try {
      const command = parseCommand(input)
      requestId = command.requestId
      if (command.type === 'history') {
        await this.history(connectionId, command)
        return
      }
      if (command.type === 'create' || command.type === 'join') {
        await this.enter(connectionId, command)
        return
      }
      if (command.type === 'resume') {
        await this.resume(connectionId, command)
        return
      }
      await this.command(connectionId, command)
    } catch (error) {
      const known = error instanceof GameError
      const code = known ? error.code : 'TEMPORARY_FAILURE'
      this.options.onEvent?.('CommandRejected', { code })
      await this.deliver(connectionId, {
        type: 'error', ...(requestId ? { requestId } : {}), code,
        message: known ? error.message : 'The server could not complete this request. Please retry.',
      })
    }
  }

  private receipt(connectionId: string, command: ClientCommand, room: Room, playerId: string, credential?: PlayerCredential): RequestReceipt {
    return {
      key: `${connectionId}:${command.requestId}`, requestId: command.requestId, connectionId,
      commandType: command.type, fingerprint: createHash('sha256').update(JSON.stringify(command)).digest('hex'),
      roomCode: room.code, playerId, expiresAt: this.now() + room.config.receiptLifetimeMs,
      ...(credential ? { credential } : {}),
    }
  }

  private async existingReceipt(connectionId: string, command: ClientCommand): Promise<RequestReceipt | null> {
    const receipt = await this.store.getReceipt(`${connectionId}:${command.requestId}`)
    if (!receipt) return null
    if (receipt.expiresAt <= this.now()) throw new GameError('REQUEST_EXPIRED', 'This request has expired. Reconnect to recover the current room.')
    const fingerprint = createHash('sha256').update(JSON.stringify(command)).digest('hex')
    if (receipt.fingerprint !== fingerprint) throw new GameError('REQUEST_ID_REUSED', 'Use a new request ID for a different command.')
    return receipt
  }

  private requireLive(room: Room | null): Room {
    if (!room) throw new GameError('ROOM_NOT_FOUND', 'Room not found. Check the invite code.')
    if (this.now() >= room.expiresAt) throw new GameError('ROOM_EXPIRED', 'This room has expired. Create a new room.')
    return room
  }

  private async boundPlayer(connectionId: string, room: Room): Promise<Player> {
    const binding = await this.store.getConnection(connectionId)
    const player = binding?.roomCode === room.code ? room.players[binding.playerId] : undefined
    if (!player || player.left || player.connectionId !== connectionId || binding!.expiresAt <= this.now()) {
      throw new GameError('NOT_AUTHENTICATED', 'Reconnect to the room before sending commands.')
    }
    return player
  }

  private async requireFreeConnection(connectionId: string): Promise<void> {
    const binding = await this.store.getConnection(connectionId)
    if (binding && binding.expiresAt > this.now()) {
      throw new GameError('ALREADY_IN_ROOM', 'Leave the current room, or reconnect with a new socket, before joining another one.')
    }
  }

  private async enter(connectionId: string, command: Extract<ClientCommand, { type: 'create' | 'join' }>): Promise<void> {
    for (let attempt = 0; attempt < MAX_RETRIES; attempt += 1) {
      const prior = await this.existingReceipt(connectionId, command)
      if (prior?.credential) {
        const room = this.requireLive(await this.store.getRoom(prior.roomCode))
        const player = room.players[prior.playerId]
        if (!player || player.left || player.connectionId !== connectionId) throw new GameError('SESSION_REPLACED', 'This room session has moved to another connection.')
        await this.deliver(connectionId, { type: 'welcome', requestId: command.requestId, credential: prior.credential, snapshot: snapshotFor(room, player.id, this.now()) })
        return
      }
      await this.requireFreeConnection(connectionId)
      const now = this.now()
      const existing = command.type === 'join' ? this.requireLive(await this.store.getRoom(command.roomCode)) : null
      if (existing && existing.phase !== 'lobby') throw new GameError('MATCH_STARTED', 'This match has started. Ask the host for a new room.')
      if (existing && Object.values(existing.players).filter((player) => !player.left).length >= existing.config.maxPlayers) throw new GameError('ROOM_FULL', 'This room already has eight players.')
      if (existing && Object.values(existing.players).some((player) => !player.left && player.name.toLocaleLowerCase() === command.name.toLocaleLowerCase())) {
        throw new GameError('NAME_TAKEN', 'Choose a different display name for this room.')
      }
      const code = existing?.code ?? makeRoomCode()
      // Results outlive room TTL. Do not reuse an invite code while old results remain.
      if (!existing && await this.store.getResult(code)) continue
      const credential = issueCredential(code)
      const player: Player = { id: credential.playerId, name: command.name, tokenHash: hashToken(credential.reconnectToken), connectionId, ready: false, score: 0, left: false, joinedAt: now }
      const room: Room = existing ? structuredClone(existing) : {
        code, revision: 0, createdAt: now, expiresAt: now + this.config.roomLifetimeMs,
        hostId: player.id, phase: 'lobby', players: {}, matchId: null, rounds: [], roundIndex: 0, deadline: null, config: this.config,
      }
      room.players[player.id] = player
      if (!room.hostId) room.hostId = player.id
      room.revision += 1
      if (!await this.store.commit({
        now: this.now(),
        room, expectedRevision: existing?.revision ?? null,
        connection: { connectionId, roomCode: code, playerId: player.id, expiresAt: room.expiresAt },
        receipt: this.receipt(connectionId, command, room, player.id, credential),
      })) continue
      await this.deliver(connectionId, { type: 'welcome', requestId: command.requestId, credential, snapshot: snapshotFor(room, player.id, this.now()) })
      await this.broadcast(room, connectionId)
      this.options.onEvent?.('PlayerJoined', { roomCode: room.code, count: Object.keys(room.players).length })
      return
    }
    throw new GameError('BUSY', 'The room changed repeatedly. Please retry.')
  }

  private async resume(connectionId: string, command: Extract<ClientCommand, { type: 'resume' }>): Promise<void> {
    for (let attempt = 0; attempt < MAX_RETRIES; attempt += 1) {
      const room = this.requireLive(await this.store.getRoom(command.roomCode))
      const player = room.players[command.playerId]
      if (!player || player.left || !tokenMatches(command.reconnectToken, player.tokenHash)) throw new GameError('INVALID_CREDENTIAL', 'This reconnect credential is invalid. Rejoin from the invite code.')
      const bound = await this.store.getConnection(connectionId)
      if (bound && (bound.roomCode !== room.code || bound.playerId !== player.id)) await this.requireFreeConnection(connectionId)
      const next = structuredClone(room)
      next.players[player.id].connectionId = connectionId
      next.revision += 1
      const existing = await this.existingReceipt(connectionId, command)
      if (existing && player.connectionId === connectionId) {
        await this.deliver(connectionId, { type: 'welcome', requestId: command.requestId, credential: { roomCode: room.code, playerId: player.id, reconnectToken: command.reconnectToken }, snapshot: snapshotFor(room, player.id, this.now()) })
        await this.schedule(room)
        return
      }
      if (!await this.store.commit({
        now: this.now(),
        room: next, expectedRevision: room.revision,
        connection: { connectionId, roomCode: room.code, playerId: player.id, expiresAt: room.expiresAt },
        ...(existing ? {} : { receipt: this.receipt(connectionId, command, next, player.id) }),
      })) continue
      await this.deliver(connectionId, { type: 'welcome', requestId: command.requestId, credential: { roomCode: room.code, playerId: player.id, reconnectToken: command.reconnectToken }, snapshot: snapshotFor(next, player.id, this.now()) })
      await this.broadcast(next, connectionId)
      await this.schedule(next)
      this.options.onEvent?.('PlayerResumed', { roomCode: room.code })
      return
    }
    throw new GameError('BUSY', 'Reconnect is busy. Please retry.')
  }

  private async command(connectionId: string, command: Exclude<ClientCommand, { type: 'create' | 'join' | 'resume' | 'history' }>): Promise<void> {
    for (let attempt = 0; attempt < MAX_RETRIES; attempt += 1) {
      const room = this.requireLive(await this.store.getRoom(command.roomCode))
      const prior = await this.existingReceipt(connectionId, command)
      // A successful leave removes its binding; its connection-scoped receipt remains replayable.
      if (prior && command.type === 'leave') {
        await this.deliver(connectionId, { type: 'ack', requestId: command.requestId, snapshot: snapshotFor(room, prior.playerId, this.now()) })
        return
      }
      const player = await this.boundPlayer(connectionId, room)
      if (prior) {
        await this.deliver(connectionId, { type: 'ack', requestId: command.requestId, snapshot: snapshotFor(room, player.id, this.now()) })
        await this.schedule(room)
        return
      }
      if (command.type === 'sync') {
        await this.deliver(connectionId, { type: 'ack', requestId: command.requestId, snapshot: snapshotFor(room, player.id, this.now()) })
        await this.schedule(room)
        return
      }
      const next = structuredClone(room)
      let submission: AcceptedSubmission | undefined
      if (command.type === 'ready') {
        if (room.phase !== 'lobby') throw new GameError('INVALID_PHASE', 'Readiness can only change in the lobby.')
        next.players[player.id].ready = command.ready
      } else if (command.type === 'start') {
        if (room.hostId !== player.id) throw new GameError('HOST_ONLY', 'Only the host can start the match.')
        if (room.phase !== 'lobby') throw new GameError('MATCH_STARTED', 'This match has already started.')
        const active = Object.values(room.players).filter((member) => !member.left)
        if (active.length < 2) throw new GameError('NOT_ENOUGH_PLAYERS', 'At least two players are needed to start.')
        if (active.some((member) => !member.connectionId || !member.ready)) throw new GameError('NOT_READY', 'Every player must be connected and ready.')
        const now = this.now()
        const minimumLifetime = room.config.roundCount * (room.config.roundDurationMs + room.config.resultDurationMs) + MATCH_START_WORKER_GRACE_MS
        if (room.expiresAt - now <= minimumLifetime) {
          throw new GameError('ROOM_EXPIRING', 'This room expires too soon to finish a match. Create a fresh room and invite the players again.')
        }
        const questions = chooseQuestions(room.config.roundCount, this.options.questions)
        next.matchId = randomUUID()
        next.rounds = questions.map((question) => ({ id: randomUUID(), question, startedAt: 0, deadline: 0, submissions: {} }))
        next.roundIndex = 0
        next.phase = 'round'
        next.rounds[0].startedAt = now
        next.rounds[0].deadline = now + room.config.roundDurationMs
        next.deadline = next.rounds[0].deadline
      } else if (command.type === 'answer') {
        if (command.matchId !== room.matchId) throw new GameError('STALE_MATCH', 'This answer belongs to a different match.')
        const answeredRound = room.rounds.find((round) => round.id === command.roundId)
        const previous = answeredRound?.submissions[player.id]
        if (previous) {
          if (previous.countryCode !== command.countryCode) throw new GameError('ALREADY_ANSWERED', 'Your first answer for this round is locked in.')
          await this.deliver(connectionId, { type: 'ack', requestId: command.requestId, snapshot: snapshotFor(room, player.id, this.now()), submission: previous })
          return
        }
        const round = next.rounds[next.roundIndex]
        if (room.phase !== 'round' || round?.id !== command.roundId) throw new GameError('STALE_ROUND', 'This round is no longer accepting answers.')
        const now = this.now()
        if (now >= round.deadline) throw new GameError('ROUND_CLOSED', 'Time is up. This answer was not accepted.')
        const correct = command.countryCode === round.question.code
        submission = {
          roomCode: room.code, matchId: command.matchId, roundId: command.roundId, playerId: player.id,
          requestId: command.requestId, countryCode: command.countryCode, acceptedAt: now, correct,
          points: scoreAnswer(correct, now, round.startedAt, round.deadline), expiresAt: now + room.config.resultLifetimeMs,
        }
        round.submissions[player.id] = submission
        next.players[player.id].score += submission.points
      } else if (command.type === 'leave') {
        next.players[player.id].connectionId = null
        next.players[player.id].ready = false
        next.players[player.id].left = true
        if (next.phase === 'lobby') {
          // Remove a lobby seat, but retain the departed host's receipt so retries are recognizable.
          delete next.players[player.id]
        }
        if (next.hostId === player.id) {
          const remaining = Object.values(next.players).filter((member) => !member.left)
            .sort((a, b) => a.joinedAt - b.joinedAt || a.id.localeCompare(b.id))
          next.hostId = remaining[0]?.id ?? ''
        }
      }
      next.revision += 1
      if (!await this.store.commit({
        now: this.now(),
        room: next, expectedRevision: room.revision, receipt: this.receipt(connectionId, command, next, player.id),
        ...(submission ? { submission } : {}),
        ...(command.type === 'leave' ? { removeConnection: { connectionId, roomCode: room.code, playerId: player.id } } : {}),
      })) continue
      await this.deliver(connectionId, { type: 'ack', requestId: command.requestId, snapshot: snapshotFor(next, player.id, this.now()), ...(submission ? { submission } : {}) })
      await this.broadcast(next, connectionId)
      await this.schedule(next)
      this.options.onEvent?.(command.type === 'answer' ? 'AnswerAccepted' : 'RoomUpdated', { roomCode: room.code, revision: next.revision })
      return
    }
    throw new GameError('BUSY', 'The room is busy. Please retry your command.')
  }

  async disconnect(connectionId: string): Promise<void> {
    const binding = await this.store.getConnection(connectionId)
    if (!binding) return
    for (let attempt = 0; attempt < MAX_RETRIES; attempt += 1) {
      const room = await this.store.getRoom(binding.roomCode)
      const player = room?.players[binding.playerId]
      // A delayed disconnect from an old socket cannot disconnect a refreshed player.
      if (!room || !player || player.connectionId !== connectionId) break
      const next = structuredClone(room)
      next.players[player.id].connectionId = null
      next.players[player.id].ready = false
      next.revision += 1
      if (!await this.store.commit({ now: this.now(), room: next, expectedRevision: room.revision })) continue
      await this.broadcast(next)
      this.options.onEvent?.('PlayerDisconnected', { roomCode: room.code })
      break
    }
    await this.store.deleteConnection(connectionId)
  }

  /** One safe transition. A late worker starts the next round with a fresh full deadline. */
  async advance(timer: TimerToken): Promise<TimerToken | null> {
    for (let attempt = 0; attempt < MAX_RETRIES; attempt += 1) {
      const room = await this.store.getRoom(timer.roomCode)
      if (!room || room.expiresAt <= this.now()) return null
      const current = currentTimer(room)
      if (!current) return null
      if (current.matchId !== timer.matchId) return null
      if (current.roundId !== timer.roundId || current.phase !== timer.phase || current.deadline !== timer.deadline) return current
      const now = this.now()
      if (now < timer.deadline) return current
      const next = structuredClone(room)
      let result: StoredResult | undefined
      if (room.phase === 'round') {
        next.phase = 'round-result'
        next.deadline = now + room.config.resultDurationMs
      } else if (room.roundIndex + 1 < room.rounds.length) {
        next.roundIndex += 1
        next.phase = 'round'
        next.rounds[next.roundIndex].startedAt = now
        next.rounds[next.roundIndex].deadline = now + room.config.roundDurationMs
        next.deadline = next.rounds[next.roundIndex].deadline
      } else {
        next.phase = 'finished'
        next.deadline = null
        next.result = finishResult(next, now)
        result = {
          roomCode: next.code, matchId: next.matchId!, result: next.result,
          participantHashes: Object.fromEntries(Object.values(next.players).map((member) => [member.id, member.tokenHash])),
          expiresAt: now + next.config.resultLifetimeMs,
        }
      }
      next.revision += 1
      if (!await this.store.commit({ now: this.now(), room: next, expectedRevision: room.revision, ...(result ? { result } : {}) })) continue
      await this.broadcast(next)
      await this.schedule(next)
      this.options.onEvent?.(next.phase === 'finished' ? 'MatchFinalized' : 'RoundAdvanced', { roomCode: next.code, revision: next.revision })
      return currentTimer(next)
    }
    throw new GameError('BUSY', 'Round transition is busy. Retry with the same timer.')
  }

  async ensureProgress(roomCode: string): Promise<TimerToken | null> {
    const room = await this.store.getRoom(roomCode)
    if (!room || room.expiresAt <= this.now()) return null
    const timer = currentTimer(room)
    if (!timer) return null
    if (timer.deadline <= this.now()) return this.advance(timer)
    await this.schedule(room)
    return timer
  }

  private async history(connectionId: string, command: Extract<ClientCommand, { type: 'history' }>): Promise<void> {
    const stored = await this.store.getResult(command.roomCode)
    if (stored && stored.expiresAt > this.now()) {
      const hash = stored.participantHashes[command.playerId]
      if (!hash || !tokenMatches(command.reconnectToken, hash)) throw new GameError('INVALID_CREDENTIAL', 'Only match participants can review these results.')
      await this.deliver(connectionId, { type: 'history', requestId: command.requestId, results: [stored.result] })
      return
    }
    const room = this.requireLive(await this.store.getRoom(command.roomCode))
    const player = room.players[command.playerId]
    if (!player || !tokenMatches(command.reconnectToken, player.tokenHash)) throw new GameError('INVALID_CREDENTIAL', 'Only match participants can review these results.')
    await this.deliver(connectionId, { type: 'history', requestId: command.requestId, results: [] })
  }

  private async schedule(room: Room): Promise<void> {
    const timer = currentTimer(room)
    if (!timer || !this.options.schedule) return
    try { await this.options.schedule(timer) } catch {
      // The state is already committed. Production stream outbox retries scheduler failures.
      this.options.onEvent?.('ScheduleFailed', { roomCode: room.code })
    }
  }

  private async broadcast(room: Room, exceptConnection?: string): Promise<void> {
    await Promise.all(Object.values(room.players).filter((player) => !player.left && player.connectionId && player.connectionId !== exceptConnection)
      .map((player) => this.deliver(player.connectionId!, { type: 'snapshot', snapshot: snapshotFor(room, player.id, this.now()) })))
  }

  private async deliver(connectionId: string, event: ServerEvent): Promise<void> {
    try { await this.options.send(connectionId, event) } catch (error) {
      this.options.onEvent?.('BroadcastFailed', { connectionId })
      if (typeof error === 'object' && error !== null && 'name' in error && error.name === 'GoneException') {
        await this.disconnect(connectionId).catch(() => {})
      }
    }
  }
}
