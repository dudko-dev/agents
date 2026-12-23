// The versions the move works from, held against the sources that decide them. `PREVIOUS_VERSIONS`
// (what the previous release leaves its databases at) and `OLD_DATABASES` (what the move opens them
// at: one more, which shuts the previous release out with a `VersionError`) are numbers written in
// `plan.ts`; the numbers that really are in the code - the core's and the chat history's
// `DB_VERSION`, the app's own `indexedDB.open(name, n)` - are somewhere else. A version bumped in
// one place and not the other is not found by anything until a person's data is moved at the wrong
// version, so this reads the real constants out of the sources and compares.
//
// The same test holds the build of the two test bundles (`scripts/build-pages.mjs`) to the same
// numbers: `__old` is the previous release, `__next` the one that switches.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { OLD_DATABASES, PREVIOUS_VERSIONS } from '../src/move/plan.ts'

const here = dirname(fileURLToPath(import.meta.url))
const repo = join(here, '..', '..', '..')
const read = (...path: string[]): string => readFileSync(join(repo, ...path), 'utf8')

/** The one number a pattern with one capture finds in a file - and it must find exactly one. */
const number = (file: string, pattern: RegExp, what: string): number => {
  const found = [...read(file).matchAll(new RegExp(pattern.source, 'g'))]
  assert.equal(found.length, 1, `${what}: ${found.length} matches of ${pattern} in ${file}`)
  return Number(found[0]![1])
}

/**
 * The version each database is opened at by the code of THIS checkout: the core's (four databases:
 * `agent-app`, `-files`, `-lessons`, `-skills) and the chat history's default constants - unless
 * the app passes its own (`DB_VERSIONS` in `apps/app/src/storage.ts`: the option of the openers) -
 * and the app's own databases, opened with a number written at the open.
 */
const opened = (): Record<keyof typeof PREVIOUS_VERSIONS, number> => {
  const core = number('packages/agent-web/src/storage/db.ts', /const DB_VERSION = (\d+)/, 'core')
  const chats = number(
    'packages/agent-web-ui/src/chat-history.ts',
    /const DB_VERSION = (\d+)/,
    'chat history',
  )
  // The app's option (absent until the app switch): a version of its own for the core's databases
  // and for the chat history.
  const storage = read('apps', 'app', 'src', 'storage.ts')
  const block = /export const DB_VERSIONS\s*=\s*\{([^}]*)\}/.exec(storage)?.[1]
  const asked = (key: string): number | undefined => {
    const m = block === undefined ? null : new RegExp(`\\b${key}:\\s*(\\d+)`).exec(block)
    return m === null ? undefined : Number(m[1])
  }
  const coreAt = asked('core') ?? core
  const chatsAt = asked('chats') ?? chats
  // The app's own openers take their number from one place (`OPEN_AT`), each of them once: through
  // `openVersion`, which is that number, or one above it where a start of a build with the storage
  // switch found the database raised by the move.
  assert.match(
    read('apps', 'app', 'src', 'state', 'versions.ts'),
    /return raised\.has\(name\) \? known \+ 1 : known/,
  )
  const openAt = /export const OPEN_AT\s*=\s*Object\.freeze\(\{([^}]*)\}\)/.exec(storage)?.[1] ?? ''
  const own = (key: string, file: string, use: RegExp): number => {
    const uses = [...read(file).matchAll(new RegExp(use.source, 'g'))]
    assert.equal(uses.length, 1, `${key}: ${uses.length} matches of ${use} in ${file}`)
    const at = new RegExp(`\\b${key}:\\s*(\\d+)`).exec(openAt)
    assert.ok(at, `${key}: no number in OPEN_AT`)
    return Number(at[1])
  }
  return {
    'agent-app': coreAt,
    'agent-app-files': coreAt,
    'agent-app-lessons': coreAt,
    'agent-app-skills': coreAt,
    'agent-app-chats': chatsAt,
    'agent-app-models': own(
      'models',
      'apps/app/src/state/models-db.ts',
      /indexedDB\.open\(DB, openVersion\(STORAGE\.models\)\)/,
    ),
    'agent-app-memory': own(
      'memory',
      'apps/app/src/memory/store.ts',
      /indexedDB\.open\(DB, openVersion\(STORAGE\.memory\)\)/,
    ),
    'agent-app-voices': own(
      'voices',
      'apps/app/src/voice-clone/clips.ts',
      /indexedDB\.open\(STORAGE\.voices, openVersion\(STORAGE\.voices\)\)/,
    ),
    'agent-app-knowledge': own(
      'knowledge',
      'apps/app/src/knowledge/db.ts',
      /version: \(\) => number = \(\) => OPEN_AT\.knowledge/,
    ),
  }
}

