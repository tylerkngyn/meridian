import type { TimerToken } from '../shared.ts'
import { metric, service } from './runtime.ts'

export interface TimerInput {
  roomCode: string
  matchId: string
  timer?: TimerToken
}

export type TimerOutput = TimerInput & ({ done: true } | { done: false; timer: TimerToken; waitUntil: string })

/** Step Functions Wait only has second precision, so round UP to avoid an early busy loop. */
export function timerOutput(input: TimerInput, timer: TimerToken | null): TimerOutput {
  if (!timer || timer.matchId !== input.matchId) return { roomCode: input.roomCode, matchId: input.matchId, done: true }
  return {
    roomCode: input.roomCode, matchId: input.matchId, done: false, timer,
    waitUntil: new Date(Math.ceil(timer.deadline / 1000) * 1000).toISOString(),
  }
}

export async function handler(input: TimerInput): Promise<TimerOutput> {
  const game = service()
  const room = await game.store.getRoom(input.roomCode)
  // An old execution cannot advance a replacement match, even if its room code was reused.
  if (!room || room.matchId !== input.matchId) return timerOutput(input, null)
  const timer = input.timer ? await game.advance(input.timer) : await game.ensureProgress(input.roomCode)
  metric('TimerInvoked', { roomCode: input.roomCode })
  return timerOutput(input, timer)
}
