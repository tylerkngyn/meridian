import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto'
import { LOCATE_METADATA } from '../src/data/countryMetadata.ts'
import extraCapitals from '../src/data/mapExtraCapitals.json' with { type: 'json' }
import type { ClientCommand, MatchPhase, MatchResult, PlayerCredential, RoomSnapshot, RoundResult, SubmissionView, TimerToken } from './shared.ts'

export interface GameConfig {
  roundCount: number
  roundDurationMs: number
  resultDurationMs: number
  maxPlayers: number
  roomLifetimeMs: number
  resultLifetimeMs: number
  receiptLifetimeMs: number
}

export const DEFAULT_CONFIG: GameConfig = {
  roundCount: 10,
  roundDurationMs: 20_000,
  resultDurationMs: 3_000,
  maxPlayers: 8,
  roomLifetimeMs: 2 * 60 * 60_000,
  resultLifetimeMs: 30 * 24 * 60 * 60_000,
  receiptLifetimeMs: 5 * 60_000,
}

export interface Question { code: string; name: string }
export const QUESTION_BANK: Question[] = LOCATE_METADATA.map(({ code, name }) => ({ code, name }))
const ANSWER_CODES = new Set([...QUESTION_BANK.map(({ code }) => code), ...Object.keys(extraCapitals), 'AQ'])

export interface Player {
  id: string
  name: string
  tokenHash: string
  connectionId: string | null
  ready: boolean
  score: number
  left: boolean
  joinedAt: number
}

export interface AcceptedSubmission extends SubmissionView {
  roomCode: string
  matchId: string
  roundId: string
  playerId: string
  requestId: string
  expiresAt: number
}

export interface Round {
  id: string
  question: Question
  startedAt: number
  deadline: number
  submissions: Record<string, AcceptedSubmission>
}

export interface Room {
  code: string
  revision: number
  createdAt: number
  expiresAt: number
  hostId: string
  phase: MatchPhase
  players: Record<string, Player>
  matchId: string | null
  rounds: Round[]
  roundIndex: number
  /** Current phase's absolute transition deadline. */
  deadline: number | null
  config: GameConfig
  result?: MatchResult
}

export interface StoredResult {
  roomCode: string
  matchId: string
  result: MatchResult
  participantHashes: Record<string, string>
  expiresAt: number
}

export class GameError extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export function tokenMatches(token: string, hash: string): boolean {
  const actual = Buffer.from(hashToken(token), 'hex')
  const expected = Buffer.from(hash, 'hex')
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

export function issueCredential(roomCode: string): PlayerCredential {
  return { roomCode, playerId: randomUUID(), reconnectToken: randomBytes(32).toString('base64url') }
}

export function makeRoomCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  return Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join('')
}

export function chooseQuestions(count: number, bank: readonly Question[] = QUESTION_BANK): Question[] {
  const shuffled = [...bank]
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1)
    ;[shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
  }
  if (count > shuffled.length) throw new Error('Question bank is smaller than the match.')
  return shuffled.slice(0, count)
}

/** Correct answers earn 1,000 + up to 500 timing points. The server owns all times. */
export function scoreAnswer(correct: boolean, acceptedAt: number, startedAt: number, deadline: number): number {
  if (!correct || acceptedAt < startedAt || acceptedAt >= deadline) return 0
  const remaining = Math.max(0, Math.min(1, (deadline - acceptedAt) / (deadline - startedAt)))
  return 1000 + Math.floor(500 * remaining)
}

export function currentTimer(room: Room): TimerToken | null {
  const round = room.rounds[room.roundIndex]
  if ((room.phase !== 'round' && room.phase !== 'round-result') || !room.matchId || !round || room.deadline === null) return null
  return { roomCode: room.code, matchId: room.matchId, roundId: round.id, phase: room.phase, deadline: room.deadline }
}

export function roundResults(room: Room, round: Round): RoundResult[] {
  return Object.values(room.players).map((player) => {
    const submission = round.submissions[player.id]
    return {
      playerId: player.id, name: player.name, countryCode: submission?.countryCode ?? null,
      correct: submission?.correct ?? false, points: submission?.points ?? 0,
    }
  })
}

