import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

// What goes to npm carries no source maps: no `.map` file anywhere in dist, and no built file
// that points at one (`sourceMappingURL`). They were about half of the package's unpacked size,
// and nothing reads them at run time.
const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)],
  )

test('dist has no source maps and no file points at one', () => {
  const all = files(dist)
  assert.ok(
    all.some((f) => /\.(js|cjs)$/.test(f)),
    'dist is built',
  )
  assert.deepEqual(
    all.filter((f) => f.endsWith('.map')),
    [],
  )
  assert.deepEqual(
    all.filter(
      (f) =>
        /\.(js|cjs|mjs|ts|cts|mts)$/.test(f) && /sourceMappingURL=/.test(readFileSync(f, 'utf8')),
    ),
    [],
  )
})
