# Meridian

[![Validate](https://github.com/tylerkngyn/meridian/actions/workflows/ci.yml/badge.svg)](https://github.com/tylerkngyn/meridian/actions/workflows/ci.yml)

Learn geography through an interactive globe, map quizzes, timed naming challenges, and private multiplayer matches. Meridian uses React, TypeScript, Vite, Three.js and D3, with optional Supabase storage for single-player progress and an AWS serverless backend for multiplayer.

## Features

| Mode | What it does |
| --- | --- |
| **Browse** | Search countries and territories, inspect country details, and locate capitals on a 3D globe or 2D map. |
| **Locate** | Find countries from country or capital prompts. Choose random targets or practice places from your mistake history. |
| **Blitz** | Name countries or capitals against the clock, with support for common country aliases and accent-insensitive spelling. |
| **Study** | Review separate country/capital heatmaps based on misses relative to times asked. |
| **Multiplayer** | Create a private room for 2–8 players, ready up, answer shared country prompts, and compare server-scored results. |

Multiplayer defaults to **10 rounds of 20 seconds**, with round results between prompts. Refreshing or temporarily disconnecting restores the same player and accepted answers. Completed standings and per-round results remain available to participants through room history.

## Quick start

Use Node **22.14 or newer**; `.nvmrc` selects the version used by CI.

```bash
nvm use
npm ci
npm run dev:full
```

Open the Vite URL, normally `http://127.0.0.1:5173`. This starts the frontend and local multiplayer WebSocket server together. No AWS or Supabase credentials are needed for local play.

To try multiplayer, use two separate browser profiles or a normal and private window:

1. Choose **Multiplayer**, enter a display name, and select **Create room**.
2. In the other browser context, enter a different name and the invite code, then select **Join room**.
3. Both players select **Ready**; the host selects **Start match**.
4. Click countries on either map view. Refresh one player during a round to test recovery.

Tabs sharing browser storage share a reconnect identity; use isolated contexts for independent players. The local backend uses the production game service with an in-memory store: browser refreshes preserve matches, while restarting the server clears local multiplayer state.

For frontend-only development, run `npm run dev`. Run `npm run dev:multiplayer` separately when needed. Single-player guest progress is stored in the browser when Supabase is not configured.

## Multiplayer architecture

```mermaid
flowchart LR
    Browser[React + existing maps] <-->|WebSocket| API[API Gateway]
    API <--> Commands[Command Lambda]
    Commands <-->|Conditional transactions| DB[(DynamoDB)]
    DB -->|Stream outbox| Scheduler[Scheduler Lambda]
    Scheduler --> Workflow[Step Functions Standard]
    Workflow -->|Absolute deadline Wait| Timer[Timer Lambda]
    Timer --> DB
    Timer --> API
```

The server owns question selection, phases, deadlines, answer validation and scores. Revision-checked DynamoDB transactions atomically save room changes, unique player/round submissions, request receipts and completed results. Duplicate commands cannot award additional credit. State commits before broadcasts; clients recover from missed or reordered updates using authoritative snapshots.

Step Functions progresses rounds even when every player disconnects. Timers carry room, match, round and deadline identity so retries or delayed invocations cannot change a newer round. TTL is used for cleanup, not round timing. Correct answers earn 1,000 points plus up to 500 server-timed speed points; incorrect or missing answers earn zero.

See the **[multiplayer engineering and deployment guide](docs/MULTIPLAYER.md)** for consistency rules, identity handling, host departure/expiry behavior, recovery procedures, costs and limitations.

## Validation

```bash
npm run check
npx playwright install chromium
npm run test:e2e
```

`npm run check` covers strict lint/type checking, unit/service tests, infrastructure assertions with actual Lambda bundling, and the production frontend build. The browser test uses two isolated player contexts, completes a timed match through map clicks, refreshes one player mid-round, compares final standings, and reviews saved results after leaving.

To include real DynamoDB Local transaction tests:

```bash
docker compose up -d dynamodb
npm run test:integration
DYNAMODB_ENDPOINT=http://127.0.0.1:8000 npm run check
docker compose down
```

Without `DYNAMODB_ENDPOINT`, the DynamoDB integration suite is skipped by `npm run check`. `npm run test:integration` defaults to `http://127.0.0.1:8000` and requires the database to be running. CI starts DynamoDB Local, runs all checks, then runs the browser acceptance test.

The implementation was verified locally with **66 passing tests**, including DynamoDB Local concurrency/transaction tests, plus the two-player browser test and CDK synthesis. **AWS resources have not been deployed or smoke-tested in an AWS account.**

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev:full` | Start frontend and local multiplayer together. |
| `npm run dev` | Start the frontend only. |
| `npm run dev:multiplayer` | Start the local WebSocket backend only. |
| `npm run lint` | Lint with warnings treated as failures. |
| `npm run typecheck` | Check frontend, backend, infrastructure and test types. |
| `npm test` | Run Node's regression tests; DynamoDB tests require an endpoint. |
| `npm run test:integration` | Exercise real DynamoDB Local transactions. |
| `npm run test:e2e` | Run the isolated two-player browser acceptance test. |
| `npm run check` | Run lint, type checks, regression tests and the production build. |
| `npm run build` | Build the static frontend into `dist/`. |
| `npm run preview` | Preview the production frontend build. |
| `npm run infra:synth` | Bundle Lambda handlers and synthesize CloudFormation locally. |
| `npm run infra:deploy` | Deploy the AWS multiplayer backend using CDK. |
| `npm run infra:destroy` | Delete the multiplayer stack, including its stored results and logs. |

Node 22.14 prints an expected experimental notice for TypeScript stripping in unit/service tests. Playwright needs its Chromium runtime installed separately.

## Optional Supabase setup

Supabase provides single-player authentication and cloud history. Multiplayer uses separate server-issued guest credentials and does not require a Supabase account.

1. Create a Supabase project and enable Email and Anonymous sign-in.
2. Run [`supabase/schema.sql`](supabase/schema.sql) in its SQL editor.
3. Copy the example configuration:

   ```bash
   cp .env.example .env.local
   ```

4. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`, then restart Vite.

`VITE_` values are included in the browser bundle. Use the public anon key; keep service-role and AWS credentials out of frontend variables. Row-level security restricts session records to their owner.

Without Supabase configuration, guest progress stays in the browser. With it configured, sign in or choose **Continue as guest** to save progress. Browser guests and Supabase accounts have separate histories; signing in does not automatically transfer earlier guest records.

Locate and Blitz distinguish browser-only saves, synced records and pending uploads. Cloud failures retain pending sessions locally; history refresh retries uploads and merges records by stable ID. Storage failures are reported. Older prototype Blitz mirrors may appear duplicated because the original implementation assigned different local/cloud IDs; new records share one ID.

## AWS deployment

The CDK stack provisions the WebSocket API, three Lambda handlers, DynamoDB table/stream, Standard Step Functions workflow, CloudWatch logs/metrics/alarms, and a scheduling recovery queue. It deploys the **backend**; host the Vite `dist/` separately.

Deployment requires a configured AWS profile, a selected region, CDK bootstrap resources, and the frontend's allowed origin:

```bash
npm run infra:deploy -- -c allowedOrigins=https://YOUR_FRONTEND_HOST --outputs-file multiplayer-outputs.json
```

Set `VITE_MULTIPLAYER_WS_URL` to the stack's public `WebSocketUrl` output before building the frontend:

```bash
VITE_MULTIPLAYER_WS_URL=wss://YOUR_API_ID.execute-api.us-east-1.amazonaws.com/live npm run build
```

Production multiplayer requires this endpoint. Development defaults to the local WebSocket server. Supabase configuration remains optional and independent.

Follow the [complete deployment guide](docs/MULTIPLAYER.md#deploy-the-aws-backend) for account/bootstrap commands, origin configuration, optional API access logging, live verification, costs and teardown. Destroying this disposable MVP stack deletes its results table and logs; export anything you need first.

## Geography data and scope

The canonical catalog combines bundled `world-atlas` geometry, curated Locate metadata and extra capital names. Locate uses 150 clickable country targets; Browse and Blitz also include atlas territories and disputed regions. Some small countries are absent from the atlas, so these banks are not a list of every sovereign state.

Country statistics and descriptions in `public/data/` are static snapshots. Capital coordinates are bundled locally. Web fonts and flag images may require network access. The 3D renderer loads separately and falls back to 2D on rendering/loading failure.

## Project structure

```text
src/
  App.tsx                     Navigation, game hooks and map integration
  state/                      Exclusive navigation reducer
  multiplayer/                WebSocket client, reconnect recovery and match UI
  components/                 Maps, controls, dialogs and single-player panels
  hooks/                      Single-player gameplay, authentication and statistics
  data/                       Canonical map identities, capitals and Locate metadata
  lib/                        Single-player rules and local/cloud persistence
multiplayer/
  shared.ts                   Browser-safe command and snapshot protocol
  domain.ts                   Server rules, validation, scoring and snapshots
  service.ts                  Authoritative commands and revision-checked transitions
  memoryStore.ts              Reference transactional adapter for local development
  localServer.ts              Local WebSocket transport and round scheduler
  aws/                        DynamoDB adapter and Lambda handlers
infra/                        TypeScript AWS CDK app and stack
supabase/schema.sql           Single-player tables and ownership policies
tests/                        Regression, concurrency and infrastructure tests
e2e/                          Isolated two-player browser acceptance test
docs/MULTIPLAYER.md            Architecture, timing, deployment and operations guide
.github/workflows/ci.yml       DynamoDB Local, checks and browser tests
```

Source, lockfiles, tests and example configuration belong in Git. `.env` files, dependencies, build output, CDK assets, deployment outputs and browser-test reports are ignored.
