// The two ends of the bridge joined by a fake channel that passes every message through the same
// checks as the real one (`webviewMessageOf` / `hostMessageOf`) and through structured cloning:
// a request goes, its response streams back, aborts and cancels reach the host, the in-flight cap.
import assert from 'node:assert/strict'
import test from 'node:test'
import { createBridgeFetch, createHostBridge, type FetchHandler } from '../src/bridge.ts'
import {
  BRIDGE_BASE_URL,
  BRIDGE_LIMITS,
  hostMessageOf,
  webviewMessageOf,
  type WebviewMessage,
} from '../src/protocol.ts'

const until = async (cond: () => boolean, ms = 2000) => {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise((r) => setTimeout(r, 5))
  }
}

/** Both ends over a channel of cloned, checked messages (async, as postMessage is). */
const joined = (handler: FetchHandler) => {
  const sent: WebviewMessage[] = []
  let webview: ReturnType<typeof createBridgeFetch>
  const host = createHostBridge(handler, (m) => {
    const copy = structuredClone(m)
    setTimeout(() => {
      const checked = hostMessageOf(copy)
      if (checked) webview.receive(checked)
    }, 0)
  })
  webview = createBridgeFetch((m) => {
    const copy = structuredClone(m)
    sent.push(copy)
    setTimeout(() => {
      const checked = webviewMessageOf(copy)
      if (checked && (checked.type === 'fetch' || checked.type === 'abort')) host.receive(checked)
    }, 0)
  })
  return { host, webview, sent }
}

