// The conformance runner against a gateway on a loopback port - the way it meets a Go or Rust
// gateway: the reference backend (swarm-shared's handler on the memory platform) served by
// node:http, configured with the model URL the runner then serves. Every scenario must pass.
// And the runner must catch a gateway that breaks the stream's cursor semantics.
import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { test } from 'node:test'
import { serveFetch } from '../src/node-adapter.ts'
import { loadScenarios } from '../src/paths.ts'
import { conformanceAgentConfig } from '../reference/agent-profile.ts'
import { createReferenceGateway } from '../reference/memory-backend.ts'
import { runConformance } from '../conformance/server-runner.ts'

// A loopback port for the scripted model, held until the gateway is listening: released earlier, the
// OS may hand the same port to the gateway's own listen(0), and the model then cannot bind it.
const reservePort = (): Promise<{ port: number; release: () => Promise<void> }> =>
  new Promise((resolve, reject) => {
    const s = createServer()
    s.once('error', reject)
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as { port: number }).port
      resolve({ port, release: () => new Promise((done) => s.close(() => done())) })
    })
  })

const withServedGateway = async (
  wrap: (fetchFn: (r: Request) => Promise<Response>) => (r: Request) => Promise<Response>,
  body: (urls: { gateway: string; model: string }) => Promise<void>,
): Promise<void> => {
  const reserved = await reservePort()
  const model = `http://127.0.0.1:${reserved.port}/v1`
  const gateway = await createReferenceGateway({ agentConfig: conformanceAgentConfig(model) })
  const served = await serveFetch(wrap(gateway.handler.fetch))
  await reserved.release()
  try {
    await body({ gateway: served.url, model })
  } finally {
    await served.close()
    await gateway.close()
  }
}

test('the Node reference gateway passes every conformance scenario over a socket', async () => {
  await withServedGateway(
    (f) => f,
    async (urls) => {
      const lines: string[] = []
      const results = await runConformance({ ...urls, print: (l) => lines.push(l) })
      assert.equal(results.length, loadScenarios().length)
      for (const r of results) assert.deepEqual(r.failures, [], r.name)
      assert.match(
        lines.at(-1)!,
        new RegExp(`^${results.length}/${results.length} scenarios passed`),
      )
    },
  )
})

test('the runner fails a gateway that ignores the cursor on reconnect', async () => {
  // A gateway that serves every stream from the start, whatever Last-Event-ID / ?after= say.
  const forgetful =
    (f: (r: Request) => Promise<Response>) =>
    (r: Request): Promise<Response> => {
      const url = new URL(r.url)
      if (!url.pathname.endsWith('/events')) return f(r)
      url.searchParams.delete('after')
      const headers = new Headers(r.headers)
      headers.delete('last-event-id')
      return f(new Request(url, { method: r.method, headers, signal: r.signal }))
    }
  await withServedGateway(forgetful, async (urls) => {
    const [result] = await runConformance({ ...urls, only: ['reconnect'], print: () => {} })
    assert.equal(result?.ok, false)
    assert.ok(
      result!.failures.some((f) => f.includes('after a reconnect from')),
      result!.failures.join('\n'),
    )
  })
})

test('the runner fails a gateway that names no protocol version, or another major one', async () => {
  for (const [name, set] of [
    ['none', (h: Headers) => h.delete('agent-protocol-version')],
    ['2', (h: Headers) => h.set('agent-protocol-version', '2')],
  ] as const) {
    const unversioned =
      (f: (r: Request) => Promise<Response>) =>
      async (r: Request): Promise<Response> => {
        const res = await f(r)
        const headers = new Headers(res.headers)
        set(headers)
        return new Response(res.body, { status: res.status, headers })
      }
    await withServedGateway(unversioned, async (urls) => {
      const [result] = await runConformance({ ...urls, only: ['plain-answer'], print: () => {} })
      assert.equal(result?.ok, false, name)
      assert.ok(
        result!.failures.some((f) => f.includes('agent-protocol-version')),
        result!.failures.join('\n'),
      )
    })
  }
})

test('the runner fails a gateway whose answers break the OpenAPI document', async () => {
  // The message route's 202 without its messageId.
  const careless =
    (f: (r: Request) => Promise<Response>) =>
    async (r: Request): Promise<Response> => {
      const res = await f(r)
      if (!new URL(r.url).pathname.endsWith('/messages') || res.status !== 202) return res
      const body = (await res.json()) as Record<string, unknown>
      delete body.messageId
      const headers = new Headers(res.headers)
      headers.delete('content-length')
      return new Response(JSON.stringify(body), { status: 202, headers })
    }
  await withServedGateway(careless, async (urls) => {
    const [result] = await runConformance({ ...urls, only: ['steering'], print: () => {} })
    assert.equal(result?.ok, false)
    assert.ok(
      result!.failures.some((f) => f.includes("must have required property 'messageId'")),
      result!.failures.join('\n'),
    )
  })
})
