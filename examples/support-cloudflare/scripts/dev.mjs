// `pnpm dev`: the Worker and the demo page under `wrangler dev`, local only (no account, no
// deploy): the knowledge file generated, the local config (no AI binding), the page's scripts
// copied in, secrets from .dev.vars.
// The page: http://localhost:8787/ (localhost, not 127.0.0.1: the __Host- cookie needs a secure
// context, which a browser grants localhost).
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { writeKnowledge } from './knowledge.mjs'
import { writeLocalConfig } from './local-config.mjs'
import { vendor } from './vendor.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
writeKnowledge() // not committed: generated here as before a build
vendor()
const config = writeLocalConfig()
const wrangler = join(root, 'node_modules', '.bin', 'wrangler')
const child = spawn(
  wrangler,
  ['dev', '--config', config, '--assets', 'public', ...process.argv.slice(2)],
  { cwd: root, stdio: 'inherit', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } },
)
child.on('exit', (code) => process.exit(code ?? 0))