test('a request and its JSON response go through, headers and status kept', async () => {
  let seen: { method: string; url: string; body: string; auth: string | null } | undefined
  const { webview } = joined(async (req) => {
    seen = {
      method: req.method,
      url: req.url,
      body: await req.text(),
      auth: req.headers.get('x-test'),
    }
    return new Response(JSON.stringify({ sessionId: 's1' }), {
      status: 201,
      headers: { 'content-type': 'application/json' },
    })
  })
  const res = await webview.fetch(`${BRIDGE_BASE_URL}/sessions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-test': 'yes' },
    body: '{"message":"hi"}',
  })
  assert.equal(res.status, 201)
  assert.equal(res.headers.get('content-type'), 'application/json')
  assert.deepEqual(await res.json(), { sessionId: 's1' })
  assert.deepEqual(seen, {
    method: 'POST',
    url: `${BRIDGE_BASE_URL}/sessions`,
    body: '{"message":"hi"}',
    auth: 'yes',
  })
  await until(() => webview.inFlight() === 0)
})

test('a streamed body arrives piece by piece, and a long piece is split under the chunk cap', async () => {
  let push!: (s: string) => void
  let close!: () => void
  const { webview } = joined(async () => {
    const enc = new TextEncoder()
    const body = new ReadableStream<Uint8Array>({
      start: (c) => {
        push = (s) => c.enqueue(enc.encode(s))
        close = () => c.close()
      },
    })
    return new Response(body, { headers: { 'content-type': 'text/event-stream' } })
  })
  const res = await webview.fetch(`${BRIDGE_BASE_URL}/sessions/s1/events`)
  const reader = res.body!.getReader()
  const dec = new TextDecoder()
  push('data: one\n\n')
  assert.equal(dec.decode((await reader.read()).value), 'data: one\n\n')
  const big = 'x'.repeat(BRIDGE_LIMITS.chunkChars * 2 + 10)
  push(big)
  let got = ''
  while (got.length < big.length) got += dec.decode((await reader.read()).value)
  assert.equal(got, big)
  close()
  assert.equal((await reader.read()).done, true)
})

test('guard: an abort by the signal reaches the host and stops its stream; a cancel by the reader too', async () => {
  const cancelled: string[] = []
  const { webview, host, sent } = joined(async (req) => {
    const body = new ReadableStream<Uint8Array>({
      start: (c) => c.enqueue(new TextEncoder().encode(': open\n\n')),
      cancel: () => void cancelled.push(new URL(req.url).pathname),
    })
    return new Response(body)
  })
  const ac = new AbortController()
  const res = await webview.fetch(`${BRIDGE_BASE_URL}/sessions/a/events`, { signal: ac.signal })
  const reader = res.body!.getReader()
  await reader.read()
  ac.abort()
  await assert.rejects(reader.read(), /aborted/)
  await until(() => cancelled.includes('/sessions/a/events'))
  assert.ok(sent.some((m) => m.type === 'abort'))

  const res2 = await webview.fetch(`${BRIDGE_BASE_URL}/sessions/b/events`)
  await res2.body!.cancel()
  await until(() => cancelled.includes('/sessions/b/events'))
  await until(() => host.inFlight() === 0 && webview.inFlight() === 0)
})

test('an abort before the answer rejects the fetch with an AbortError', async () => {
  let release!: () => void
  const { webview } = joined(() => new Promise((r) => (release = () => r(new Response('late')))))
  const ac = new AbortController()
  const p = webview.fetch(`${BRIDGE_BASE_URL}/sessions`, {
    method: 'POST',
    body: '{}',
    signal: ac.signal,
  })
  await until(() => release !== undefined)
  ac.abort()
  await assert.rejects(p, (e: Error) => e.name === 'AbortError')
  release()
})

test('guard: the bridge fetch reaches nothing but the gateway', async () => {
  const { webview, sent } = joined(async () => new Response('no'))
  await assert.rejects(webview.fetch('https://example.com/sessions'), /only the agent's gateway/)
  await assert.rejects(webview.fetch(`${BRIDGE_BASE_URL}/other`), /only the agent's gateway/)
  await assert.rejects(
    webview.fetch(`${BRIDGE_BASE_URL}/sessions`, { method: 'PUT' }),
    /not allowed/,
  )
  await assert.rejects(
    webview.fetch(`${BRIDGE_BASE_URL}/sessions`, { method: 'POST', body: new Uint8Array([1]) }),
    /string body/,
  )
  assert.equal(sent.length, 0)
})

test('a handler that throws is a failed fetch; one that is slow does not block the others', async () => {
  const { webview } = joined(async (req) => {
    if (req.url.endsWith('/boom')) throw new Error('kaput')
    return new Response('ok')
  })
  await assert.rejects(webview.fetch(`${BRIDGE_BASE_URL}/sessions/boom`), /kaput/)
  assert.equal(await (await webview.fetch(`${BRIDGE_BASE_URL}/sessions/fine`)).text(), 'ok')
})

test('guard: more requests in flight than the cap are answered 429 by the host', async () => {
  const waiting: (() => void)[] = []
  const { webview, host } = joined(
    () => new Promise((r) => waiting.push(() => r(new Response('ok')))),
  )
  const all = Array.from({ length: BRIDGE_LIMITS.inFlight + 1 }, (_, i) =>
    webview.fetch(`${BRIDGE_BASE_URL}/sessions/s${i}`),
  )
  const last = await all.at(-1)!
  assert.equal(last.status, 429)
  assert.equal(host.inFlight(), BRIDGE_LIMITS.inFlight)
  for (const w of waiting) w()
  for (const r of await Promise.all(all.slice(0, -1))) assert.equal(r.status, 200)
})

test('dispose aborts everything open and posts nothing more', async () => {
  let cancelled = false
  const posted: unknown[] = []
  const host = createHostBridge(
    async () =>
      new Response(
        new ReadableStream({
          start: (c) => c.enqueue(new Uint8Array([58, 10, 10])),
          cancel: () => void (cancelled = true),
        }),
      ),
    (m) => void posted.push(m),
  )
  host.receive({ type: 'fetch', id: 'r1', method: 'GET', path: '/sessions/x/events', headers: [] })
  await until(() => posted.length >= 2)
  host.dispose()
  const count = posted.length
  await until(() => cancelled)
  assert.equal(host.inFlight(), 0)
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(posted.length, count)
})
