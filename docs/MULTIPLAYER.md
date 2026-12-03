# Multiplayer Locate

Meridian now supports private, country-prompt Locate matches for 2–8 nickname-based guests. Single-player Browse, Locate, Blitz, Study and optional Supabase authentication remain independent.

## Run two players locally

```bash
npm ci
npm run dev:full
```

This starts Vite and a loopback WebSocket server at `ws://127.0.0.1:8787`. Open the Vite URL in two **separate browser profiles or one normal and one private window**. Separate contexts matter: tabs sharing browser storage share the same reconnect identity.

1. Select **Multiplayer**, enter a display name and create a room.
2. In the other context, enter a different name and the six-character invite code.
3. Both players select **Ready**; the host selects **Start match**.
4. Click a country on either the globe or flat map. The first accepted answer is final for that player/round.
5. Refresh one player during a round. Their seat, accepted answer and score recover without creating another player.
6. After the final round, both players see the same saved standings. Leave the room and use **Room history → Review** to retrieve its completed results.

The local transport uses the **same game service and rules** as Lambda. Its default in-memory store survives browser refreshes, but not a server restart. AWS uses DynamoDB for durable state/results. Local in-memory play does not emulate Step Functions or API Gateway.

Separate processes are also available:

```bash
npm run dev:multiplayer
npm run dev
```

To exercise short matches during development:

```bash
MULTIPLAYER_ROUND_COUNT=2 MULTIPLAYER_ROUND_MS=6000 MULTIPLAYER_RESULT_MS=1000 npm run dev:full
```

These are local-server settings, not browser-controlled match options. Production defaults live in `multiplayer/domain.ts`: 10 rounds, 20 seconds to answer, 3 seconds of results, 8 players, a 2-hour room lifetime, and 30-day completed-result retention. Configuration is bounded to at most 20 rounds and 80 player-round combinations so snapshots stay below API Gateway's frame limit. For example, 20 rounds requires a maximum of 4 players. Production handlers currently use the code defaults.

## Architecture

```mermaid
flowchart LR
    UI[React client + existing 2D/3D maps] <-->|WSS commands / revisioned snapshots| API[API Gateway WebSocket API]
    API --> CMD[Command / disconnect Lambda]
    CMD --> RULES[Shared TypeScript game service]
    RULES -->|conditional transaction| DB[(DynamoDB)]
    DB -->|room stream: durable scheduling outbox| SCHED[Scheduler Lambda]
    SCHED -->|deterministic execution name| SFN[Step Functions Standard]
    SFN --> WAIT[Wait until absolute deadline]
    WAIT --> TIMER[Timer Lambda + same game service]
    TIMER -->|CAS transition / atomic final result| DB
    TIMER --> SFN
    CMD -->|after commit| PUSH[API Gateway management API]
    TIMER -->|after commit| PUSH
    PUSH --> UI
    CMD --> CW[CloudWatch logs / metrics / alarms]
    TIMER --> CW
    SCHED --> CW
    SCHED -. failed stream delivery .-> DLQ[SQS recovery queue]
```

There is no client-authoritative score, correctness flag, question deck or timestamp. The backend imports the existing curated 150-country Locate metadata. Current prompts contain country names; future question IDs and answers are excluded from snapshots until the current round's results are revealed.

The frontend imports only the browser-safe protocol types. AWS credentials and SDK clients never enter the frontend bundle. Set `VITE_MULTIPLAYER_WS_URL` to the public WebSocket URL, not to any AWS secret.

## State consistency and concurrency

Each room is a bounded aggregate containing membership, phase, selected question deck, round submissions and scores. An integer `revision` increases on every accepted mutation.

DynamoDB stores:

| Key | Purpose |
| --- | --- |
| `ROOM#code / STATE` | Authoritative room aggregate and revision |
| `CONNECTION#id / STATE` | Current socket-to-room/player binding |
| `REQUEST#connection:requestId / STATE` | Short-lived idempotency receipt |
| `ROOM#code / SUBMISSION#match#round#player` | Immutable accepted answer; unique player/round key |
| `RESULT#code / STATE` | Completed standings, per-round results and participant credential hashes |

