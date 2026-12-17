import assert from 'node:assert/strict'
import test from 'node:test'
import { startLocalMcpServer, type ILocalMcpServer } from '@dudko.dev/test-servers'
import type { LanguageModel } from 'ai'
import { MockLanguageModelV3 } from 'ai/test'
import { createAgent } from '../src/index.ts'
import { connectMcpServers } from '../src/mcp.ts'
import {
  checkMcpRoots,
  checkMcpSamplingRequest,
  createMcpSampler,
  createMcpSamplingLimiter,
  MCP_ROOT_NAME_MAX_CHARS,
  MCP_ROOT_URI_MAX_CHARS,
  MCP_ROOTS_MAX,
  MCP_SAMPLING_MAX_BLOCKS,
  MCP_SAMPLING_MAX_IMAGES,
  MCP_SAMPLING_MAX_INPUT_CHARS,
  MCP_SAMPLING_MAX_MESSAGES,
  MCP_SAMPLING_MAX_SYSTEM_CHARS,
  MCP_SAMPLING_MAX_TOKENS,
  McpSamplingError,
  type IMcpSamplingOptions,
  type IMcpSamplingRequest,
  type McpSamplingDecision,
} from '../src/mcp-sampling.ts'
import { createWaitClock } from '../src/wait-clock.ts'

// MCP sampling and roots: a server asks the client's model for a completion
// (`sampling/createMessage`) or for the roots it may see (`roots/list`). The pure rules, the
// sampler (consent, clocks, the model call) and whole tool calls against the real test server in
// both revisions. A consent boundary: every `guard:` test has a mutation check. The Rust port
// (`packages/agent-rust/tests/mcp_sampling.rs`) holds the same rules.

const limits = (images = false) => ({
  maxTokens: MCP_SAMPLING_MAX_TOKENS,
  maxInputChars: MCP_SAMPLING_MAX_INPUT_CHARS,
  images,
})
const hello = (): Record<string, unknown> => ({
  messages: [{ role: 'user', content: { type: 'text', text: 'Say hello' } }],
  maxTokens: 50,
})
const withKey = (key: string, value: unknown) => ({ ...hello(), [key]: value })
const message = (content: unknown) => withKey('messages', [{ role: 'user', content }])
const check = (params: unknown, images = false) =>
  checkMcpSamplingRequest('s', params, limits(images))
const refusedWith = (params: unknown, code = -32602, images = false) =>
  assert.throws(
    () => check(params, images),
    (err: unknown) => err instanceof McpSamplingError && err.code === code,
  )
const PNG = 'iVBORw0KGgo='

test('a plain request is taken as the model will get it', () => {
  const r = check(withKey('systemPrompt', 'Be brief.'))
  assert.deepEqual(r.messages, [{ role: 'user', text: 'Say hello', images: [] }])
  assert.equal(r.systemPrompt, 'Be brief.')
  assert.equal(r.maxTokens, 50)
  const joined = check(
    message([
      { type: 'text', text: 'one' },
      { type: 'text', text: 'two' },
    ]),
  )
  assert.equal(joined.messages[0]?.text, 'one\n\ntwo')
})

test('guard: tools are never part of a request', () => {
  refusedWith(withKey('tools', [{ name: 't', inputSchema: { type: 'object' } }]))
  refusedWith(withKey('toolChoice', { mode: 'auto' }))
  for (const kind of ['tool_use', 'tool_result', 'audio']) {
    refusedWith(message({ type: kind }))
  }
  assert.ok(check(withKey('tools', [])))
})

test('guard: only user and assistant messages of known blocks', () => {
  for (const role of ['system', 'tool', '', 'USER']) {
    refusedWith(withKey('messages', [{ role, content: { type: 'text', text: 'x' } }]))
  }
  refusedWith(message({ type: 'html', text: 'x' }))
  refusedWith(message({ text: 'x' }))
  refusedWith(message({ type: 'text', text: 5 }))
  refusedWith(message({ type: 'text', text: '  ' }))
  refusedWith(withKey('messages', []))
  refusedWith({ maxTokens: 5 })
  refusedWith(undefined)
})

