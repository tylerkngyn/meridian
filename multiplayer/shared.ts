/** Browser-safe multiplayer wire protocol. Never add private room credentials here. */
export type MatchPhase = 'lobby' | 'round' | 'round-result' | 'finished'

export interface PlayerCredential {
  roomCode: string
  playerId: string
  reconnectToken: string
}

export interface PlayerView {
  id: string
  name: string
  connected: boolean
  ready: boolean
  score: number
  left: boolean
}

export interface SubmissionView {
  countryCode: string
  acceptedAt: number
  points: number
  correct: boolean
}

export interface RoundResult {
  playerId: string
  name: string
  countryCode: string | null
  correct: boolean
  points: number
}

export interface MatchResult {
  roomCode: string
  matchId: string
  finishedAt: number
  roundCount: number
  standings: Array<{ playerId: string; name: string; score: number; rank: number; left: boolean }>
  rounds: Array<{ roundId: string; number: number; countryCode: string; countryName: string; results: RoundResult[] }>
}

export interface RoomSnapshot {
  roomCode: string
  revision: number
  serverTime: number
  expiresAt: number
  phase: MatchPhase
  hostId: string
  players: PlayerView[]
  matchId: string | null
  roundCount: number
  round: {
    id: string
    number: number
    prompt: { name: string }
    /** Answer cutoff during a round; next-round transition cutoff during results. */
    deadline: number
    answerCode?: string
    results?: RoundResult[]
  } | null
  submission?: SubmissionView
  result?: MatchResult
}

export type ClientCommand =
  | { type: 'create'; requestId: string; name: string }
  | { type: 'join'; requestId: string; roomCode: string; name: string }
  | { type: 'resume'; requestId: string; roomCode: string; playerId: string; reconnectToken: string }
  | { type: 'ready'; requestId: string; roomCode: string; ready: boolean }
  | { type: 'start'; requestId: string; roomCode: string }
  | { type: 'answer'; requestId: string; roomCode: string; matchId: string; roundId: string; countryCode: string }
  | { type: 'sync'; requestId: string; roomCode: string }
  | { type: 'leave'; requestId: string; roomCode: string }
  | { type: 'history'; requestId: string; roomCode: string; playerId: string; reconnectToken: string }

export type ServerEvent =
  | { type: 'welcome'; requestId: string; credential: PlayerCredential; snapshot: RoomSnapshot }
  | { type: 'snapshot'; snapshot: RoomSnapshot }
  | { type: 'ack'; requestId: string; snapshot: RoomSnapshot; submission?: SubmissionView }
  | { type: 'error'; requestId?: string; code: string; message: string }
  | { type: 'history'; requestId: string; results: MatchResult[] }

export interface TimerToken {
  roomCode: string
  matchId: string
  roundId: string
  phase: 'round' | 'round-result'
  deadline: number
}
