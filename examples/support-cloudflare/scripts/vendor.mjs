// The demo page's scripts, copied into public/vendor/ (gitignored) for `wrangler dev --assets`:
// the element's browser build (React and the chat inside) and the core's browser build, which the
// page's import map names. Both from this workspace's own builds (nx builds them first).
import { cpSync, mkdirSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(join(root, 'package.json'))
const dirOf = (pkg) => dirname(require.resolve(`${pkg}/package.json`))

export const vendor = () => {
  const out = join(root, 'public', 'vendor')
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  cpSync(join(dirOf('@dudko.dev/agent-web-element'), 'dist', 'browser'), join(out, 'element'), {
    recursive: true,
  })
  cpSync(join(dirOf('@dudko.dev/agent-web'), 'dist', 'agent-web.js'), join(out, 'agent-web.js'))
  return out
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(vendor())
