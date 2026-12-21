// The generated schema (src/args-schema.gen.ts) is what the contract's two documents say today.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

test('args-schema.gen.ts is current (run `pnpm run schema` after a change to spec/)', () => {
  const script = fileURLToPath(new URL('../scripts/generate-schema.ts', import.meta.url))
  const r = spawnSync(
    process.execPath,
    ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', script, '--check'],
    { encoding: 'utf8' },
  )
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /is current/)
})
