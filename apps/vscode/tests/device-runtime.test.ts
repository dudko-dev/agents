// The model on this device's runtime (`runtime.ts`): one download at a time, and a stopped one is
// never handed to the next ask (a rebuild during a download stops it and downloads again).
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { E5_MODEL, modelBytes } from '../src/index/device/catalog.ts'
import { createDeviceRuntime } from '../src/index/device/runtime.ts'

const consent = { model: E5_MODEL.id, bytes: modelBytes(E5_MODEL) }

/** A fetch that hangs until its request is aborted; every call recorded. */
const hangingFetch = () => {
  const calls: AbortSignal[] = []
  const fetch = (_url: string, init: RequestInit): Promise<Response> => {
    const signal = init.signal!
    calls.push(signal)
    return new Promise((_res, reject) => {
      if (signal.aborted) reject(signal.reason)
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    })
  }
  return { fetch, calls }
}

const until = async (cond: () => boolean) => {
  for (let i = 0; i < 200 && !cond(); i++) await new Promise((r) => setTimeout(r, 5))
  assert.ok(cond())
}

test('guard: a download stopped by a rebuild is not handed to the next one - that one starts its own', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'dudko-rt-'))
  try {
    const f = hangingFetch()
    const runtime = createDeviceRuntime({
      root,
      distDir: root,
      fetch: f.fetch,
      withProgress: (_title, work) => work(() => {}, new AbortController().signal),
    })
    const first = new AbortController()
    const one = runtime.download(consent, first.signal)
    await until(() => f.calls.length === 1)
    // The rebuild: the old one stopped, a new one asked for at once.
    first.abort()
    const second = new AbortController()
    const two = runtime.download(consent, second.signal)
    assert.equal(await one, false)
    // The second ask started a download of its own (not the stopped one's "no").
    await until(() => f.calls.length === 2)
    assert.equal(f.calls[1]!.aborted, false)
    second.abort()
    assert.equal(await two, false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('a second ask while one runs shares it (never two writers)', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'dudko-rt-'))
  try {
    const f = hangingFetch()
    const runtime = createDeviceRuntime({
      root,
      distDir: root,
      fetch: f.fetch,
      withProgress: (_title, work) => work(() => {}, new AbortController().signal),
    })
    const first = new AbortController()
    const one = runtime.download(consent, first.signal)
    const two = runtime.download(consent, new AbortController().signal)
    await until(() => f.calls.length === 1)
    await new Promise((r) => setTimeout(r, 30))
    assert.equal(f.calls.length, 1)
    first.abort()
    assert.equal(await one, false)
    assert.equal(await two, false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