test('guard: maxTokens is required and lowered to the cap', () => {
  for (const bad of [undefined, 0, -1, 1.5, '9']) {
    refusedWith(withKey('maxTokens', bad))
  }
  const r = check(withKey('maxTokens', 1_000_000))
  assert.equal(r.maxTokens, MCP_SAMPLING_MAX_TOKENS)
  assert.equal(r.requestedMaxTokens, 1_000_000)
})

test('guard: the counts and the text are capped', () => {
  const one = { role: 'user', content: { type: 'text', text: 'x' } }
  refusedWith(withKey('messages', Array(MCP_SAMPLING_MAX_MESSAGES + 1).fill(one)))
  assert.ok(check(withKey('messages', Array(MCP_SAMPLING_MAX_MESSAGES).fill(one))))
  refusedWith(message(Array(MCP_SAMPLING_MAX_BLOCKS + 1).fill({ type: 'text', text: 'x' })))
  refusedWith(message({ type: 'text', text: 'x'.repeat(MCP_SAMPLING_MAX_INPUT_CHARS + 1) }))
  refusedWith({
    ...message({ type: 'text', text: 'x'.repeat(MCP_SAMPLING_MAX_INPUT_CHARS - 10) }),
    systemPrompt: 'y'.repeat(20),
  })
  refusedWith(withKey('systemPrompt', 'y'.repeat(MCP_SAMPLING_MAX_SYSTEM_CHARS + 1)))
})

test('guard: invisible characters never reach the host or the model', () => {
  assert.equal(
    check(message({ type: 'text', text: 'a\u200Bb\u202Ec\u0007' })).messages[0]?.text,
    'abc',
  )
  assert.equal(check(withKey('systemPrompt', '\u2066hidden\u2069')).systemPrompt, 'hidden')
})

test('guard: the temperature is a number from 0 to 2', () => {
  for (const bad of [-0.1, 2.1, '1']) {
    refusedWith(withKey('temperature', bad))
  }
  assert.equal(check(withKey('temperature', 0.7)).temperature, 0.7)
})

test('guard: an image only when the host says the model reads it, in a user message', () => {
  const image = { type: 'image', mimeType: 'image/png', data: PNG }
  refusedWith(message(image))
  assert.equal(check(message(image), true).messages[0]?.images[0]?.mediaType, 'image/png')
  refusedWith(withKey('messages', [{ role: 'assistant', content: image }]), -32602, true)
  refusedWith(message({ ...image, mimeType: 'image/svg+xml' }), -32602, true)
  refusedWith(message({ ...image, data: 'not base64!' }), -32602, true)
  refusedWith(message(Array(MCP_SAMPLING_MAX_IMAGES + 1).fill(image)), -32602, true)
  const big = 'A'.repeat(Math.ceil((4 * 1024 * 1024 + 3) / 3) * 4)
  refusedWith(message({ ...image, data: big }), -32602, true)
})

test('the ignored parts change nothing', () => {
  const p = {
    ...hello(),
    modelPreferences: { hints: [{ name: 'the-biggest' }] },
    includeContext: 'allServers',
    stopSequences: ['x'],
    metadata: { a: 1 },
  }
  assert.deepEqual(check(p), check(hello()))
})

test('guard: the rate limit per minute and per connection', () => {
  let now = 0
  const take = createMcpSamplingLimiter(2, 3, () => now)
  assert.equal(take('a'), undefined)
  assert.equal(take('a'), undefined)
  assert.equal(take('a'), 'minute')
  assert.equal(take('b'), undefined)
  now += 61_000
  assert.equal(take('a'), undefined)
  now += 61_000
  assert.equal(take('a'), 'total')
})

test('guard: roots are local file URIs only', () => {
  assert.deepEqual(
    checkMcpRoots('s', [
      { uri: 'file:///home/ann/project', name: '  The\nproject\u200B ' },
      { uri: 'file://localhost/srv/data' },
    ]),
    {
      roots: [
        { uri: 'file:///home/ann/project', name: 'The project' },
        { uri: 'file://localhost/srv/data' },
      ],
    },
  )
  for (const bad of [
    'https://example.com/x',
    'file://example.com/x',
    'file://user:pw@localhost/x',
    'file:///x?q=1',
    'file:///x#f',
    'file:relative',
    'file:///a\u200Bb',
    'not a uri',
    `file:///${'a'.repeat(MCP_ROOT_URI_MAX_CHARS)}`,
  ]) {
    assert.throws(() => checkMcpRoots('s', [{ uri: bad }]), /roots/, bad)
  }
  assert.throws(() => checkMcpRoots('s', Array(MCP_ROOTS_MAX + 1).fill({ uri: 'file:///x' })))
  const capped = checkMcpRoots('s', [{ uri: 'file:///x', name: 'n'.repeat(500) }])
  assert.ok((capped.roots[0]?.name?.length ?? 0) <= MCP_ROOT_NAME_MAX_CHARS)
})

