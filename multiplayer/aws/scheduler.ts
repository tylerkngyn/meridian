import { DescribeExecutionCommand, RedriveExecutionCommand, SFNClient, StartExecutionCommand } from '@aws-sdk/client-sfn'
import type { DynamoDBBatchResponse, DynamoDBStreamEvent } from 'aws-lambda'
import { metric, service } from './runtime.ts'

const client = new SFNClient({})

export function executionName(roomCode: string, matchId: string): string {
  return `match-${roomCode}-${matchId.replace(/-/g, '')}`
}

/** Constant input and execution names make repeated stream delivery harmless. */
export async function startMatchExecution(roomCode: string, matchId: string): Promise<void> {
  const stateMachineArn = process.env.STATE_MACHINE_ARN
  if (!stateMachineArn) throw new Error('Missing state machine ARN.')
  const name = executionName(roomCode, matchId)
  try {
    await client.send(new StartExecutionCommand({ stateMachineArn, name, input: JSON.stringify({ roomCode, matchId }) }))
  } catch (error) {
    if (!(error instanceof Error) || error.name !== 'ExecutionAlreadyExists') throw error
    const executionArn = `${stateMachineArn.replace(':stateMachine:', ':execution:')}:${name}`
    const existing = await client.send(new DescribeExecutionCommand({ executionArn }))
    if (existing.status === 'FAILED' || existing.status === 'TIMED_OUT' || existing.status === 'ABORTED') {
      if (existing.redriveStatus === 'REDRIVABLE') {
        try {
          await client.send(new RedriveExecutionCommand({ executionArn }))
          metric('TimerExecutionRedriven', { roomCode })
        } catch (redriveError) {
          // Another stream delivery may already have redriven this same execution.
          if (!(redriveError instanceof Error) || redriveError.name !== 'ExecutionNotRedrivable') throw redriveError
        }
      } else metric('TimerRecoveryRequired', { roomCode })
    }
  }
}

export async function handler(event: DynamoDBStreamEvent | { roomCode: string }): Promise<DynamoDBBatchResponse> {
  if ('roomCode' in event) {
    // An operator can replay the durable outbox after correcting a deployment/configuration issue.
    const room = await service().store.getRoom(event.roomCode)
    if (room?.matchId && (room.phase === 'round' || room.phase === 'round-result') && room.expiresAt > Date.now()) {
      await startMatchExecution(room.code, room.matchId)
    }
    return { batchItemFailures: [] }
  }
  const failures: Array<{ itemIdentifier: string }> = []
  for (const record of event.Records) {
    if (record.eventName !== 'INSERT' && record.eventName !== 'MODIFY') continue
    const image = record.dynamodb?.NewImage
    const data = image?.data?.M
    if (image?.entity?.S !== 'room' || !data?.code?.S || !data.matchId?.S ||
      (data.phase?.S !== 'round' && data.phase?.S !== 'round-result')) continue
    try {
      await startMatchExecution(data.code.S, data.matchId.S)
    } catch (error) {
      metric('ScheduleFailed', { roomCode: data.code.S, errorType: error instanceof Error ? error.name : 'UnknownError' })
      if (!record.dynamodb?.SequenceNumber) throw error
      failures.push({ itemIdentifier: record.dynamodb.SequenceNumber })
    }
  }
  return { batchItemFailures: failures }
}
