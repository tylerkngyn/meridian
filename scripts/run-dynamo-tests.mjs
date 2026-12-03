import { spawnSync } from 'node:child_process'
const result = spawnSync(process.execPath, ['--experimental-strip-types', '--test', 'tests/multiplayer-dynamo.test.ts'], {
  stdio: 'inherit',
  env: { ...process.env, DYNAMODB_ENDPOINT: process.env.DYNAMODB_ENDPOINT ?? 'http://127.0.0.1:8000' },
})
process.exit(result.status ?? 1)
