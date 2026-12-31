import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

if (Number(process.versions.node.split('.')[0]) < 24) {
  console.error('Chat-Wiki local demo requires Node.js 24 or newer.')
  process.exit(1)
}

const require = createRequire(import.meta.url)
const child = spawn(process.execPath, [
  require.resolve('next/dist/bin/next'), 'dev', '--hostname', '127.0.0.1', '--port', '7337',
], {
  cwd: fileURLToPath(new URL('..', import.meta.url)),
  env: {
    ...process.env,
    NODE_ENV: 'development',
    NEXT_PUBLIC_CHAT_WIKI_LOCAL_DEMO: '1',
    NEXT_TELEMETRY_DISABLED: '1',
  },
  stdio: 'inherit',
})
child.on('error', (error) => {
  console.error(error.message)
  process.exitCode = 1
})
child.on('exit', (code) => {
  process.exitCode = code ?? 0
})
