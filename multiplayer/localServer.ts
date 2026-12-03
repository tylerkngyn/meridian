import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { WebSocket, WebSocketServer } from 'ws'
import { MemoryRoomStore } from './memoryStore.ts'
import { MultiplayerService, type RoomStore } from './service.ts'
import { DEFAULT_CONFIG, type GameConfig } from './domain.ts'
import type { ServerEvent, TimerToken } from './shared.ts'

interface LocalServerOptions {
  port?: number
  host?: string
  config?: Partial<GameConfig>
  store?: RoomStore
}

function configuredNumber(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name]
  if (!raw) return fallback
  const value = Number(raw)
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${name} must be an integer between ${min} and ${max}.`)
  return value
}

/** Loopback development transport. Production uses the same service with DynamoDB and Lambda. */
export async function createLocalServer(options: LocalServerOptions = {}) {
  const host = options.host ?? '127.0.0.1'
  const port = options.port ?? configuredNumber('MULTIPLAYER_PORT', 8787, 0, 65535)
  const config: Partial<GameConfig> = {
    roundCount: configuredNumber('MULTIPLAYER_ROUND_COUNT', DEFAULT_CONFIG.roundCount, 1, 20),
    roundDurationMs: configuredNumber('MULTIPLAYER_ROUND_MS', DEFAULT_CONFIG.roundDurationMs, 1000, 120_000),
    resultDurationMs: configuredNumber('MULTIPLAYER_RESULT_MS', DEFAULT_CONFIG.resultDurationMs, 100, 30_000),
    ...options.config,
  }
  const sockets = new Map<string, WebSocket>()
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  let stopping = false
  const http = createServer((request, response) => {
    response.setHeader('Content-Type', 'application/json')
    if (request.url === '/health') response.end(JSON.stringify({ ok: true, transport: 'local', storage: options.store ? 'custom' : 'memory' }))
    else { response.statusCode = 404; response.end(JSON.stringify({ error: 'Not found' })) }
  })
  const wss = new WebSocketServer({
    server: http,
    maxPayload: 4096,
    verifyClient: ({ origin }: { origin: string }) => {
      if (!origin) return true // Command-line clients in local development.
      try { return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname) }
      catch { return false }
    },
  })

  const schedule = async (timer: TimerToken) => {
    if (stopping) return
    const key = JSON.stringify(timer)
    if (timers.has(key)) return
    const run = async () => {
      timers.delete(key)
      if (stopping) return
      try {
        const next = await service.advance(timer)
        if (next) await schedule(next)
      } catch {
        // A transient local store failure cannot silently stop the round clock.
        console.error(JSON.stringify({ event: 'local_timer_retry', roomCode: timer.roomCode }))
        timers.set(key, setTimeout(() => { void run() }, 1000))
      }
    }
    timers.set(key, setTimeout(() => { void run() }, Math.max(0, timer.deadline - Date.now())))
  }
  const send = async (connectionId: string, event: ServerEvent) => {
    const socket = sockets.get(connectionId)
    if (!socket || socket.readyState !== WebSocket.OPEN) throw new Error('Connection unavailable')
    await new Promise<void>((resolve, reject) => socket.send(JSON.stringify(event), (error) => error ? reject(error) : resolve()))
  }
  const service = new MultiplayerService({ store: options.store ?? new MemoryRoomStore(), send, schedule, config })

  wss.on('connection', (socket) => {
    const connectionId = randomUUID()
    sockets.set(connectionId, socket)
    let work = Promise.resolve()
    let windowStart = Date.now()
    let commandCount = 0
    let alive = true
    socket.on('pong', () => { alive = true })
    const heartbeat = setInterval(() => {
      if (!alive) socket.terminate()
      else { alive = false; socket.ping() }
    }, 30_000)
    socket.on('message', (data, binary) => {
      if (Date.now() - windowStart >= 10_000) { windowStart = Date.now(); commandCount = 0 }
      if (++commandCount > 100) {
        socket.close(1008, 'Too many commands. Reconnect and try again.')
        return
      }
      work = work.then(async () => {
        let command: unknown
        try {
          if (binary) throw new Error('Binary commands are unsupported')
          command = JSON.parse(data.toString())
        } catch {
          await send(connectionId, { type: 'error', code: 'INVALID_COMMAND', message: 'Send a JSON command.' })
          return
        }
        await service.handle(connectionId, command)
      }).catch(() => {
        // No command body or reconnect credential is ever logged.
        console.error(JSON.stringify({ event: 'local_command_failure' }))
      })
    })
    socket.on('error', () => { /* The close event performs authoritative disconnect cleanup. */ })
    socket.on('close', () => {
      clearInterval(heartbeat)
      sockets.delete(connectionId)
      void work.finally(() => service.disconnect(connectionId)).catch(() => {
        console.error(JSON.stringify({ event: 'local_disconnect_failure' }))
      })
    })
  })
  await new Promise<void>((resolve, reject) => {
    http.once('error', reject)
    http.listen(port, host, resolve)
  })
  const address = http.address()
  const actualPort = typeof address === 'object' && address ? address.port : port
  console.log(JSON.stringify({ event: 'multiplayer_listening', url: `ws://${host}:${actualPort}`, storage: options.store ? 'custom' : 'memory' }))
  return {
    service,
    port: actualPort,
    async close() {
      if (stopping) return
      stopping = true
      for (const timer of timers.values()) clearTimeout(timer)
      for (const socket of sockets.values()) socket.terminate()
      await new Promise<void>((resolve) => wss.close(() => http.close(() => resolve())))
    },
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = await createLocalServer()
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => { void server.close().then(() => process.exit(0)) })
  }
}
