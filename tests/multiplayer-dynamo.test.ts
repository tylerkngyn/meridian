import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { CreateTableCommand, DeleteTableCommand, DynamoDBClient, waitUntilTableExists } from '@aws-sdk/client-dynamodb'
import { QueryCommand, ScanCommand } from '@aws-sdk/lib-dynamodb'
import { DynamoRoomStore, documentClient } from '../multiplayer/aws/dynamoStore.ts'
import { MultiplayerService } from '../multiplayer/service.ts'
import type { Room } from '../multiplayer/domain.ts'
import type { PlayerCredential, ServerEvent } from '../multiplayer/shared.ts'

const endpoint = process.env.DYNAMODB_ENDPOINT
const tableName = `meridian-test-${randomUUID()}`
const document = documentClient(endpoint)
const client = new DynamoDBClient({ endpoint, region: 'us-east-1', credentials: { accessKeyId: 'local', secretAccessKey: 'local' } })

test('DynamoDB Local transactions enforce multiplayer invariants', { skip: !endpoint }, async (suite) => {
  await client.send(new CreateTableCommand({
    TableName: tableName, BillingMode: 'PAY_PER_REQUEST',
    AttributeDefinitions: [{ AttributeName: 'pk', AttributeType: 'S' }, { AttributeName: 'sk', AttributeType: 'S' }],
    KeySchema: [{ AttributeName: 'pk', KeyType: 'HASH' }, { AttributeName: 'sk', KeyType: 'RANGE' }],
  }))
  await waitUntilTableExists({ client, maxWaitTime: 20, minDelay: 1 }, { TableName: tableName })
  try {
    async function fixture() {
      let now = Date.now()
      const store = new DynamoRoomStore(document, tableName, () => now)
      const events = new Map<string, ServerEvent[]>()
      const hostConnection = randomUUID()
      const guestConnection = randomUUID()
      const service = new MultiplayerService({
        store, now: () => now,
        config: { roundCount: 1, roundDurationMs: 1000, resultDurationMs: 100 },
        questions: [{ code: 'FR', name: 'France' }],
        send: async (connection, event) => { events.set(connection, [...events.get(connection) ?? [], event]) },
      })
      await service.handle(hostConnection, { type: 'create', requestId: randomUUID(), name: 'Host' })
      const hostEvent = events.get(hostConnection)?.find((event) => event.type === 'welcome')
      assert.ok(hostEvent?.type === 'welcome')
      const host = hostEvent.credential
      await service.handle(guestConnection, { type: 'join', requestId: randomUUID(), roomCode: host.roomCode, name: 'Guest' })
      const guestEvent = events.get(guestConnection)?.find((event) => event.type === 'welcome')
      assert.ok(guestEvent?.type === 'welcome')
      const guest = guestEvent.credential
      for (const connection of [hostConnection, guestConnection]) {
        await service.handle(connection, { type: 'ready', requestId: randomUUID(), roomCode: host.roomCode, ready: true })
      }
      await service.handle(hostConnection, { type: 'start', requestId: randomUUID(), roomCode: host.roomCode })
      const room = await store.getRoom(host.roomCode)
      assert.ok(room?.matchId)
      assert.equal(room.phase, 'round')
      const answer = (connection: string, countryCode = 'FR') => service.handle(connection, {
        type: 'answer', requestId: randomUUID(), roomCode: host.roomCode, matchId: room.matchId,
        roundId: room.rounds[0].id, countryCode,
      })
      return { service, store, events, host, guest, hostConnection, guestConnection, room, answer, setTime: (value: number) => { now = value } }
    }

    await suite.test('concurrent duplicate answers earn each player credit once', async () => {
      const game = await fixture()
      await Promise.all(Array.from({ length: 16 }, (_, index) => game.answer(index % 2 ? game.hostConnection : game.guestConnection)))
      const room = await game.store.getRoom(game.host.roomCode)
      assert.ok(room)
      assert.equal(room.revision, game.room.revision + 2)
      assert.equal(Object.keys(room.rounds[0].submissions).length, 2)
      assert.equal(room.players[game.host.playerId].score, 1500)
      assert.equal(room.players[game.guest.playerId].score, 1500)
      const records = await document.send(new QueryCommand({
        TableName: tableName,
        KeyConditionExpression: 'pk = :pk AND begins_with(sk, :submission)',
        ExpressionAttributeValues: { ':pk': `ROOM#${room.code}`, ':submission': 'SUBMISSION#' },
        ConsistentRead: true,
      }))
      assert.equal(records.Items?.length, 2)
      // Failing the immutable submission check must also roll back the room and receipt.
      const duplicate = Object.values(room.rounds[0].submissions)[0]
      const poisoned: Room = structuredClone(room)
      poisoned.revision += 1
      poisoned.players[game.host.playerId].score += 9999
      assert.equal(await game.store.commit({ room: poisoned, expectedRevision: room.revision, submission: duplicate }), false)
      assert.equal((await game.store.getRoom(room.code))?.players[game.host.playerId].score, 1500)
    })

    await suite.test('server deadline closes answers before a delayed worker runs; finalization is atomic', async () => {
      const game = await fixture()
      game.setTime(game.room.deadline!)
      await game.answer(game.hostConnection)
      assert.equal(game.events.get(game.hostConnection)?.at(-1)?.type, 'error')
      assert.equal((await game.store.getRoom(game.host.roomCode))?.phase, 'round')
      const roundToken = { roomCode: game.room.code, matchId: game.room.matchId!, roundId: game.room.rounds[0].id, phase: 'round' as const, deadline: game.room.deadline! }
      const tokens = await Promise.all(Array.from({ length: 8 }, () => game.service.advance(roundToken)))
      const resultToken = tokens.find((token) => token?.phase === 'round-result')
      assert.ok(resultToken)
      const resultRoom = await game.store.getRoom(game.room.code)
      assert.equal(resultRoom?.revision, game.room.revision + 1)
      game.setTime(resultToken.deadline)
      await Promise.all(Array.from({ length: 8 }, () => game.service.advance(resultToken)))
      const finished = await game.store.getRoom(game.room.code)
      assert.equal(finished?.phase, 'finished')
      assert.equal(finished?.revision, game.room.revision + 2)
      assert.deepEqual((await game.store.getResult(game.room.code))?.result, finished?.result)
      assert.equal(finished?.players[game.host.playerId].score, 0)
      await game.service.advance(roundToken)
      assert.equal((await game.store.getRoom(game.room.code))?.revision, finished?.revision)
    })

    await suite.test('reconnect rebinding survives stale disconnect and denies the old socket', async () => {
      const game = await fixture()
      const newConnection = randomUUID()
      await game.service.handle(newConnection, { type: 'resume', requestId: randomUUID(), ...game.host })
      await game.service.disconnect(game.hostConnection)
      assert.equal((await game.store.getRoom(game.room.code))?.players[game.host.playerId].connectionId, newConnection)
      await game.answer(game.hostConnection)
      const rejected = game.events.get(game.hostConnection)?.at(-1)
      assert.ok(rejected?.type === 'error')
      assert.equal(rejected.code, 'NOT_AUTHENTICATED')
      await game.answer(newConnection)
      assert.equal((await game.store.getRoom(game.room.code))?.players[game.host.playerId].score, 1500)
    })

    await suite.test('an expired receipt still present before TTL cleanup is rejected predictably', async () => {
      let now = Date.now()
      const store = new DynamoRoomStore(document, tableName, () => now)
      const events: ServerEvent[] = []
      const connection = randomUUID()
      const game = new MultiplayerService({ store, now: () => now, config: { receiptLifetimeMs: 100 }, send: async (_id, event) => { events.push(event) } })
      const command = { type: 'create', requestId: randomUUID(), name: 'Expired receipt' }
      await game.handle(connection, command)
      const welcome = events.find((event) => event.type === 'welcome')
      assert.ok(welcome?.type === 'welcome')
      const revision = (await store.getRoom(welcome.credential.roomCode))?.revision
      now += 101
      await game.handle(connection, command)
      const error = events.at(-1)
      assert.ok(error?.type === 'error')
      assert.equal(error.code, 'REQUEST_EXPIRED')
      assert.equal((await store.getRoom(welcome.credential.roomCode))?.revision, revision)
    })

    await suite.test('concurrent creation on one socket cannot create two memberships or orphan rooms', async () => {
      const connection = randomUUID()
      const store = new DynamoRoomStore(document, tableName)
      const credentials: PlayerCredential[] = []
      const game = new MultiplayerService({ store, send: async (_id, event) => { if (event.type === 'welcome') credentials.push(event.credential) } })
      await Promise.all([
        game.handle(connection, { type: 'create', requestId: randomUUID(), name: 'One' }),
        game.handle(connection, { type: 'create', requestId: randomUUID(), name: 'Two' }),
      ])
      assert.equal(credentials.length, 1)
      const records = await document.send(new ScanCommand({ TableName: tableName, ConsistentRead: true }))
      const rooms = records.Items?.filter((item) => item.entity === 'room' && Object.values((item.data as Room).players).some((player) => player.connectionId === connection))
      assert.equal(rooms?.length, 1)
    })
  } finally {
    await client.send(new DeleteTableCommand({ TableName: tableName }))
    document.destroy()
    client.destroy()
  }
})
