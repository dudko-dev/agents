// The web app's build holds the storage switch (`vite.config.ts`); one that keeps it off holds
// nothing of it: no page of such a build moves, raises or reloads anything. The other builds that
// keep it off are checked where they are built: the extension's in apps/chrome/tests.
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

const off = process.env.APP_STORAGE_SWITCH === 'off'

test(`the web app's build ${off ? 'asked to be without the switch holds none' : 'holds every one'} of them`, (t) => {
  const dist = join(app, 'dist')
  if (!existsSync(dist)) {
    assert.ok(!process.env.CI, 'no build to look at: the test target builds first')
    return t.skip('no build here')
  }
  const files = scripts(dist)
  assert.ok(files.length > 10, `only ${files.length} scripts`)
  const all = textOf(files)
  if (off)
    for (const path of files) {
      const text = readFileSync(path, 'utf8')
      for (const mark of MARKS) assert.ok(!text.includes(mark), `${path}: ${mark}`)
    }
  else for (const mark of MARKS) assert.ok(all.includes(mark), `not in the build: ${mark}`)
  // The page answers either way; only the worker of a build with the switch asks.
  assert.ok(all.includes('which-build'), 'the page does not answer the worker')
  assert.equal(readFileSync(join(dist, 'sw.js'), 'utf8').includes('which-build'), !off)
})
