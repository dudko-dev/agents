// node --test .github/scripts/release-source.test.mjs
// Real git repositories in a temporary directory: the published state tagged as release.yml tags
// it, then the changes a dependant could be built on, and the plan job's own checkout (one commit,
// no tags) fetching the tag it needs.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { sourceCurrent } from './release-source.mjs'

const root = mkdtempSync(join(tmpdir(), 'release-source-'))
after(() => rmSync(root, { recursive: true, force: true }))

const git = (cwd, ...args) =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'test',
      GIT_AUTHOR_EMAIL: 'test@example.invalid',
      GIT_COMMITTER_NAME: 'test',
      GIT_COMMITTER_EMAIL: 'test@example.invalid',
      GIT_CONFIG_NOSYSTEM: '1',
      HOME: root,
    },
  })
const put = (repo, path, text) => {
  mkdirSync(dirname(join(repo, path)), { recursive: true })
  writeFileSync(join(repo, path), text)
}
let n = 0
/** A repository whose `packages/ui` was published as 0.0.1 (tagged `ui-v0.0.1`), then `change`. */
const repo = (change = () => {}) => {
  const dir = join(root, `r${(n += 1)}`)
  mkdirSync(dir)
  git(dir, 'init', '--quiet', '--initial-branch=main')
  put(dir, 'packages/ui/src/index.ts', 'export const a = 1\n')
  put(dir, 'packages/ui/tsup.config.ts', 'export default {}\n')
  put(dir, 'packages/ui/README.md', '# ui\n')
  put(dir, 'packages/react/src/index.ts', 'export const r = 1\n')
  git(dir, 'add', '-A')
  git(dir, 'commit', '--quiet', '-m', 'release: ui 0.0.1')
  git(dir, 'tag', 'ui-v0.0.1')
  change(dir)
  git(dir, 'add', '-A')
  git(dir, 'commit', '--quiet', '--allow-empty', '-m', 'later')
  return dir
}

test('nothing it is built from changed since the tag: current', () => {
  assert.equal(sourceCurrent({ cwd: repo(), dir: 'ui', version: '0.0.1', fetch: false }), true)
})

test('only its README or another package changed: still current', () => {
  const dir = repo((d) => {
    put(d, 'packages/ui/README.md', '# ui\n\nMore words.\n')
    put(d, 'packages/react/src/index.ts', 'export const r = 2\n')
  })
  assert.equal(sourceCurrent({ cwd: dir, dir: 'ui', version: '0.0.1', fetch: false }), true)
})

test('guard: a change to its src since the tag is a reason to wait', () => {
  // What happened: three exports added to the ui package after 0.0.1, the version left as it was.
  const dir = repo((d) =>
    put(d, 'packages/ui/src/index.ts', 'export const a = 1\nexport const b = 2\n'),
  )
  const r = sourceCurrent({ cwd: dir, dir: 'ui', version: '0.0.1', fetch: false })
  assert.equal(typeof r, 'string')
  assert.match(r, /changed since ui-v0\.0\.1/)
})

test('guard: a new file in its src, or a change to its build config, is a reason too', () => {
  const added = repo((d) => put(d, 'packages/ui/src/controller.ts', 'export const c = 1\n'))
  assert.notEqual(sourceCurrent({ cwd: added, dir: 'ui', version: '0.0.1', fetch: false }), true)
  const built = repo((d) =>
    put(d, 'packages/ui/tsup.config.ts', 'export default { minify: true }\n'),
  )
  assert.notEqual(sourceCurrent({ cwd: built, dir: 'ui', version: '0.0.1', fetch: false }), true)
})

test('guard: no tag for that version is a reason, never a pass', () => {
  const r = sourceCurrent({ cwd: repo(), dir: 'ui', version: '0.0.2', fetch: false })
  assert.match(String(r), /no release tag ui-v0\.0\.2/)
})

test("the plan job's checkout (one commit, no tags) fetches the one tag it needs", () => {
  const origin = repo((d) =>
    put(d, 'packages/ui/src/index.ts', 'export const a = 1\nexport const b = 2\n'),
  )
  const clone = join(root, `clone${(n += 1)}`)
  git(root, 'clone', '--quiet', '--depth=1', '--no-tags', pathToFileURL(origin).href, clone)
  assert.equal(git(clone, 'tag', '--list').trim(), '')
  const r = sourceCurrent({ cwd: clone, dir: 'ui', version: '0.0.1' })
  assert.match(String(r), /changed since ui-v0\.0\.1/)
  assert.equal(git(clone, 'tag', '--list').trim(), 'ui-v0.0.1')

  const same = repo()
  const clean = join(root, `clone${(n += 1)}`)
  git(root, 'clone', '--quiet', '--depth=1', '--no-tags', pathToFileURL(same).href, clean)
  assert.equal(sourceCurrent({ cwd: clean, dir: 'ui', version: '0.0.1' }), true)
  // A version the origin never tagged: fetched for, not found, a reason.
  assert.match(String(sourceCurrent({ cwd: clean, dir: 'ui', version: '0.0.9' })), /no release tag/)
})
