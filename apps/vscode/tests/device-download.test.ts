// The model on this device: its download and its check (`src/index/device/download.ts`) - a
// SECURITY BOUNDARY (what lands on the person's disk and is run). Each guard has a test here and a
// mutation check (flip it, see the test fail): the consent (model AND size) before any request, the
// address of every file before the first, every redirect hop on Hugging Face over https, exactly the
// listed size and the pinned hash, nothing half-kept, a kept file checked again before use (one
// that is not exactly what was pinned is deleted).
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import {
  E5_MODEL,
  modelBytes,
  modelFileUrl,
  type DeviceModel,
} from '../src/index/device/catalog.ts'
import {
  DownloadRefused,
  consentHolds,
  downloadModel,
  isModelFileUrl,
  landedOnHub,
  modelDir,
  modelSizesHold,
  removeModel,
  verifyModel,
  type FetchLike,
} from '../src/index/device/download.ts'
import { tempDir } from './helpers/fs-host.ts'

const sha = (s: string) => createHash('sha256').update(s).digest('hex')
const CONTENT: Record<string, string> = {
  'config.json': '{"hidden_size":384}',
  'onnx/model.onnx': 'weights-weights-weights',
}
const tiny = (o: Partial<DeviceModel> = {}): DeviceModel => ({
  id: 'tiny',
  label: 'tiny',
  repo: 'Owner/tiny-model',
  revision: 'a'.repeat(40),
  license: 'MIT',
  licenseUrl: 'https://huggingface.co/Owner/tiny-model',
  files: Object.entries(CONTENT).map(([p, c]) => ({
    path: p,
    bytes: Buffer.byteLength(c),
    sha256: sha(c),
  })),
  ...o,
})
const yes = (m: DeviceModel) => ({ model: m.id, bytes: modelBytes(m) })

/** Hugging Face as a fake: a 302 to its CDN, then the bytes (or what a test puts there). */
const hub = (
  o: {
    body?: (p: string) => string
    redirect?: (url: string) => string | undefined
    landedAt?: string
  } = {},
) => {
  const calls: string[] = []
  const fetch: FetchLike = async (url) => {
    calls.push(url)
    const u = new URL(url)
    if (u.hostname === 'huggingface.co') {
      const to = o.redirect ? o.redirect(url) : `https://cdn-lfs.hf.co${u.pathname}`
      if (to) return new Response(null, { status: 302, headers: { location: to } })
    }
    const p = u.pathname.split('/resolve/')[1]!.split('/').slice(1).join('/')
    const res = new Response(o.body ? o.body(p) : CONTENT[p]!, { status: 200 })
    if (o.landedAt) Object.defineProperty(res, 'url', { value: o.landedAt })
    return res
  }
  return { fetch, calls }
}

const run = async (m: DeviceModel, fetch: FetchLike, ...given: unknown[]) => {
  const consent = given.length ? given[0] : yes(m)
  const root = await tempDir('vscode-dev-')
  const err = await downloadModel(m, {
    root,
    consent: consent as never,
    fetch,
    signal: new AbortController().signal,
  }).then(
    () => undefined,
    (e: unknown) => e,
  )
  return { root, err }
}

const reasonOf = (err: unknown) => (err instanceof DownloadRefused ? err.reason : String(err))

/** Every file under a folder (to see that nothing - not even a `.part` - was left). */
const filesUnder = async (dir: string): Promise<string[]> => {
  if (!existsSync(dir)) return []
  const out: string[] = []
  for (const e of await readdir(dir, { withFileTypes: true, recursive: true }))
    if (e.isFile()) out.push(e.name)
  return out
}

test('downloads every file, checked, under <root>/<owner>/<name>/<revision>/', async () => {
  const m = tiny()
  const h = hub()
  const { root, err } = await run(m, h.fetch)
  assert.equal(err, undefined)
  assert.equal(
    await readFile(path.join(modelDir(root, m), 'onnx', 'model.onnx'), 'utf8'),
    CONTENT['onnx/model.onnx'],
  )
  assert.equal(await verifyModel(root, m), true)
  // Each file: the pinned address, then its CDN hop.
  assert.deepEqual(
    h.calls.filter((u) => u.startsWith('https://huggingface.co/')),
    [modelFileUrl(m, 'config.json'), modelFileUrl(m, 'onnx/model.onnx')],
  )
  // Again: nothing requested, every file is kept and checked.
  const again = hub()
  await downloadModel(m, {
    root,
    consent: yes(m),
    fetch: again.fetch,
    signal: new AbortController().signal,
  })
  assert.equal(again.calls.length, 0)
})

