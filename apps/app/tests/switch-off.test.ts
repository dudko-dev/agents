// A build without `APP_STORAGE_SWITCH=on` - the released one - holds nothing of the storage switch
// (`vite.config.ts`): no page of it moves, raises or reloads anything.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { MOVE_LOCK } from '@dudko.dev/agent-store-indexeddb/move'

const app = join(import.meta.dirname, '..')

/**
 * What only the switch says: its locks, what it asks of the service worker, its first screen. Not
 * `which-build`: every build answers that question (`switch/which-build.ts`), none without the
 * switch asks it.
 */
const MARKS = [
  'agent-app-old-data',
  'agent-app-answer',
  'reload-shut-out',
  'storage-stay',
  MOVE_LOCK,
  'Moving your data to the new storage',
]

const scripts = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return scripts(path)
    return /\.m?js$/.test(name) ? [path] : []
  })

const textOf = (paths: string[]) => paths.map((path) => readFileSync(path, 'utf8')).join('\n')

test('every mark is one the sources of the switch have, so that its absence says something', () => {
  const sources = [
    join(app, 'src', 'switch'),
    join(app, 'src', 'pwa'),
    join(app, '..', '..', 'packages', 'agent-store-indexeddb', 'src', 'move'),
  ].flatMap((dir) =>
    readdirSync(dir, { recursive: true, encoding: 'utf8' })
      .filter((name) => /\.tsx?$/.test(name))
      .map((name) => join(dir, name)),
  )
  const all = textOf(sources)
  for (const mark of MARKS) assert.ok(all.includes(mark), mark)
})

test('the released build holds none of them', (t) => {
  const dist = join(app, 'dist')
  if (!existsSync(dist)) {
    assert.ok(!process.env.CI, 'no build to look at: the test target builds first')
    return t.skip('no build here')
  }
  if (process.env.APP_STORAGE_SWITCH === 'on') return t.skip('a build with the switch')
  const files = scripts(dist)
  assert.ok(files.length > 10, `only ${files.length} scripts`)
  for (const path of files) {
    const text = readFileSync(path, 'utf8')
    for (const mark of MARKS) assert.ok(!text.includes(mark), `${path}: ${mark}`)
  }
  // The page answers; the worker, which would ask, does not know the question.
  assert.ok(textOf(files).includes('which-build'), 'the page does not answer the worker')
  assert.ok(!readFileSync(join(dist, 'sw.js'), 'utf8').includes('which-build'), 'sw.js asks')
})
