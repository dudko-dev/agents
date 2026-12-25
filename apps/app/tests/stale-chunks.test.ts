// The reload for a chunk that is gone (src/stale-chunks.ts): only where the server has another
// version of the app - never for want of a network, and never twice. With a real service worker
// and no network: e2e-switch/offline.spec.ts.
import assert from 'node:assert/strict'
import { afterEach, describe, test } from 'node:test'
import { strategyFor } from '../src/pwa/sw-core.ts'
import { reloadOnStaleChunks } from '../src/stale-chunks.ts'

const ENTRY = '/app/assets/index-old.js'
const page = (entry: string) => `<script type="module" crossorigin src="${entry}"></script>`
const deployed = async () => new Response(page('/app/assets/index-new.js'))
const same = async () => new Response(page(ENTRY))
const offline = async () => {
  throw new TypeError('Failed to fetch')
}

const GLOBALS = ['window', 'document', 'sessionStorage', 'fetch']
const before = GLOBALS.map((name) => Object.getOwnPropertyDescriptor(globalThis, name))
const set = (name: string, value: unknown) =>
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
afterEach(() => {
  GLOBALS.forEach((name, i) => {
    delete (globalThis as Record<string, unknown>)[name]
    if (before[i]) Object.defineProperty(globalThis, name, before[i])
  })
})

/** A page of this tab: what its failed imports lead to. `stored` outlives a reload. */
const open = (server: () => Promise<Response>, stored = new Map<string, string>()) => {
  const state = { server, reloads: 0, asked: [] as [string, RequestInit | undefined][] }
  const window = Object.assign(new EventTarget(), { location: { reload: () => state.reloads++ } })
  set('window', window)
  set('document', { querySelector: () => ({ getAttribute: () => ENTRY }) })
  set('sessionStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
  })
  set('fetch', async (url: string, init?: RequestInit) => {
    state.asked.push([url, init])
    return state.server()
  })
  reloadOnStaleChunks('/app/')
  /** A lazy import fails, and what follows from it has happened. */
  const fail = async () => {
    const event = new Event('vite:preloadError', { cancelable: true })
    window.dispatchEvent(event)
    await new Promise((done) => setTimeout(done, 20))
    return event
  }
  return { state, fail }
}

describe('a lazy import that failed', () => {
  test('the chunk is gone with a deploy: the page is loaded again, once per session', async () => {
    const stored = new Map<string, string>()
    const first = open(deployed, stored)
    await first.fail()
    assert.equal(first.state.reloads, 1)
    await first.fail()
    assert.equal(first.state.reloads, 1)
    const next = open(deployed, stored)
    await next.fail()
    assert.equal(next.state.reloads, 0)
  })

  test('no network: no reload, and the one reload is kept for a deploy', async () => {
    const { state, fail } = open(offline)
    await fail()
    await fail()
    assert.equal(state.reloads, 0)
    state.server = deployed
    await fail()
    assert.equal(state.reloads, 1)
  })

  test('the server has this very version: no reload', async () => {
    const { state, fail } = open(same)
    await fail()
    assert.equal(state.reloads, 0)
  })

  test("an answer that is not the app's page says nothing: no reload", async () => {
    for (const server of [
      async () => new Response(page('/app/assets/index-new.js'), { status: 503 }),
      async () => new Response('<h1>Sign in to this network</h1>'),
    ]) {
      const { state, fail } = open(server)
      await fail()
      assert.equal(state.reloads, 0)
    }
  })

  test('the error stays with the import that failed', async () => {
    const { fail } = open(deployed)
    assert.equal((await fail()).defaultPrevented, false)
  })

  test('the question goes to the network: past every cache, and the worker keeps no answer for it', async () => {
    const { state, fail } = open(same)
    await fail()
    const [url, init] = state.asked[0]!
    assert.equal(url, '/app/?deployed')
    assert.equal(init?.cache, 'no-store')
    const origin = 'https://agent.dudko.dev'
    assert.equal(strategyFor(new URL(url, origin), 'GET', origin, '/app/', 'cors'), 'network-first')
  })
})
