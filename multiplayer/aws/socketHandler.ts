import type { APIGatewayProxyWebsocketEventV2, APIGatewayProxyResultV2 } from 'aws-lambda'
import { metric, service } from './runtime.ts'

type SocketEvent = APIGatewayProxyWebsocketEventV2 & { headers?: Record<string, string | undefined> }

const MAX_COMMAND_BYTES = 4096

export async function handler(event: SocketEvent): Promise<APIGatewayProxyResultV2> {
  const connectionId = event.requestContext.connectionId
  const route = event.requestContext.routeKey
  if (route === '$connect') {
    const origins: string[] = JSON.parse(process.env.ALLOWED_ORIGINS ?? '[]')
    const origin = event.headers?.origin ?? event.headers?.Origin
    if (origins.length && (!origin || !origins.includes(origin))) {
      metric('ConnectionRejected')
      return { statusCode: 403, body: 'Origin is not allowed.' }
    }
    metric('ConnectionOpened')
    return { statusCode: 200, body: 'Connected' }
  }
  try {
    if (route === '$disconnect') {
      await service().disconnect(connectionId)
      metric('ConnectionClosed')
      return { statusCode: 200, body: 'Disconnected' }
    }
    if (event.isBase64Encoded || !event.body || Buffer.byteLength(event.body) > MAX_COMMAND_BYTES) {
      // Routing through validation gives the caller an actionable WebSocket error event.
      await service().handle(connectionId, null)
      return { statusCode: 200, body: 'Rejected' }
    }
    let command: unknown
    try { command = JSON.parse(event.body) } catch { command = null }
    await service().handle(connectionId, command)
    return { statusCode: 200, body: 'Accepted' }
  } catch (error) {
    metric('HandlerFailed', { route, errorType: error instanceof Error ? error.name : 'UnknownError' })
    throw error
  }
}
