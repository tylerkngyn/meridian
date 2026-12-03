import type { Room, StoredResult } from './domain.ts'
import type { ConnectionBinding, RequestReceipt, RoomCommit, RoomStore } from './service.ts'

/** Reference transactional adapter. All comparisons and writes occur without an await. */
export class MemoryRoomStore implements RoomStore {
  readonly rooms = new Map<string, Room>()
  readonly connections = new Map<string, ConnectionBinding>()
  readonly receipts = new Map<string, RequestReceipt>()
  readonly submissions = new Map<string, NonNullable<RoomCommit['submission']>>()
  readonly results = new Map<string, StoredResult>()

  async getRoom(code: string): Promise<Room | null> { return structuredClone(this.rooms.get(code) ?? null) }
  async getConnection(id: string): Promise<ConnectionBinding | null> { return structuredClone(this.connections.get(id) ?? null) }
  async deleteConnection(id: string): Promise<void> { this.connections.delete(id) }
  async getReceipt(key: string): Promise<RequestReceipt | null> { return structuredClone(this.receipts.get(key) ?? null) }
  async getResult(code: string): Promise<StoredResult | null> { return structuredClone(this.results.get(code) ?? null) }

  async commit(change: RoomCommit): Promise<boolean> {
    const existing = this.rooms.get(change.room.code)
    if (change.expectedRevision === null ? existing !== undefined : existing?.revision !== change.expectedRevision) return false
    if (change.connection) {
      const binding = this.connections.get(change.connection.connectionId)
      if (binding && binding.expiresAt > (change.now ?? Date.now()) && (binding.roomCode !== change.connection.roomCode || binding.playerId !== change.connection.playerId)) return false
    }
    if (change.removeConnection) {
      const binding = this.connections.get(change.removeConnection.connectionId)
      if (!binding || binding.roomCode !== change.removeConnection.roomCode || binding.playerId !== change.removeConnection.playerId) return false
    }
    if (change.receipt && this.receipts.has(change.receipt.key)) return false
    const submissionKey = change.submission ? `${change.submission.roomCode}:${change.submission.matchId}:${change.submission.roundId}:${change.submission.playerId}` : null
    if (submissionKey && this.submissions.has(submissionKey)) return false
    if (change.result && this.results.has(change.result.roomCode)) return false
    this.rooms.set(change.room.code, structuredClone(change.room))
    if (change.connection) this.connections.set(change.connection.connectionId, structuredClone(change.connection))
    if (change.removeConnection) this.connections.delete(change.removeConnection.connectionId)
    if (change.receipt) this.receipts.set(change.receipt.key, structuredClone(change.receipt))
    if (submissionKey && change.submission) this.submissions.set(submissionKey, structuredClone(change.submission))
    if (change.result) this.results.set(change.result.roomCode, structuredClone(change.result))
    return true
  }
}
