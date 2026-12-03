import { ApiGatewayManagementApiClient, PostToConnectionCommand } from '@aws-sdk/client-apigatewaymanagementapi'
import { MultiplayerService } from '../service.ts'
import type { ServerEvent } from '../shared.ts'
import { documentClient, DynamoRoomStore } from './dynamoStore.ts'

export const MAX_EVENT_BYTES = 32 * 1024

/** EMF counters deliberately exclude command bodies, tokens and private receipt content. */
export function metric(name: string, details: Record<string, string | number> = {}) {
  process.stdout.write(JSON.stringify({
    _aws: { Timestamp: Date.now(), CloudWatchMetrics: [{ Namespace: 'Meridian/Multiplayer', Dimensions: [['Service']], Metrics: [{ Name: name, Unit: 'Count' }] }] },
    Service: 'Multiplayer', [name]: 1, ...details,
  }) + '\n')
}

export function encodeEvent(event: ServerEvent): Buffer {
  const bytes = Buffer.from(JSON.stringify(event))
  if (bytes.byteLength > MAX_EVENT_BYTES) throw new Error('OutboundEventTooLarge')
  return bytes
}

let cached: MultiplayerService | undefined
export function service(): MultiplayerService {
  if (cached) return cached
  const table = process.env.TABLE_NAME
  const endpoint = process.env.WEBSOCKET_MANAGEMENT_ENDPOINT
  if (!table || !endpoint) throw new Error('Missing multiplayer deployment configuration.')
  const management = new ApiGatewayManagementApiClient({ endpoint })
  cached = new MultiplayerService({
    store: new DynamoRoomStore(documentClient(), table),
    send: async (connectionId, event) => {
      await management.send(new PostToConnectionCommand({ ConnectionId: connectionId, Data: encodeEvent(event) }))
    },
    onEvent: metric,
  })
  return cached
}