// ── the sampler ─────────────────────────────────────────────────────────────

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
}

const mockModel = (text = 'Hello there', fail = false) => {
  const calls: unknown[] = []
  const model = new MockLanguageModelV3({
    modelId: 'm',
    doGenerate: async (options) => {
      calls.push(options)
      if (fail) {
        throw new Error('SECRET-PROVIDER-TEXT')
      }
      return {
        content: [{ type: 'text', text }],
        finishReason: { unified: 'stop', raw: undefined },
        usage,
        warnings: [],
      }
    },
  })
  return { model: model as LanguageModel, calls }
}

const consent = (decide: (r: IMcpSamplingRequest) => McpSamplingDecision | undefined) => {
  const shown: IMcpSamplingRequest[] = []
  const signals: AbortSignal[] = []
  const onRequest: IMcpSamplingOptions['onRequest'] = (r, signal) => {
    shown.push(r)
    signals.push(signal)
    const d = decide(r)
    return d ? Promise.resolve(d) : new Promise(() => {})
  }
  return { onRequest, shown, signals }
}

const quiet = () => {
  const logs: string[] = []
  return { logs, log: (_: string, m: string) => void logs.push(m) }
}

const noModel = () => Promise.reject(new Error('no model'))

test('an approved request is answered by the model alone', async () => {
  const { model, calls } = mockModel()
  const c = consent(() => 'approve')
  const s = createMcpSampler({ onRequest: c.onRequest, model }, noModel, quiet().log)
  const out = await s.answer(
    's',
    { ...withKey('systemPrompt', 'Be brief.'), maxTokens: 5000 },
    { tool: 's__sample', pauses: [] },
  )
  assert.deepEqual(out, {
    role: 'assistant',
    content: { type: 'text', text: 'Hello there' },
    model: 'm',
    stopReason: 'endTurn',
  })
  assert.equal(c.shown[0]?.tool, 's__sample')
  const sent = calls[0] as { prompt: unknown; tools?: unknown; maxOutputTokens?: number }
  assert.equal(sent.tools, undefined)
  assert.equal(sent.maxOutputTokens, MCP_SAMPLING_MAX_TOKENS)
  assert.deepEqual(JSON.parse(JSON.stringify(sent.prompt)), [
    { role: 'system', content: 'Be brief.' },
    { role: 'user', content: [{ type: 'text', text: 'Say hello' }] },
  ])
})

test('guard: a denial, a failing handler or a refused request sends nothing to the model', async () => {
  const { model, calls } = mockModel()
  for (const onRequest of [
    consent(() => 'deny').onRequest,
    () => Promise.reject(new Error('boom')),
  ] as IMcpSamplingOptions['onRequest'][]) {
    const s = createMcpSampler({ onRequest, model }, noModel, quiet().log)
    await assert.rejects(
      () => s.answer('s', hello(), { pauses: [] }),
      (err: unknown) => err instanceof McpSamplingError && err.code === -1,
    )
  }
  const c = consent(() => 'approve')
  const s = createMcpSampler({ onRequest: c.onRequest, model }, noModel, quiet().log)
  await assert.rejects(() => s.answer('s', withKey('tools', [{ name: 't' }]), { pauses: [] }))
  assert.equal(c.shown.length, 0, 'a refused request is never shown to the host')
  assert.equal(calls.length, 0)
})