The adapter uses strongly consistent reads and `TransactWriteItems`. A mutation atomically conditions the previous room revision and writes the new room together with its receipt, connection binding, accepted submission or completed result. A race loses its condition and retries against current state. Conflicting answers cannot both award points; the first accepted answer wins. Retrying an accepted answer can return its acknowledgement even after the deadline, without adding credit.

Request IDs are required. Answers additionally carry room, match and round IDs. An old request cannot advance another round or match. Reusing a request ID with a different payload is rejected. Lobby/start/leave operations are idempotent via receipts; finalization atomically creates one immutable result. A stale timer is a no-op and returns the current timer for the same match; a timer for another match stops.

The entire transaction commits **before** acknowledgements or broadcasts. Failed delivery never undoes accepted work. Stale API Gateway connections are cleaned up after `GoneException`. Clients reject older revisions, periodically synchronize, and resume from authoritative snapshots after missed or reordered updates.

This aggregate design deliberately favors simple consistency over high write throughput. Eight players per private room keeps contention bounded. Larger/public matches would need a different partitioning and broadcast strategy.

## Server clock, scoring and durable progression

A round starts with server `startedAt` and an absolute server `deadline`. Answers are accepted only when server processing time is strictly **before** that round's deadline. Client clocks and supplied timestamps cannot extend the cutoff.

For an accepted correct answer:

```text
points = 1000 + floor(500 × (deadline − acceptedAt) / (deadline − startedAt))
```

Incorrect or missing answers earn zero. There is at most one accepted submission per player/round. Tied totals share a rank; ties have a stable display order. Network latency is part of the timing rule; the MVP does not attempt latency compensation.

One Standard Step Functions execution drives each match through round → round-result → next round → final result, independently of client traffic. A `Wait` uses an absolute timestamp rounded **up** to a whole second because Step Functions truncates timestamp milliseconds. The Lambda task still compares exact deadlines. A delayed worker does not admit late answers and starts the following round with its full configured duration; it does not compress later rounds to catch up.

Starting a match and starting its workflow cannot be one cross-service transaction. Instead, the committed room's DynamoDB stream is the durable scheduling outbox. The scheduler uses a deterministic match execution name and identical input. Repeated stream deliveries reuse the same running Standard execution. If a Lambda response is lost after a state transition, retrying the same timer reads the committed state and continues safely.

Scheduling retries, a failure queue and alarms cover startup failures. Failed/timed-out/aborted executions can be redriven where AWS permits. Recovery must occur before the room expires. **TTL only removes old records; it never drives rounds or grants access after an expiry.**

