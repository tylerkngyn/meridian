import { createServer } from 'vite'
import { createLocalServer } from '../multiplayer/localServer.ts'

const multiplayer = await createLocalServer()
const vite = await createServer({ server: { host: '127.0.0.1' } })
try {
  await vite.listen()
  vite.printUrls()
} catch (error) {
  await multiplayer.close()
  throw error
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void Promise.all([multiplayer.close(), vite.close()]).then(() => process.exit(0))
  })
}
