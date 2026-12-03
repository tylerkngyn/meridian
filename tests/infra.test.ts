import assert from 'node:assert/strict'
import test from 'node:test'
import { App } from 'aws-cdk-lib'
import { Match, Template } from 'aws-cdk-lib/assertions'
import { MultiplayerStack } from '../infra/stack.ts'
import { timerOutput } from '../multiplayer/aws/timerHandler.ts'
import { executionName } from '../multiplayer/aws/scheduler.ts'
import { encodeEvent, MAX_EVENT_BYTES } from '../multiplayer/aws/runtime.ts'
import { DEFAULT_CONFIG, finishResult, snapshotFor, type Room } from '../multiplayer/domain.ts'

// Synthesizes the actual handler bundles and catches broken imports and CloudFormation cycles.
test('AWS stack provisions durable progression, transactional storage, narrow access and recoverable scheduling', () => {
  const app = new App()
  const stack = new MultiplayerStack(app, 'TestMultiplayer', { env: { account: '123456789012', region: 'us-east-1' } })
  const template = Template.fromStack(stack)
  template.hasResourceProperties('AWS::DynamoDB::Table', {
    BillingMode: 'PAY_PER_REQUEST',
    TimeToLiveSpecification: { AttributeName: 'ttl', Enabled: true },
    StreamSpecification: { StreamViewType: 'NEW_IMAGE' },
    SSESpecification: { SSEEnabled: true },
  })
  template.hasResourceProperties('AWS::StepFunctions::StateMachine', { StateMachineType: 'STANDARD' })
  template.hasResourceProperties('AWS::Lambda::EventSourceMapping', { FunctionResponseTypes: ['ReportBatchItemFailures'], MaximumRetryAttempts: 10, DestinationConfig: { OnFailure: Match.objectLike({ Destination: Match.anyValue() }) } })
  template.hasResourceProperties('AWS::ApiGatewayV2::Api', { ProtocolType: 'WEBSOCKET' })
  template.hasResourceProperties('AWS::ApiGatewayV2::Stage', { AutoDeploy: true, DefaultRouteSettings: { ThrottlingBurstLimit: 40, ThrottlingRateLimit: 20 } })
  template.resourceCountIs('AWS::ApiGatewayV2::Route', 3)
  template.resourceCountIs('AWS::CloudWatch::Alarm', 2)
  const json = JSON.stringify(template.toJSON())
  assert.ok(!json.includes('AWSLambdaBasicExecutionRole'), 'Lambda logs should be scoped to their own log groups')
  assert.ok(json.includes('WaitForAbsoluteDeadline'))
  assert.ok(json.includes('TimestampPath'))
  assert.ok(json.includes('waitUntil'))
  assert.ok(json.includes('states:StartExecution'))
  assert.ok(json.includes('states:RedriveExecution'))
  assert.ok(json.includes('live/POST/@connections/*'))
  const policies = Object.values(template.findResources('AWS::IAM::Policy')) as Array<{ Properties: { PolicyDocument: { Statement: Array<{ Action: string | string[]; Resource: unknown }> } } }>
  for (const policy of policies) for (const statement of policy.Properties.PolicyDocument.Statement) {
    const actions = Array.isArray(statement.Action) ? statement.Action : [statement.Action]
    if (actions.some((action) => (action.startsWith('dynamodb:') && action !== 'dynamodb:ListStreams') || action === 'execute-api:ManageConnections' || action === 'states:StartExecution')) {
      assert.notEqual(statement.Resource, '*', `${actions.join(',')} must be scoped`)
    }
  }
})

test('timer payload rounds absolute deadlines up, and stops stale match executions', () => {
  const timer = { roomCode: 'ABCDEF', matchId: 'match-1', roundId: 'round-1', phase: 'round' as const, deadline: 1_777_000_000_123 }
  const output = timerOutput({ roomCode: timer.roomCode, matchId: timer.matchId }, timer)
  assert.equal(output.done, false)
  assert.ok('waitUntil' in output)
  assert.equal(Date.parse(output.waitUntil), 1_777_000_001_000)
  assert.equal(timerOutput({ roomCode: timer.roomCode, matchId: 'old-match' }, timer).done, true)
  assert.equal(executionName('ABCDEF', 'a-b-c'), 'match-ABCDEF-abc')
})

test('maximum default match snapshots fit API Gateway frames, including long Unicode names', () => {
  const names = Array.from({ length: 8 }, (_, index) => '界'.repeat(23) + index)
  const now = Date.now()
  const room: Room = {
    code: 'ABCDEF', revision: 100, hostId: 'player-0', createdAt: now, expiresAt: now + 100_000,
    phase: 'finished', matchId: '12345678-1234-1234-1234-123456789012', deadline: null, roundIndex: 9,
    config: DEFAULT_CONFIG,
    players: Object.fromEntries(names.map((name, index) => [`player-${index}`, { id: `player-${index}`, name, tokenHash: 'secret-hash', connectionId: `connection-${index}`, ready: true, score: 15_000, left: false, joinedAt: now }])),
    rounds: Array.from({ length: 10 }, (_, index) => ({
      id: `12345678-1234-1234-1234-${String(index).padStart(12, '0')}`, question: { code: 'US', name: 'United States of America' }, startedAt: now, deadline: now + 20_000,
      submissions: Object.fromEntries(names.map((_name, player) => [`player-${player}`, { roomCode: 'ABCDEF', matchId: '12345678-1234-1234-1234-123456789012', roundId: String(index), playerId: `player-${player}`, requestId: 'request', countryCode: 'US', acceptedAt: now, correct: true, points: 1500, expiresAt: now + 100_000 }])),
    })),
  }
  room.result = finishResult(room, now)
  const event = { type: 'snapshot' as const, snapshot: snapshotFor(room, 'player-0', now) }
  assert.ok(encodeEvent(event).byteLength < MAX_EVENT_BYTES)
  assert.ok(!JSON.stringify(event).includes('secret-hash'))
})
