// The loader: which file it asks for, what it says when there is none, and that the packages for
// each system are what it names.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  AudioLoadError,
  FRAME_BYTES,
  TAP_FRAME_BYTES,
  TARGETS,
  audioProblemOf,
  loadAudio,
  packageOf,
  targetOf,
} from '../dist/index.js'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const binding = { AudioEngine: class {}, listDevices: () => [] }
const missing = Object.assign(new Error("Cannot find module '/secret/place'"), {
  code: 'MODULE_NOT_FOUND',
})
const codeOf = (run: () => unknown): string => {
  try {
    run()
  } catch (error) {
    assert.ok(error instanceof AudioLoadError)
    return error.code
  }
  return 'loaded'
}

test('a host that ships the binaries names their folder: only that file is asked for', () => {
  const asked: string[] = []
  const loaded = loadAudio({
    platform: 'darwin',
    arch: 'arm64',
    prebuildsDir: '/app/native',
    require: (id) => {
      asked.push(id)
      return binding
    },
  })
  assert.equal(loaded, binding)
  assert.deepEqual(asked, [path.join('/app/native', 'darwin-arm64', 'audio.node')])
})

test("without a folder: this checkout's build, then the system's own package", () => {
  const asked: string[] = []
  const loaded = loadAudio({
    platform: 'win32',
    arch: 'x64',
    require: (id) => {
      asked.push(id)
      if (!id.startsWith('@')) throw missing
      return binding
    },
  })
  assert.equal(loaded, binding)
  assert.deepEqual(asked, [
    path.join('..', 'prebuilds', 'win32-x64', 'audio.node'),
    '@dudko.dev/agent-audio-native-win32-x64',
  ])
})

test('what cannot be loaded is an error with a code, never a crash', () => {
  const fail = (error: unknown) => () => {
    throw error
  }
  assert.equal(
    codeOf(() => loadAudio({ platform: 'freebsd', arch: 'x64' })),
    'unsupported-target',
  )
  assert.equal(
    codeOf(() => loadAudio({ platform: 'linux', arch: 'ia32' })),
    'unsupported-target',
  )
  const on = { platform: 'linux', arch: 'x64' }
  assert.equal(
    codeOf(() => loadAudio({ ...on, require: fail(missing) })),
    'not-installed',
  )
  assert.equal(
    codeOf(() =>
      loadAudio({
        ...on,
        require: fail(new Error('libasound.so.2: cannot open shared object file')),
      }),
    ),
    'missing-system-library',
  )
  assert.equal(
    codeOf(() => loadAudio({ ...on, require: fail(new Error('bad')) })),
    'load-failed',
  )
  assert.equal(
    codeOf(() => loadAudio({ ...on, require: () => ({}) })),
    'invalid',
  )
  // A system without a binary is never asked for a file.
  let tried = false
  codeOf(() =>
    loadAudio({
      platform: 'sunos',
      arch: 'x64',
      require: () => {
        tried = true
        return binding
      },
    }),
  )
  assert.equal(tried, false)
  // The message names the system, never a path of this machine.
  try {
    loadAudio({ ...on, require: fail(missing) })
  } catch (error) {
    assert.doesNotMatch((error as Error).message, /secret/)
    assert.equal((error as AudioLoadError).target, 'linux-x64')
  }
})

test('the kind of a start that failed', () => {
  assert.deepEqual(audioProblemOf(new Error('permission-denied: not allowed')), {
    kind: 'permission-denied',
    detail: 'not allowed',
  })
  assert.equal(audioProblemOf(new Error('no-device: none')).kind, 'no-device')
  assert.equal(audioProblemOf(new Error('something-else: x')).kind, 'failed')
  assert.equal(audioProblemOf('boom').kind, 'failed')
  assert.equal(TAP_FRAME_BYTES, FRAME_BYTES * 3)
})

test('targets: each has its package, with the same version and its own system', () => {
  assert.equal(targetOf('darwin', 'arm64'), 'darwin-arm64')
  assert.equal(targetOf('linux', 'riscv64'), undefined)
  const main = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
  assert.deepEqual(readdirSync(path.join(root, 'npm')).sort(), [...TARGETS].sort())
  for (const target of TARGETS) {
    const pkg = JSON.parse(readFileSync(path.join(root, 'npm', target, 'package.json'), 'utf8'))
    assert.equal(pkg.name, packageOf(target))
    assert.equal(pkg.version, main.version, target)
    assert.equal(`${pkg.os[0]}-${pkg.cpu[0]}`, target)
    assert.equal(pkg.main, 'audio.node')
    assert.equal(pkg.license, 'MIT')
    assert.ok(pkg.files.includes('THIRD_PARTY_NOTICES.txt'))
  }
  // The crate's version is the package's.
  const cargo = readFileSync(path.join(root, 'Cargo.toml'), 'utf8')
  assert.equal(/^version = "([^"]+)"/m.exec(cargo)?.[1], main.version)
  // The optional packages are written in at publish time, not kept here: an install of this
  // repository must not ask the registry for packages that are made from it.
  assert.equal(main.optionalDependencies, undefined)
})

test('the binary built here, when there is one, loads and says what it has', (t) => {
  const target = targetOf()
  if (!target || !existsSync(path.join(root, 'prebuilds', target, 'audio.node'))) {
    t.skip('no binary built for this machine (node tools/prebuild.mjs)')
    return
  }
  const audio = loadAudio()
  assert.equal(typeof audio.AudioEngine, 'function')
  // A machine without a sound card: a list or an error in words, never a crash.
  try {
    assert.ok(Array.isArray(audio.listDevices()))
  } catch (error) {
    assert.ok(error instanceof Error)
  }
})
