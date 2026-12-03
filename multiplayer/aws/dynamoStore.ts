import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { DeleteCommand, DynamoDBDocumentClient, GetCommand, TransactWriteCommand, type TransactWriteCommandInput } from '@aws-sdk/lib-dynamodb'
import type { Room, StoredResult } from '../domain.ts'
import type { ConnectionBinding, RequestReceipt, RoomCommit, RoomStore } from '../service.ts'

interface RecordEnvelope<T> {
  pk: string
  sk: string
  entity: string
  data: T
  ttl: number
}

const stateKey = (pk: string) => ({ pk, sk: 'STATE' })
const envelope = <T extends { expiresAt: number }>(pk: string, sk: string, entity: string, data: T): RecordEnvelope<T> => ({
  pk, sk, entity, data, ttl: Math.ceil(data.expiresAt / 1000),
})

export function documentClient(endpoint = process.env.DYNAMODB_ENDPOINT): DynamoDBDocumentClient {
  return DynamoDBDocumentClient.from(new DynamoDBClient({
    ...(endpoint ? { endpoint, region: 'us-east-1', credentials: { accessKeyId: 'local', secretAccessKey: 'local' } } : {}),
  }), { marshallOptions: { removeUndefinedValues: true } })
}

/** All authoritative mutations use one transaction: room CAS + immutable side records. */
export class DynamoRoomStore implements RoomStore {
  readonly client: DynamoDBDocumentClient
  readonly tableName: string
  private readonly now: () => number

  constructor(client: DynamoDBDocumentClient, tableName: string, now: () => number = Date.now) {
    this.client = client
    this.tableName = tableName
    this.now = now
  }

  private async get<T>(pk: string): Promise<T | null> {
    const response = await this.client.send(new GetCommand({ TableName: this.tableName, Key: stateKey(pk), ConsistentRead: true }))
    return (response.Item as RecordEnvelope<T> | undefined)?.data ?? null
  }

  getRoom(code: string): Promise<Room | null> { return this.get(`ROOM#${code}`) }
  getConnection(connectionId: string): Promise<ConnectionBinding | null> { return this.get(`CONNECTION#${connectionId}`) }
  getResult(code: string): Promise<StoredResult | null> { return this.get(`RESULT#${code}`) }

  getReceipt(key: string): Promise<RequestReceipt | null> {
    // TTL deletion is asynchronous. The service classifies expired receipts explicitly.
    return this.get(`REQUEST#${key}`)
  }

  async deleteConnection(connectionId: string): Promise<void> {
    await this.client.send(new DeleteCommand({ TableName: this.tableName, Key: stateKey(`CONNECTION#${connectionId}`) }))
  }

  async commit(change: RoomCommit): Promise<boolean> {
    const { room } = change
    const actions: NonNullable<TransactWriteCommandInput['TransactItems']> = [{
      Put: {
        TableName: this.tableName,
        Item: envelope(`ROOM#${room.code}`, 'STATE', 'room', room),
        ConditionExpression: change.expectedRevision === null ? 'attribute_not_exists(pk)' : '#data.#revision = :revision',
        ...(change.expectedRevision === null ? {} : {
          ExpressionAttributeNames: { '#data': 'data', '#revision': 'revision' },
          ExpressionAttributeValues: { ':revision': change.expectedRevision },
        }),
      },
    }]
    if (change.connection) {
      const connection = change.connection
      actions.push({ Put: {
        TableName: this.tableName,
        Item: envelope(`CONNECTION#${connection.connectionId}`, 'STATE', 'connection', connection),
        ConditionExpression: 'attribute_not_exists(pk) OR (#data.roomCode = :room AND #data.playerId = :player) OR #data.expiresAt <= :now',
        ExpressionAttributeNames: { '#data': 'data' },
        ExpressionAttributeValues: { ':room': connection.roomCode, ':player': connection.playerId, ':now': change.now ?? this.now() },
      } })
    }
    if (change.removeConnection) {
      const connection = change.removeConnection
      actions.push({ Delete: {
        TableName: this.tableName,
        Key: stateKey(`CONNECTION#${connection.connectionId}`),
        ConditionExpression: '#data.roomCode = :room AND #data.playerId = :player',
        ExpressionAttributeNames: { '#data': 'data' },
        ExpressionAttributeValues: { ':room': connection.roomCode, ':player': connection.playerId },
      } })
    }
    if (change.receipt) actions.push({ Put: {
      TableName: this.tableName,
      Item: envelope(`REQUEST#${change.receipt.key}`, 'STATE', 'request', change.receipt),
      ConditionExpression: 'attribute_not_exists(pk)',
    } })
    if (change.submission) {
      const submission = change.submission
      actions.push({ Put: {
        TableName: this.tableName,
        Item: envelope(`ROOM#${room.code}`, `SUBMISSION#${submission.matchId}#${submission.roundId}#${submission.playerId}`, 'submission', submission),
        ConditionExpression: 'attribute_not_exists(pk)',
      } })
    }
    if (change.result) actions.push({ Put: {
      TableName: this.tableName,
      Item: envelope(`RESULT#${room.code}`, 'STATE', 'result', change.result),
      ConditionExpression: 'attribute_not_exists(pk)',
    } })

    try {
      await this.client.send(new TransactWriteCommand({ TransactItems: actions }))
      return true
    } catch (error) {
      if (error instanceof Error && error.name === 'TransactionCanceledException') {
        const reasons = (error as Error & { CancellationReasons?: Array<{ Code?: string }> }).CancellationReasons
        if (reasons?.some((reason) => reason.Code === 'ConditionalCheckFailed' || reason.Code === 'TransactionConflict')) return false
      }
      if (error instanceof Error && error.name === 'TransactionConflictException') return false
      throw error
    }
  }
}