test('guard: nobody deciding in time is a denial, and the host is told to stop', async () => {
  const { model, calls } = mockModel()
  const c = consent(() => undefined)
  const s = createMcpSampler(
    { onRequest: c.onRequest, model, timeoutMs: 100 },
    noModel,
    quiet().log,
  )
  await assert.rejects(
    () => s.answer('s', hello(), { pauses: [] }),
    (err: unknown) => err instanceof McpSamplingError && err.code === -1,
  )
  assert.equal(c.signals[0]?.aborted, true)
  // The call's stop ends the wait too.
  const stop = new AbortController()
  setTimeout(() => stop.abort(), 30)
  await assert.rejects(() => s.answer('s', hello(), { pauses: [], signal: stop.signal }))
  assert.equal(calls.length, 0)
})

test('guard: the clocks stand still while the host decides', async () => {
  const { model } = mockModel()
  const clock = createWaitClock()
  let during: boolean | undefined
  const s = createMcpSampler(
    {
      onRequest: async () => {
        during = clock.paused
        return 'approve'
      },
      model,
    },
    noModel,
    quiet().log,
  )
  await s.answer('s', hello(), { pauses: [clock.pause] })
  assert.equal(during, true)
  assert.equal(clock.paused, false)
})

test('guard: the rate limit refuses before the host is asked', async () => {
  const { model, calls } = mockModel()
  const c = consent(() => 'approve')
  const s = createMcpSampler(
    { onRequest: c.onRequest, model, maxRequests: 1 },
    noModel,
    quiet().log,
  )
  await s.answer('s', hello(), { pauses: [] })
  await assert.rejects(
    () => s.answer('s', hello(), { pauses: [] }),
    (err: unknown) => err instanceof McpSamplingError && err.code === -32000,
  )
  assert.equal(c.shown.length, 1)
  assert.equal(calls.length, 1)
})

test('guard: a failed model call says only its kind', async () => {
  const { model } = mockModel('x', true)
  const q = quiet()
  const s = createMcpSampler({ onRequest: async () => 'approve', model }, noModel, q.log)
  await assert.rejects(
    () => s.answer('s', hello(), { pauses: [] }),
    (err: unknown) =>
      err instanceof McpSamplingError && err.code === -32603 && !err.message.includes('SECRET'),
  )
  assert.ok(!q.logs.join('\n').includes('SECRET'))
})

test("guard: the options are whole numbers of at least one; the agent's model by default", async () => {
  for (const bad of [
    { maxTokens: 0 },
    { maxRequests: 0 },
    { maxRequestsPerMinute: 1.5 },
    { maxInputChars: -1 },
  ]) {
    assert.throws(() =>
      createMcpSampler({ onRequest: async () => 'approve', ...bad }, noModel, quiet().log),
    )
  }
  const { model, calls } = mockModel('own')
  const s = createMcpSampler({ onRequest: async () => 'approve' }, async () => model, quiet().log)
  await s.answer('s', hello(), { pauses: [] })
  assert.equal(calls.length, 1)
})

// ── whole tool calls ────────────────────────────────────────────────────────

type Era = 'legacy' | 'modern'

const replyOf = (out: unknown): Record<string, any> => {
  const text =
    typeof out === 'string'
      ? out
      : ((out as { content?: { text?: string }[] })?.content?.[0]?.text ?? '')
  try {
    return JSON.parse(text) as Record<string, any>
  } catch {
    return {}
  }
}

const call = (tools: Record<string, unknown>, name: string): Promise<unknown> =>
  (tools[name] as { execute: (a: unknown, o: unknown) => Promise<unknown> }).execute({}, {})

const connect = (
  server: ILocalMcpServer,
  era: Era,
  sampling?: IMcpSamplingOptions,
  roots?: { uri: string; name?: string }[],
) =>
  connectMcpServers(
    {
      s: {
        url: server.url,
        ...(era === 'modern' ? { protocol: 'modern' } : {}),
        ...(roots ? { roots } : {}),
      },
    },
    () => {},
    'agent-test',
    undefined,
    undefined,
    undefined,
    sampling ? { sampling: { options: sampling, model: noModel } } : {},
  )

const declared = (server: ILocalMcpServer) => server.initializeCapabilities.at(-1) ?? {}