test('guard: no request without the consent to THIS model at THIS size', async () => {
  const m = tiny()
  for (const consent of [
    undefined,
    { model: 'other', bytes: modelBytes(m) },
    { model: m.id, bytes: modelBytes(m) - 1 },
    { model: m.id },
  ]) {
    const h = hub()
    const { root, err } = await run(m, h.fetch, consent)
    assert.equal(reasonOf(err), 'consent')
    assert.equal(h.calls.length, 0)
    assert.deepEqual(await filesUnder(root), [])
  }
  assert.equal(consentHolds(m, yes(m)), true)
  assert.equal(consentHolds(E5_MODEL, { model: E5_MODEL.id, bytes: 135_392_016 }), true)
})

test('guard: every address checked before the first request', async () => {
  const bad: DeviceModel[] = [
    tiny({ revision: 'main' }),
    tiny({ repo: 'Owner/../evil' }),
    tiny({ repo: 'evil.com/x/y' }),
    tiny({ files: [{ path: '../escape.json', bytes: 1, sha256: sha('x') }] }),
    tiny({ files: [{ path: 'onnx/./m.onnx', bytes: 1, sha256: sha('x') }] }),
    tiny({ files: [{ path: 'a.json?x=1', bytes: 1, sha256: sha('x') }] }),
    // A bad file AFTER a good one: still nothing requested.
    tiny({
      files: [
        { path: 'config.json', bytes: 1, sha256: sha('x') },
        { path: '..', bytes: 1, sha256: sha('x') },
      ],
    }),
  ]
  for (const m of bad) {
    const h = hub()
    const { err } = await run(m, h.fetch)
    assert.ok(
      reasonOf(err) === 'address',
      `${m.repo} ${m.revision} ${m.files.map((f) => f.path)}: ${reasonOf(err)}`,
    )
    assert.equal(h.calls.length, 0)
  }
  const m = tiny()
  assert.equal(isModelFileUrl(m, modelFileUrl(m, 'config.json')), true)
  assert.equal(isModelFileUrl(m, `${modelFileUrl(m, 'config.json')}?download=1`), false)
  assert.equal(isModelFileUrl(m, modelFileUrl(m, 'config.json').replace('https:', 'http:')), false)
  assert.equal(isModelFileUrl(m, modelFileUrl(m, 'other.json')), false)
  assert.equal(
    isModelFileUrl(
      m,
      modelFileUrl(m, 'config.json').replace('huggingface.co', 'huggingface.co:444'),
    ),
    false,
  )
})

test('guard: every redirect hop on Hugging Face or its CDN, over https', async () => {
  for (const to of [
    'https://evil.example.com/x',
    'http://cdn-lfs.hf.co/x',
    'https://hf.co.evil.com/x',
    'https://user:pw@cdn-lfs.hf.co/x',
    'https://cdn-lfs.hf.co:8443/x',
  ]) {
    const h = hub({ redirect: () => to })
    const { root, err } = await run(tiny(), h.fetch)
    assert.equal(reasonOf(err), 'landed', to)
    // The refused hop was never requested.
    assert.ok(!h.calls.includes(to), to)
    assert.deepEqual(await filesUnder(root), [])
  }
  // A hop through the hub to another hub host is fine; a relative one stays on the hub.
  const rel = hub({
    redirect: (u) => (u.includes('/api/') ? undefined : `/api${new URL(u).pathname}`),
  })
  assert.equal((await run(tiny(), rel.fetch)).err, undefined)
  // A fetch that followed a redirect itself is judged by where it landed.
  const landed = hub({ redirect: () => undefined, landedAt: 'https://evil.example.com/f' })
  assert.equal(reasonOf((await run(tiny(), landed.fetch)).err), 'landed')
  // Endless redirects end.
  const loop = hub({ redirect: (u) => u })
  assert.equal(reasonOf((await run(tiny(), loop.fetch)).err), 'redirects')
  assert.equal(landedOnHub('https://huggingface.co/x'), true)
  assert.equal(landedOnHub('https://cas-bridge.xethub.hf.co/x'), true)
  assert.equal(landedOnHub('https://nothf.co/x'), false)
})

test('guard: exactly the listed size and the pinned hash - else nothing kept', async () => {
  const cases: [string, (p: string) => string][] = [
    ['size', (p) => CONTENT[p]! + 'more'],
    ['size', (p) => CONTENT[p]!.slice(1)],
    ['hash', (p) => CONTENT[p]!.replace(/.$/, '!')],
  ]
  for (const [reason, body] of cases) {
    const { root, err } = await run(tiny(), hub({ body }).fetch)
    assert.equal(reasonOf(err), reason)
    assert.deepEqual(await filesUnder(root), [], 'no file, no .part')
  }
  // A status other than 200 is refused too.
  const status: FetchLike = async (url) =>
    new URL(url).hostname === 'huggingface.co'
      ? new Response(null, { status: 302, headers: { location: 'https://cdn-lfs.hf.co/x' } })
      : new Response('nope', { status: 403 })
  assert.equal(reasonOf((await run(tiny(), status)).err), 'status')
})