AWS behavior references: [transaction IAM](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/transaction-apis-iam.html), [Wait timestamp precision](https://docs.aws.amazon.com/step-functions/latest/dg/state-wait.html), [Standard StartExecution idempotency](https://docs.aws.amazon.com/step-functions/latest/apireference/API_StartExecution.html), [WebSocket limits](https://docs.aws.amazon.com/apigateway/latest/developerguide/apigateway-execution-service-websocket-limits-table.html).

## Identity and room behavior

- Display names are labels, not identity. The server issues a random player ID and 256-bit reconnect bearer credential; stored membership/result records contain its hash.
- The browser stores its current credential and up to 20 room-history references. Refresh/resume rebinds the same player to the new connection. The old socket loses authority, and its delayed disconnect cannot evict the new socket.
- Brief, private welcome receipts retain the issued credential so create/join retries on the same socket can recover a lost acknowledgement. They are encrypted by DynamoDB at rest, IAM-restricted and logically expire after 5 minutes. Credentials and complete command bodies are never logged.
- If a connection is lost **before its first welcome arrives**, another socket has no server-issued proof of that seat. The UI reports the interrupted entry instead of pretending to recover it; an orphan lobby seat can remain until room expiry. Refresh recovery is guaranteed after receipt of a welcome credential.
- Authenticated room commands validate membership and the current socket; result history checks participant credentials independently. Only the host can start, and every participant must be connected and ready. Unknown fields, client scores/times, oversized messages, invalid names and invalid country codes are rejected.
- Starting near room expiry is rejected unless all rounds/results plus 60 seconds of worker grace fit in the remaining lifetime.
- Host disconnection in the lobby reserves the host seat; start waits for their return. Explicit host departure transfers ownership to the earliest remaining player. If everyone leaves the lobby, its code remains usable until expiry.
- Active-match joins are rejected. Disconnecting retains the player's score and identity. Explicitly leaving forfeits further answers; earned points remain in final standings, and the participant can review completed results through room history.
- Timers continue if the host or every player disconnects. A room expires 2 hours after creation; expired rooms reject gameplay regardless of physical TTL deletion. Completed results remain accessible to credential-proven participants for 30 days.
- Supabase accounts and histories remain independent. A Supabase sign-in/out does not change a multiplayer guest identity.

## Validation

```bash
npm run check
npx playwright install chromium
npm run test:e2e
```

`npm run check` runs strict lint/type checking, the existing single-player tests, shared-domain/client/real-WebSocket tests, CDK assertions with actual Lambda bundling, and the production frontend build. DynamoDB tests skip in this command unless `DYNAMODB_ENDPOINT` is set.

For actual local DynamoDB transactions, use Docker:

```bash
docker compose up -d dynamodb
npm run test:integration
DYNAMODB_ENDPOINT=http://127.0.0.1:8000 npm run check
docker compose down
```

Alternatively download [DynamoDB Local](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/DynamoDBLocal.DownloadingAndRunning.html) and use JRE 17+:

```bash
java -Djava.library.path=./DynamoDBLocal_lib -jar DynamoDBLocal.jar -inMemory -sharedDb -port 8000 -disableTelemetry
```

Integration tests create and delete uniquely named tables on the supplied endpoint. Use a local endpoint; the helper supplies dummy credentials. They verify actual conditional/transaction behavior, including concurrent duplicate answers, atomic rollback, delayed round workers, reconnect races, finalization races, and expiry before TTL cleanup.

The automated browser test starts isolated test servers on ports 5174/8788, uses **two independent browser contexts**, completes a short two-round match through real map clicks, refreshes a player mid-round, checks identical final standings and retrieves saved results after leaving. Screenshots and failure traces are written to ignored `test-results/`.

CI runs DynamoDB Local as a service, all checks, then the isolated-browser acceptance test. No AWS credentials are required for CI or synthesis. Live AWS transport/IAM, Step Functions execution and cloud deployment are separate verification steps; passing local tests does not establish those behaviors in an AWS account.

## Deploy the AWS backend

Prerequisites:

- Node 22.14+ and `npm ci`; CDK CLI is a project dev dependency.
- An AWS account/profile with permission to bootstrap/deploy CDK resources, create API Gateway WebSocket resources, IAM roles/policies, Lambda, DynamoDB/streams, Step Functions, CloudWatch and SQS.
- AWS CLI v2 configured, preferably with IAM Identity Center (`aws configure sso`, then `aws sso login --profile your-profile`). Do not put AWS keys in `.env` or frontend variables.
- A chosen region and frontend HTTPS origin. This stack hosts the backend; deploy the existing Vite `dist/` on your chosen static host.

Review and bootstrap using your real account and profile:

```bash
export AWS_PROFILE=your-profile
export AWS_REGION=us-east-1
aws sts get-caller-identity
npx cdk bootstrap aws://YOUR_ACCOUNT_ID/us-east-1
npm run infra:synth -- -c allowedOrigins=https://YOUR_FRONTEND_HOST
npm run infra:deploy -- -c allowedOrigins=https://YOUR_FRONTEND_HOST --outputs-file multiplayer-outputs.json
```

`allowedOrigins` accepts comma-separated exact origins. For development against AWS, include `http://127.0.0.1:5173` and/or `http://localhost:5173`. The default is those local origins only. Origins limit browser entry; they do not replace reconnect credentials or membership checks.

The stack outputs `WebSocketUrl`, `TableName`, `StateMachineArn`, `SchedulerFunctionName`, and `SchedulingFailuresQueueUrl`. Configure the frontend build with that public URL:

```bash
VITE_MULTIPLAYER_WS_URL=wss://YOUR_API_ID.execute-api.us-east-1.amazonaws.com/live npm run build
```

Or put that **public** endpoint in ignored `.env.local` and restart Vite. Deploy the newly built `dist/` on your static host. If the frontend origin changes, redeploy the backend allowlist. Supabase configuration is optional and unchanged.

API Gateway access logs are optional: `-c enableAccessLogs=true` requires an existing regional API Gateway CloudWatch logging role already configured in that account. The stack deliberately avoids overwriting the account-wide singleton role used by other APIs. Lambda structured logs/EMF counters and Step Functions error logs are enabled by default. See [API Gateway logging prerequisites](https://docs.aws.amazon.com/apigateway/latest/developerguide/set-up-logging.html).

Deployment smoke test: run the same two-context create/join/ready/start/map-answer/refresh/final-results sequence against the built frontend and AWS endpoint. Inspect Lambda logs, the state-machine execution's Wait states and the DynamoDB result. This repository's local verification does **not** claim that this live smoke test has run.

## Operations and recovery

CloudWatch JSON logs/EMF counters include connection opens/closes, rejected commands, accepted answers, round advances, finalization, failed broadcasts and scheduling failures. Metrics use a fixed service dimension; room codes remain searchable fields rather than expensive per-room metric dimensions. Alarms cover failed workflows and messages in the scheduling failure queue. Add an alarm notification target for your deployment if active paging is needed.

For a scheduling failure, inspect the SQS message/CloudWatch logs, correct the configuration or permission issue, then invoke the scheduler with its output function name and the affected room code:

```bash
aws lambda invoke --function-name YOUR_SCHEDULER_FUNCTION \
  --cli-binary-format raw-in-base64-out --payload '{"roomCode":"ABC234"}' \
  /tmp/meridian-recovery.json
```

It starts the deterministic execution or redrives a failed execution when eligible. A Standard execution that is not redrivable needs operator investigation; the system emits `TimerRecoveryRequired`. You can also use `aws stepfunctions redrive-execution --execution-arn YOUR_EXECUTION_ARN` when eligible. Do not fabricate player commands or scores to repair a match.

## Cost drivers and cleanup

The stack has no always-running application server. Main costs are WebSocket connection minutes/messages (including 15-second recovery snapshots), Lambda command/stream/timer invocations, DynamoDB transactional writes and room size, Standard Step Functions state transitions, DynamoDB storage/PITR, CloudWatch logs/custom metrics/alarms, and failure-queue storage. Longer rooms, more rounds, more retained results and reconnect/sync traffic increase these costs. Wait time itself does not continuously invoke Lambda. Check current regional [API Gateway](https://aws.amazon.com/api-gateway/pricing/), [DynamoDB](https://aws.amazon.com/dynamodb/pricing/), [Step Functions](https://aws.amazon.com/step-functions/pricing/) and [CloudWatch](https://aws.amazon.com/cloudwatch/pricing/) pricing before a public rollout.

The backend is an explicitly disposable MVP stack. **Destroying it deletes the DynamoDB table and results, logs and recovery queue.** Export results you want to keep, stop active match executions in the Step Functions console/CLI, then:

```bash
npm run infra:destroy -- -c allowedOrigins=https://YOUR_FRONTEND_HOST
```

CDK bootstrap resources are shared account infrastructure and remain after this stack is destroyed. Remove them only after checking that no other CDK deployments use them. Stop `npm run dev:full` with Ctrl-C and `docker compose down` for local cleanup. Generated CDK assets, test reports, `.env` files and local database files are ignored by Git.

## MVP limits

Private country-only matches, one match per room, nickname guests, eight players and bounded rounds are intentional. No matchmaking, chat, global ratings or automatic lobby host takeover is included. Bearer credentials are tied to browser storage rather than an account: clearing it loses access, and another tab using the same identity takes over its socket. There is no cross-device identity transfer UI. Result history is bounded to 20 local references. A timer outage extending past the room lifetime cannot recover an unfinished match. The local memory transport is not a persistent production server. AWS deployment and cloud smoke verification still need a configured account.