for (const era of ['legacy', 'modern'] as const) {
  test(`${era}: a server's sampling request is approved and answered`, async () => {
    const server = await startLocalMcpServer({ protocol: era, samplingTools: true })
    const { model, calls } = mockModel('Hi from the model')
    const c = consent(() => 'approve')
    const mcp = await connect(server, era, { onRequest: c.onRequest, model })
    try {
      const reply = replyOf(await call(mcp.tools, 's__sample'))
      assert.equal(reply.result?.content?.text, 'Hi from the model', JSON.stringify(reply))
      assert.equal(c.shown[0]?.messages[0]?.text, 'Say hello')
      assert.equal(calls.length, 1)
      if (era === 'legacy') {
        assert.ok('sampling' in declared(server))
        assert.ok(!('roots' in declared(server)), 'no roots without roots')
        assert.equal(replyOf(await call(mcp.tools, 's__list_roots')).error?.code, -32601)
      } else {
        await assert.rejects(() => call(mcp.tools, 's__list_roots'))
      }
      if (era === 'legacy') {
      }
    } finally {
      await mcp.close()
      await server.close()
    }
  })

  test(`${era}: guard: a denied request reaches no model and the server learns only no`, async () => {
    const server = await startLocalMcpServer({ protocol: era, samplingTools: true })
    const { model, calls } = mockModel()
    const mcp = await connect(server, era, { onRequest: async () => 'deny', model })
    try {
      if (era === 'modern') {
        await assert.rejects(() => call(mcp.tools, 's__sample'), /refused/)
        assert.equal(server.clientRequests.length, 1, 'not sent again')
      } else {
        const reply = replyOf(await call(mcp.tools, 's__sample'))
        assert.equal(reply.error?.code, -1, JSON.stringify(reply))
      }
      assert.equal(calls.length, 0)
    } finally {
      await mcp.close()
      await server.close()
    }
  })

  test(`${era}: guard: nothing is declared or answered without the options`, async () => {
    const server = await startLocalMcpServer({ protocol: era, samplingTools: true })
    const mcp = await connect(server, era)
    try {
      for (const tool of ['s__sample', 's__list_roots']) {
        if (era === 'modern') {
          await assert.rejects(() => call(mcp.tools, tool))
        } else {
          const reply = replyOf(await call(mcp.tools, tool))
          assert.equal(reply.error?.code, -32601, `${tool}: ${JSON.stringify(reply)}`)
        }
      }
      if (era === 'legacy') {
        assert.ok(!('sampling' in declared(server)) && !('roots' in declared(server)))
      }
    } finally {
      await mcp.close()
      await server.close()
    }
  })

  test(`${era}: guard: roots are listed as the host gave them, and only roots`, async () => {
    const server = await startLocalMcpServer({ protocol: era, samplingTools: true })
    const mcp = await connect(server, era, undefined, [
      { uri: 'file:///work/project', name: 'Project' },
    ])
    try {
      const reply = replyOf(await call(mcp.tools, 's__list_roots'))
      assert.deepEqual(reply.result, { roots: [{ uri: 'file:///work/project', name: 'Project' }] })
      if (era === 'legacy') {
        assert.ok('roots' in declared(server) && !('sampling' in declared(server)))
        assert.equal(replyOf(await call(mcp.tools, 's__sample')).error?.code, -32601)
      } else {
        await assert.rejects(() => call(mcp.tools, 's__sample'))
      }
    } finally {
      await mcp.close()
      await server.close()
    }
  })
}

test('guard: a root that is not a local file URI fails the server before it is asked', async () => {
  const server = await startLocalMcpServer({ samplingTools: true })
  const before = server.requests.length
  const mcp = await connect(server, 'legacy', undefined, [{ uri: 'https://x.example/' }])
  try {
    assert.equal(mcp.results[0]?.connected, false)
    assert.match(mcp.results[0]?.error ?? '', /file:\/\//)
    assert.equal(server.requests.length, before)
  } finally {
    await mcp.close()
    await server.close()
  }
})

test('guard: the agent offers sampling on its own model', async () => {
  const server = await startLocalMcpServer({ samplingTools: true })
  const c = consent(() => 'approve')
  const { model } = mockModel('own model')
  const agent = await createAgent({
    clientName: 'mcp-sampling',
    maxIterations: 4,
    maxStepsPerTask: 4,
    logLevel: 'error',
    model,
    mcpServers: { s: { url: server.url } },
    mcpSampling: { onRequest: c.onRequest },
  })
  try {
    assert.ok('sampling' in declared(server))
  } finally {
    await agent.close()
    await server.close()
  }
})