test('every database is opened at the version the move expects: before the switch, or after it, never between', () => {
  const now = opened()
  const names = Object.keys(PREVIOUS_VERSIONS) as (keyof typeof PREVIOUS_VERSIONS)[]
  const before = names.every((n) => now[n] === PREVIOUS_VERSIONS[n])
  const after = names.every((n) => now[n] === OLD_DATABASES[n])
  assert.ok(
    before || after,
    `the code opens ${JSON.stringify(now)}: not the previous release's ` +
      `${JSON.stringify(PREVIOUS_VERSIONS)} and not the next one's ${JSON.stringify(OLD_DATABASES)}`,
  )
})

test('the move opens each old database one version above what the previous release leaves', () => {
  assert.deepEqual(Object.keys(OLD_DATABASES).sort(), Object.keys(PREVIOUS_VERSIONS).sort())
  for (const [name, previous] of Object.entries(PREVIOUS_VERSIONS)) {
    assert.equal(
      OLD_DATABASES[name as keyof typeof OLD_DATABASES],
      previous + 1,
      `${name}: a version other than one above the previous release's does not shut it out, or skips one`,
    )
  }
})

test('the defaults of the published packages are the previous release versions: the move\'s "before" holds for every other host', () => {
  // Third-party hosts open the core and the chat history at these; the app switch gives the app's
  // own number through the option (see `opened`), it does not move these.
  assert.equal(
    number('packages/agent-web/src/storage/db.ts', /const DB_VERSION = (\d+)/, 'core'),
    PREVIOUS_VERSIONS['agent-app'],
  )
  assert.equal(
    number('packages/agent-web-ui/src/chat-history.ts', /const DB_VERSION = (\d+)/, 'chat history'),
    PREVIOUS_VERSIONS['agent-app-chats'],
  )
})

test('the two test bundles are built at the previous release versions and the next ones', () => {
  const build = read('packages', 'agent-store-indexeddb', 'scripts', 'build-pages.mjs')
  const versionsOf = (global: string): Record<string, number> => {
    const m = new RegExp(`bundle\\('${global}', '[^']+', \\{([^}]*)\\}`).exec(build)
    assert.ok(m, `no bundle('${global}', ...) in build-pages.mjs`)
    return Object.fromEntries(
      [...m![1]!.matchAll(/(\w+):\s*(\d+)/g)].map((x) => [x[1]!, Number(x[2])]),
    )
  }
  const asBundle = (v: Record<keyof typeof PREVIOUS_VERSIONS, number>) => ({
    core: v['agent-app'],
    chats: v['agent-app-chats'],
    models: v['agent-app-models'],
    memory: v['agent-app-memory'],
    voices: v['agent-app-voices'],
    knowledge: v['agent-app-knowledge'],
  })
  assert.deepEqual(versionsOf('__old'), asBundle(PREVIOUS_VERSIONS))
  assert.deepEqual(versionsOf('__next'), asBundle(OLD_DATABASES))
  // The four core databases are one version: the bundle has one number for them.
  for (const n of [
    'agent-app',
    'agent-app-files',
    'agent-app-lessons',
    'agent-app-skills',
  ] as const) {
    assert.equal(PREVIOUS_VERSIONS[n], PREVIOUS_VERSIONS['agent-app'], n)
    assert.equal(OLD_DATABASES[n], OLD_DATABASES['agent-app'], n)
  }
})

// Where a browser cannot list its databases, the app's start asks the version of the core database
// alone (`apps/app/src/state/outdated.ts`): right only while the move raises that one first (it
// opens the databases in the order they are written in).
test('the move raises the core database first', () => {
  assert.equal(Object.keys(OLD_DATABASES)[0], 'agent-app')
  assert.match(
    read('apps', 'app', 'src', 'state', 'outdated.ts'),
    /indexedDB\.open\(STORAGE\.core\)/,
  )
})