export function finishResult(room: Room, now: number): MatchResult {
  if (!room.matchId) throw new Error('Cannot finalize a lobby.')
  const players = Object.values(room.players).sort((a, b) => b.score - a.score || a.joinedAt - b.joinedAt || a.id.localeCompare(b.id))
  let rank = 0
  return {
    roomCode: room.code,
    matchId: room.matchId,
    finishedAt: now,
    roundCount: room.rounds.length,
    standings: players.map((player, index) => {
      if (index === 0 || player.score !== players[index - 1].score) rank = index + 1
      return { playerId: player.id, name: player.name, score: player.score, rank, left: player.left }
    }),
    rounds: room.rounds.map((round, index) => ({
      roundId: round.id, number: index + 1, countryCode: round.question.code, countryName: round.question.name,
      results: roundResults(room, round),
    })),
  }
}

export function snapshotFor(room: Room, playerId: string, now: number): RoomSnapshot {
  const round = room.rounds[room.roundIndex]
  const reveal = room.phase === 'round-result' || room.phase === 'finished'
  const submission = round?.submissions[playerId]
  return {
    roomCode: room.code, revision: room.revision, serverTime: now, expiresAt: room.expiresAt,
    phase: room.phase, hostId: room.hostId, matchId: room.matchId, roundCount: room.config.roundCount,
    players: Object.values(room.players).map(({ id, name, connectionId, ready, score, left }) => ({ id, name, connected: connectionId !== null, ready, score, left })),
    round: round ? {
      id: round.id, number: room.roundIndex + 1, prompt: { name: round.question.name },
      deadline: room.deadline ?? round.deadline,
      ...(reveal ? { answerCode: round.question.code, results: roundResults(room, round) } : {}),
    } : null,
    ...(submission ? { submission: { countryCode: submission.countryCode, acceptedAt: submission.acceptedAt, points: submission.points, correct: submission.correct } } : {}),
    ...(room.result ? { result: room.result } : {}),
  }
}

function text(value: unknown, field: string, max: number, pattern?: RegExp): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || (pattern && !pattern.test(value))) {
    throw new GameError('INVALID_COMMAND', `Invalid ${field}.`)
  }
  return value.trim()
}

/** Strict command schemas reject client scores, times and unsupported properties. */
export function parseCommand(input: unknown): ClientCommand {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) throw new GameError('INVALID_COMMAND', 'Send a JSON command object.')
  const value = input as Record<string, unknown>
  const type = text(value.type, 'command type', 12)
  const requestId = text(value.requestId, 'request ID', 80, /^[A-Za-z0-9_-]+$/)
  const allowed: Record<string, string[]> = {
    create: ['name'], join: ['roomCode', 'name'], resume: ['roomCode', 'playerId', 'reconnectToken'],
    ready: ['roomCode', 'ready'], start: ['roomCode'], answer: ['roomCode', 'matchId', 'roundId', 'countryCode'],
    sync: ['roomCode'], leave: ['roomCode'], history: ['roomCode', 'playerId', 'reconnectToken'],
  }
  if (!allowed[type] || Object.keys(value).some((key) => !['type', 'requestId', ...allowed[type]].includes(key))) {
    throw new GameError('INVALID_COMMAND', 'Unknown command or unsupported command properties.')
  }
  if (type === 'create') return { type, requestId, name: text(value.name, 'display name', 24, /^[\p{L}\p{N} ._'’-]+$/u) }
  const roomCode = text(value.roomCode, 'room code', 6, /^[A-Za-z2-9]{6}$/).toUpperCase()
  if (type === 'join') return { type, requestId, roomCode, name: text(value.name, 'display name', 24, /^[\p{L}\p{N} ._'’-]+$/u) }
  if (type === 'resume' || type === 'history') return {
    type, requestId, roomCode, playerId: text(value.playerId, 'player ID', 80, /^[A-Za-z0-9_-]+$/),
    reconnectToken: text(value.reconnectToken, 'reconnect credential', 128, /^[A-Za-z0-9_-]{32,128}$/),
  }
  if (type === 'ready') {
    if (typeof value.ready !== 'boolean') throw new GameError('INVALID_COMMAND', 'Ready must be true or false.')
    return { type, requestId, roomCode, ready: value.ready }
  }
  if (type === 'answer') {
    const countryCode = text(value.countryCode, 'country code', 2, /^[A-Z]{2}$/)
    if (!ANSWER_CODES.has(countryCode)) throw new GameError('INVALID_COUNTRY', 'Choose a country on the map.')
    return { type, requestId, roomCode, countryCode, matchId: text(value.matchId, 'match ID', 80, /^[A-Za-z0-9_-]+$/), roundId: text(value.roundId, 'round ID', 80, /^[A-Za-z0-9_-]+$/) }
  }
  if (type === 'start' || type === 'sync' || type === 'leave') return { type, requestId, roomCode }
  throw new GameError('INVALID_COMMAND', 'Unknown command.')
}
