import { useCallback, useEffect, useRef, useState } from 'react'
import type { ClientCommand, MatchResult, PlayerCredential, RoomSnapshot, ServerEvent } from '../../multiplayer/shared'
import { archiveMatch, canApplySnapshot, multiplayerEndpoint, readSavedMatches, readSavedSession, removeSavedSession, saveSession } from './client'

export type ConnectionStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'offline' | 'unconfigured'

interface PendingRequest {
  command: ClientCommand
  attempts: number
  sentAt: number
  resolve: (accepted: boolean) => void
}

const RETRY_MS = 2500
const MAX_ATTEMPTS = 4
const MAX_RECONNECTS = 10
const TERMINAL_ERRORS = new Set(['ROOM_EXPIRED', 'ROOM_NOT_FOUND', 'INVALID_CREDENTIAL', 'SESSION_REPLACED'])

export function useMultiplayer(enabled: boolean) {
  const [credential, setCredential] = useState<PlayerCredential | null>(readSavedSession)
  const credentialRef = useRef(credential)
  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(null)
  const snapshotRef = useRef<RoomSnapshot | null>(null)
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('idle')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [history, setHistory] = useState<MatchResult[]>([])
  const [historyNotice, setHistoryNotice] = useState<string | null>(null)
  const [savedMatches, setSavedMatches] = useState(readSavedMatches)
  const [pendingTypes, setPendingTypes] = useState<ClientCommand['type'][]>([])
  const [pendingAnswer, setPendingAnswer] = useState<{ roundId: string; countryCode: string } | null>(null)
  const [now, setNow] = useState(Date.now)
  const [retry, setRetry] = useState(0)
  const offsetRef = useRef(0)
  const socketRef = useRef<WebSocket | null>(null)
  const authenticatedRef = useRef(false)
  const requestsRef = useRef(new Map<string, PendingRequest>())
  const resumeRequestRef = useRef<string | null>(null)
  const entryRequestRef = useRef<string | null>(null)
  const reconnectRef = useRef<(() => void) | null>(null)
  const endpoint = multiplayerEndpoint()

  const updatePending = useCallback(() => {
    setPendingTypes([...requestsRef.current.values()].map((request) => request.command.type))
  }, [])

  const complete = useCallback((requestId: string, accepted: boolean) => {
    const pending = requestsRef.current.get(requestId)
    if (!pending) return
    requestsRef.current.delete(requestId)
    if (pending.command.type === 'answer') setPendingAnswer(null)
    pending.resolve(accepted)
    updatePending()
  }, [updatePending])

  const applySnapshot = useCallback((next: RoomSnapshot) => {
    const currentCredential = credentialRef.current
    if (!currentCredential || !canApplySnapshot(snapshotRef.current, next, currentCredential.roomCode)) return
    snapshotRef.current = next
    offsetRef.current = next.serverTime - Date.now()
    setSnapshot(next)
    if (next.result) setSavedMatches(archiveMatch(currentCredential, next.result.finishedAt))
    setNow(Date.now())
  }, [])

  const flush = useCallback(() => {
    const socket = socketRef.current
    if (!socket || socket.readyState !== WebSocket.OPEN) return
    for (const request of requestsRef.current.values()) {
      const standalone = request.command.type === 'create' || request.command.type === 'join' || request.command.type === 'history'
      if (!authenticatedRef.current && !standalone) continue
      if (request.sentAt && Date.now() - request.sentAt < RETRY_MS) continue
      if (request.attempts >= MAX_ATTEMPTS) continue
      socket.send(JSON.stringify(request.command))
      request.sentAt = Date.now()
      request.attempts += 1
    }
  }, [])

  const enqueue = useCallback((command: ClientCommand): Promise<boolean> => {
    setError(null)
    if (command.type === 'create' || command.type === 'join') entryRequestRef.current = command.requestId
    return new Promise((resolve) => {
      requestsRef.current.set(command.requestId, { command, attempts: 0, sentAt: 0, resolve })
      updatePending()
      flush()
    })
  }, [flush, updatePending])

  useEffect(() => {
    if (!enabled) {
      setConnectionStatus('idle')
      return
    }
    if (!endpoint) {
      setConnectionStatus('unconfigured')
      return
    }
    let disposed = false
    let reconnectAttempts = 0
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined
    let lastSync = 0
    let resumeSentAt = 0
    let resumeAttempts = 0

    const connect = () => {
      if (disposed) return
      setConnectionStatus(reconnectAttempts ? 'reconnecting' : 'connecting')
      authenticatedRef.current = false
      let socket: WebSocket
      try {
        socket = new WebSocket(endpoint)
      } catch {
        setConnectionStatus('offline')
        setError('Could not open multiplayer. Check the connection address and retry.')
        return
      }
      socketRef.current = socket
      const requestResume = () => {
        const session = credentialRef.current
        if (!session || socket.readyState !== WebSocket.OPEN) return
        const requestId = resumeRequestRef.current ?? crypto.randomUUID()
        resumeRequestRef.current = requestId
        socket.send(JSON.stringify({ type: 'resume', requestId, ...session } satisfies ClientCommand))
        resumeSentAt = Date.now()
        resumeAttempts += 1
      }
      socket.onopen = () => {
        if (disposed || socketRef.current !== socket) return
        if (credentialRef.current) {
          setConnectionStatus('reconnecting')
          resumeAttempts = 0
          requestResume()
        } else {
          setConnectionStatus('connected')
          reconnectAttempts = 0
          flush()
        }
      }
      socket.onmessage = (message) => {
        if (disposed || socketRef.current !== socket) return
        let event: ServerEvent
        try { event = JSON.parse(String(message.data)) as ServerEvent } catch { return }
        if (!event || typeof event !== 'object' || typeof event.type !== 'string') return
        if (event.type === 'welcome') {
          const pending = requestsRef.current.get(event.requestId)
          const resuming = event.requestId === resumeRequestRef.current
          if (!resuming && !pending && event.requestId !== entryRequestRef.current) return
          if (resuming && credentialRef.current?.playerId !== event.credential.playerId) return
          credentialRef.current = event.credential
          setCredential(event.credential)
          const stored = saveSession(event.credential)
          setNotice(stored ? null : 'Your browser cannot save this room identity. Keep this tab open to stay in the match.')
          setSavedMatches(archiveMatch(event.credential, event.snapshot.result?.finishedAt))
          authenticatedRef.current = true
          resumeRequestRef.current = null
          reconnectAttempts = 0
          setConnectionStatus('connected')
          setError(null)
          applySnapshot(event.snapshot)
          complete(event.requestId, true)
          // Replayed answers retain their original request IDs and server round identity.
          for (const request of requestsRef.current.values()) request.sentAt = 0
          flush()
        } else if (event.type === 'snapshot') {
          applySnapshot(event.snapshot)
        } else if (event.type === 'ack') {
          const pending = requestsRef.current.get(event.requestId)
          if (pending?.command.type === 'leave') {
            authenticatedRef.current = false
            credentialRef.current = null
            setCredential(null)
            removeSavedSession()
            snapshotRef.current = null
            setSnapshot(null)
            setHistory([])
            complete(event.requestId, true)
            return
          }
          applySnapshot(event.snapshot)
          complete(event.requestId, true)
        } else if (event.type === 'history') {
          if (!requestsRef.current.has(event.requestId)) return
          setHistoryNotice(event.results.length ? 'Saved match results loaded.' : 'This room has no completed results yet. Review it again after the match finishes.')
          setHistory((previous) => [...event.results, ...previous.filter((item) => !event.results.some((result) => result.matchId === item.matchId))])
          complete(event.requestId, true)
        } else if (event.type === 'error') {
          setError(event.message)
          if (event.requestId) complete(event.requestId, false)
          if (event.requestId === resumeRequestRef.current || TERMINAL_ERRORS.has(event.code)) {
            authenticatedRef.current = false
            resumeRequestRef.current = null
            setConnectionStatus('offline')
            // Retain the open transport and credential: history authenticates against saved results
            // even after a room expires. No more bound commands or automatic resume retries are sent.
          }
        }
      }
      socket.onerror = () => { /* onclose drives bounded reconnection. Never log bearer credentials. */ }
      socket.onclose = () => {
        if (disposed || socketRef.current !== socket) return
        authenticatedRef.current = false
        // Without a welcome credential a lost entry response cannot identify a seat on another socket.
        for (const [id, request] of requestsRef.current) {
          if (request.command.type === 'create' || request.command.type === 'join') {
            complete(id, false)
            setError('Connection interrupted before your room identity arrived. Retry creating or joining the room.')
          }
        }
        resumeRequestRef.current = null
        reconnectAttempts += 1
        if (reconnectAttempts > MAX_RECONNECTS) {
          setConnectionStatus('offline')
          setError('Multiplayer is offline. Your room identity is saved; retry when the connection returns.')
          return
        }
        setConnectionStatus('reconnecting')
        const delay = Math.min(500 * 2 ** (reconnectAttempts - 1), 8000)
        reconnectTimer = setTimeout(connect, delay)
      }
      reconnectRef.current = () => {
        if (reconnectTimer) clearTimeout(reconnectTimer)
        socket.onclose = null
        socket.close()
        reconnectAttempts = 0
        resumeRequestRef.current = null
        connect()
      }
    }
    connect()

    const pulse = setInterval(() => {
      setNow(Date.now())
      const socket = socketRef.current
      if (socket?.readyState !== WebSocket.OPEN) return
      if (credentialRef.current && !authenticatedRef.current && resumeRequestRef.current) {
        if (Date.now() - resumeSentAt >= RETRY_MS) {
          if (resumeAttempts >= MAX_ATTEMPTS) {
            socket.close()
          } else {
            const session = credentialRef.current
            socket.send(JSON.stringify({ type: 'resume', requestId: resumeRequestRef.current, ...session } satisfies ClientCommand))
            resumeSentAt = Date.now()
            resumeAttempts += 1
          }
        }
      }
      for (const [id, request] of requestsRef.current) {
        if (request.sentAt && Date.now() - request.sentAt >= RETRY_MS && request.attempts >= MAX_ATTEMPTS) {
          complete(id, false)
          setError('The server did not acknowledge your request. Refresh room state before trying again.')
        }
      }
      flush()
      // Snapshots repair a missed broadcast and keep idle API Gateway connections alive.
      if (authenticatedRef.current && credentialRef.current && Date.now() - lastSync > 15_000) {
        socket.send(JSON.stringify({ type: 'sync', requestId: crypto.randomUUID(), roomCode: credentialRef.current.roomCode } satisfies ClientCommand))
        lastSync = Date.now()
      }
    }, 250)

    return () => {
      disposed = true
      clearInterval(pulse)
      if (reconnectTimer) clearTimeout(reconnectTimer)
      reconnectRef.current = null
      authenticatedRef.current = false
      const socket = socketRef.current
      if (socket) {
        socket.onclose = null
        socket.close()
      }
      socketRef.current = null
    }
  }, [enabled, endpoint, retry, applySnapshot, complete, flush])

  useEffect(() => () => {
    for (const pending of requestsRef.current.values()) pending.resolve(false)
    requestsRef.current.clear()
  }, [])

  const boundCommand = <T extends 'ready' | 'start' | 'sync' | 'leave'>(type: T, extra: T extends 'ready' ? { ready: boolean } : Record<string, never>) => {
    const current = credentialRef.current
    if (!current) return Promise.resolve(false)
    return enqueue({ type, requestId: crypto.randomUUID(), roomCode: current.roomCode, ...extra } as ClientCommand)
  }

  const createRoom = (name: string) => enqueue({ type: 'create', requestId: crypto.randomUUID(), name: name.trim() })
  const joinRoom = (roomCode: string, name: string) => enqueue({ type: 'join', requestId: crypto.randomUUID(), roomCode: roomCode.trim().toUpperCase(), name: name.trim() })
  const submitAnswer = (countryCode: string) => {
    const current = snapshotRef.current
    if (!current || current.phase !== 'round' || !current.round || !current.matchId || current.submission || [...requestsRef.current.values()].some((request) => request.command.type === 'answer')) return
    if (!authenticatedRef.current || Date.now() + offsetRef.current >= current.round.deadline) return
    setPendingAnswer({ roundId: current.round.id, countryCode })
    void enqueue({ type: 'answer', requestId: crypto.randomUUID(), roomCode: current.roomCode,
      matchId: current.matchId, roundId: current.round.id, countryCode })
  }
  const loadHistory = () => {
    const current = credentialRef.current
    if (!current) return
    void enqueue({ type: 'history', requestId: crypto.randomUUID(), ...current })
  }
  const forgetSession = () => {
    for (const id of requestsRef.current.keys()) complete(id, false)
    credentialRef.current = null
    entryRequestRef.current = null
    setCredential(null)
    snapshotRef.current = null
    setSnapshot(null)
    setPendingAnswer(null)
    setHistory([])
    setHistoryNotice(null)
    setError(null)
    setNotice(null)
    removeSavedSession()
    reconnectRef.current?.()
  }
  const remaining = snapshot?.round ? Math.max(0, snapshot.round.deadline - now - offsetRef.current) : 0
  const submitting = pendingTypes.includes('answer')
  const selectedCountryCode = snapshot?.submission?.countryCode ??
    (pendingAnswer && pendingAnswer.roundId === snapshot?.round?.id ? pendingAnswer.countryCode : null)
  return {
    snapshot, playerId: credential?.playerId ?? null, connectionStatus, error, notice,
    history, historyNotice, savedMatches: savedMatches.map((item) => ({ roomCode: item.credential.roomCode, savedAt: item.savedAt, finishedAt: item.finishedAt })),
    reviewMatch: (roomCode: string) => {
      const reference = savedMatches.find((item) => item.credential.roomCode === roomCode)
      setHistoryNotice(null)
      if (reference) void enqueue({ type: 'history', requestId: crypto.randomUUID(), ...reference.credential })
    },
    pending: pendingTypes.some((type) => !['sync', 'history'].includes(type)),
    submitting, selectedCountryCode, secondsRemaining: Math.ceil(remaining / 1000),
    canAnswer: connectionStatus === 'connected' && snapshot?.phase === 'round' && !snapshot.submission && !submitting && remaining > 0,
    createRoom, joinRoom, submitAnswer, loadHistory,
    setReady: (ready: boolean) => boundCommand('ready', { ready }),
    startMatch: () => boundCommand('start', {}),
    refresh: () => { if (credentialRef.current) void boundCommand('sync', {}) },
    leaveRoom: () => boundCommand('leave', {}),
    retryConnection: () => { setError(null); setRetry((value) => value + 1) },
    forgetSession,
  }
}

export type MultiplayerClient = ReturnType<typeof useMultiplayer>