test('guard: an answer longer than listed is cut off at once, not read to its end', async () => {
  let pulled = 0
  const endless: FetchLike = async () =>
    new Response(
      new ReadableStream<Uint8Array>({
        pull(c) {
          pulled += 1024
          if (pulled > 10 * 1024 * 1024) c.close()
          else c.enqueue(new Uint8Array(1024))
        },
      }),
      { status: 200 },
    )
  const { root, err } = await run(tiny(), endless)
  assert.equal(reasonOf(err), 'size')
  assert.ok(pulled < 64 * 1024, `read ${pulled} bytes`)
  assert.deepEqual(await filesUnder(root), [])
})

test('guard: Stop leaves nothing half-kept', async () => {
  const m = tiny()
  const root = await tempDir('vscode-dev-')
  const ctrl = new AbortController()
  const fetch: FetchLike = async () => {
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new TextEncoder().encode('{"hid'))
        ctrl.abort()
        c.error(new DOMException('Aborted', 'AbortError'))
      },
    })
    return new Response(body, { status: 200 })
  }
  await assert.rejects(downloadModel(m, { root, consent: yes(m), fetch, signal: ctrl.signal }))
  assert.deepEqual(await filesUnder(root), [])
})

test('guard: a kept file is checked before use - changed or cut, it is deleted and refused', async () => {
  const m = tiny()
  const { root } = await run(m, hub().fetch)
  const file = path.join(modelDir(root, m), 'onnx', 'model.onnx')
  // Same size, other bytes: only the hash sees it.
  await writeFile(file, CONTENT['onnx/model.onnx']!.replace('w', 'W'))
  assert.equal(await verifyModel(root, m), false)
  assert.equal(existsSync(file), false)
  // Cut short.
  await run(m, hub().fetch).then(() => undefined)
  const { root: r2 } = await run(m, hub().fetch)
  const f2 = path.join(modelDir(r2, m), 'config.json')
  await writeFile(f2, '{}')
  assert.equal(await verifyModel(r2, m), false)
  assert.equal(existsSync(f2), false)
  // Missing: not kept, nothing thrown.
  assert.equal(await verifyModel(await tempDir('vscode-dev-'), m), false)
})

test('another revision of the model is cleared by a new download', async () => {
  const m = tiny()
  const root = await tempDir('vscode-dev-')
  const old = path.join(root, 'Owner', 'tiny-model', 'b'.repeat(40))
  await mkdir(old, { recursive: true })
  await writeFile(path.join(old, 'config.json'), 'old')
  await downloadModel(m, {
    root,
    consent: yes(m),
    fetch: hub().fetch,
    signal: new AbortController().signal,
  })
  assert.equal(existsSync(old), false)
  assert.equal(await verifyModel(root, m), true)
})

test('guard: a download that stalls is refused, nothing kept', { timeout: 5000 }, async () => {
  const m = tiny()
  const root = await tempDir('vscode-dev-')
  const silent: FetchLike = async () =>
    new Response(new ReadableStream<Uint8Array>({ pull: () => new Promise(() => {}) }), {
      status: 200,
    })
  const err = await downloadModel(m, {
    root,
    consent: yes(m),
    fetch: silent,
    signal: new AbortController().signal,
    stallMs: 30,
  }).catch((e: unknown) => e)
  assert.equal(reasonOf(err), 'stalled')
  assert.deepEqual(await filesUnder(root), [])
})

test('a part left by a crash is replaced, never appended to', async () => {
  const m = tiny()
  const root = await tempDir('vscode-dev-')
  const dir = modelDir(root, m)
  await mkdir(dir, { recursive: true })
  await writeFile(path.join(dir, 'config.json.part'), 'junk from before')
  await downloadModel(m, {
    root,
    consent: yes(m),
    fetch: hub().fetch,
    signal: new AbortController().signal,
  })
  assert.equal(await verifyModel(root, m), true)
})

test('the cheap check before a start: sizes only; a file of another size deleted; remove deletes all', async () => {
  const m = tiny()
  const { root } = await run(m, hub().fetch)
  assert.equal(await modelSizesHold(root, m), true)
  const file = path.join(modelDir(root, m), 'config.json')
  await writeFile(file, '{}')
  assert.equal(await modelSizesHold(root, m), false)
  assert.equal(existsSync(file), false)
  assert.equal(await modelSizesHold(await tempDir('vscode-dev-'), m), false)
  await removeModel(root, m)
  assert.equal(existsSync(path.join(root, 'Owner', 'tiny-model')), false)
})
