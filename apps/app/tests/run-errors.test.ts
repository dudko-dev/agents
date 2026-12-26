import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { APICallError } from 'ai'
import {
  ContextWindowExceededError,
  MemoryStore,
  contextOverflowOf,
  estimateMessagesTokens as estimate,
  type StoredMessage,
} from '@dudko.dev/agent-web'
import {
  FittingStore,
  THRESHOLD_RATIO,
  fitHistory,
  historyFits,
  historyRoom,
  knownRunWindow,
  knownWindow,
  pickSummariser,
  type Summariser,
} from '../src/agent/fit-history.ts'
import { isModelUnavailable } from '../src/providers/unavailable.ts'
import { withoutSecrets } from '../src/providers/local.ts'
import { parseLocalModels } from '../src/providers/list/local.ts'
import {
  CONTEXT_REFUSED,
  TOOLS_REFUSED,
  isMarkerOnly,
  providerMarker,
  type RunErrorContext,
} from '../src/providers/user-error.ts'
import { toRunError as toUserError } from '../src/providers/run-error.ts'
import { refusedForLength, refusedTools } from '../src/models/watch.ts'
import type { RolePicks } from '../src/models/rank.ts'
import type { ModelInfo } from '../src/providers/types.ts'

// A failed run is said for what it was - never the generic `err.run` for the core's own failures -
// naming the model and what to do; and a chat moved to a smaller window is fitted to it first.

const GEMMA: RunErrorContext = {
  model: 'Gemma 3 1B Instruct',
  window: 32_768,
  server: 'CloudFlare Gateway',
  overhead: 4_200,
}

describe('toUserError: each cause of a failed run its own sentence', () => {
  test('the prompt did not fit: the window named, and a new chat or a larger model', () => {
    const err = new ContextWindowExceededError('@cf/google/gemma-3-1b-it', 40_000, 32_768)
    assert.deepEqual(toUserError(`Error: ${err.message}`, GEMMA), {
      key: 'err.runContext',
      params: { model: 'Gemma 3 1B Instruct', window: '33k' },
    })
    // Without sizes from the provider: the model's known window.
    assert.deepEqual(toUserError(new ContextWindowExceededError('m').message, GEMMA), {
      key: 'err.runContext',
      params: { model: 'Gemma 3 1B Instruct', window: '33k' },
    })
    // An assumed window is never said as the model's.
    assert.deepEqual(
      toUserError(new ContextWindowExceededError('m').message, { ...GEMMA, windowAssumed: true }),
      { key: 'err.runContextNoSize', params: { model: 'Gemma 3 1B Instruct' } },
    )
    // Without the chat's context: the core's own label of the model.
    assert.deepEqual(toUserError(new ContextWindowExceededError('m').message), {
      key: 'err.runContextNoSize',
      params: { model: 'm' },
    })
  })

  test('in a chat with no earlier turn it is the instructions and tools alone', () => {
    const err = new ContextWindowExceededError('m')
    assert.deepEqual(toUserError(err.message, { ...GEMMA, firstTurn: true }), {
      key: 'err.runOverhead',
      params: { model: 'Gemma 3 1B Instruct', tokens: '4,200' },
    })
  })

  test('a provider refusal for length reaches the chat as the context sentence', () => {
    // What `watchModel` makes of a 400 that says so: the marker, then the app's own words, which
    // the core's check reads (the provider's text is gone).
    const marked = `[provider local:cf 400 invalid_request_error] ${CONTEXT_REFUSED}`
    const core = contextOverflowOf(new Error(marked), undefined)
    assert.ok(core, 'the core recognises the app sentence')
    assert.equal(toUserError(core.message, GEMMA).key, 'err.runContext')
  })

  test('no plan the agent could read: the model did not follow the format', () => {
    assert.deepEqual(
      toUserError('Error: [planner] the model returned no text (finish reason: stop)', GEMMA),
      { key: 'err.runNoPlan', params: { model: 'Gemma 3 1B Instruct' } },
    )
  })

  test('a plan cut off by the default cap of a window the app assumed: type the window', () => {
    const text =
      "Error: [planner] the model's output was cut off at 256 tokens, the default cap for this stage (a share of the 4096-token window); raise limits.perCall.planner, or set it to 0 for no cap"
    assert.deepEqual(toUserError(text, { ...GEMMA, windowAssumed: true, window: undefined }), {
      key: 'err.runCutAssumed',
      params: {
        model: 'Gemma 3 1B Instruct',
        tokens: '256',
        window: '4,096',
        server: 'CloudFlare Gateway',
      },
    })
    // A window the app knows: a stronger model or a larger window.
    assert.deepEqual(toUserError(text, GEMMA), {
      key: 'err.runCutOff',
      params: { model: 'Gemma 3 1B Instruct', tokens: '256' },
    })
  })

  test('no answer', () => {
    assert.deepEqual(toUserError('[synthesizer] the model returned no answer', GEMMA), {
      key: 'err.runNoAnswer',
      params: { model: 'Gemma 3 1B Instruct' },
    })
  })

  test('the server refused the tools: the server, the model and "Through instructions"', () => {
    const text = `Error: [provider local:cf 400 invalid_request_error] ${TOOLS_REFUSED}`
    assert.deepEqual(toUserError(text, GEMMA), {
      key: 'err.toolsRefused',
      params: { server: 'CloudFlare Gateway', model: 'Gemma 3 1B Instruct' },
    })
  })

  test('everything else as before: a marker by its status, the rest err.run', () => {
    assert.deepEqual(toUserError('[provider local:cf 400 invalid_request_error]', GEMMA), {
      key: 'err.server',
      params: { status: 400 },
    })
    assert.equal(toUserError('[provider local:cf no-answer]', GEMMA).key, 'err.localRun')
    assert.equal(toUserError('something else', GEMMA).key, 'err.run')
  })
})

const apiError = (status: number, body: unknown, message = 'Bad Request') =>
  new APICallError({
    message,
    url: 'https://gw.example/v1/chat/completions',
    requestBodyValues: {},
    statusCode: status,
    responseBody: JSON.stringify(body),
  })

describe('watchModel: what the marker keeps of a refusal (the provider text never)', () => {
  test('a refusal for length, by the core check of the answer', () => {
    const long = apiError(400, {
      error: { message: "This model's maximum context length is 32768 tokens", type: 'x' },
    })
    assert.equal(refusedForLength(long), true)
    assert.equal(refusedForLength(apiError(400, { error: { message: 'bad json' } })), false)
    assert.equal(
      refusedForLength(apiError(500, { error: { message: 'prompt is too long' } })),
      false,
    )
    // A cloud provider's marker carries no text of its own.
    assert.doesNotMatch(providerMarker('openai', long), /maximum/)
  })

  test('a refusal of the tools only when the call carried them', () => {
    const tools = apiError(400, { error: { message: 'this model does not support tools' } })
    assert.equal(refusedTools(tools, true), true)
    assert.equal(refusedTools(tools, false), false)
    assert.equal(refusedTools(apiError(400, { error: { message: 'bad input' } }), true), false)
  })
})

describe('the window the app knows', () => {
  test('a server model whose window nobody said is assumed, never known', () => {
    const [assumed] = parseLocalModels({ data: [{ id: 'gemma' }] }, {})
    assert.equal(assumed.contextWindow, 4096)
    assert.equal(assumed.windowAssumed, true)
    assert.equal(knownWindow(assumed), undefined)
    const [listed] = parseLocalModels({ data: [{ id: 'g', max_model_len: 32_768 }] }, {})
    assert.equal(knownWindow(listed), 32_768)
    const [typed] = parseLocalModels({ data: [{ id: 'g' }] }, { window: '8192' })
    assert.equal(knownWindow(typed), 8192)
  })

  test('a run window is the smallest known one, undefined when none is known', () => {
    const pick = (model: ModelInfo) => ({ provider: 'google' as const, model, reason: {} })
    const m = (id: string, contextWindow?: number, windowAssumed?: true): ModelInfo => ({
      id,
      label: id,
      tools: true,
      ...(contextWindow ? { contextWindow } : {}),
      ...(windowAssumed ? { windowAssumed } : {}),
    })
    const picks = (a: ModelInfo, b: ModelInfo, c: ModelInfo) =>
      ({ smart: pick(a), medium: pick(b), cheap: pick(c), distinct: 3 }) as unknown as RolePicks
    assert.equal(knownRunWindow(picks(m('a', 1e6), m('b', 32_768), m('c'))), 32_768)
    assert.equal(knownRunWindow(picks(m('a'), m('b', 4096, true), m('c'))), undefined)
  })
})

describe('fitting a conversation to a smaller window', () => {
  const turns = (n: number, words: number): StoredMessage[] =>
    Array.from({ length: n }, (_, i) => [
      { role: 'user' as const, content: `Question ${i} ${'word '.repeat(words / 4)}` },
      { role: 'assistant' as const, content: `Answer ${i} ${'text '.repeat(words)}` },
    ]).flat()
  const big = (label = 'Big', window = 1_000_000): Summariser & { calls: number } => {
    const s = {
      label,
      window,
      calls: 0,
      model: async () => {
        s.calls += 1
        return { label } as never
      },
    }
    return s
  }
  const summary = async (
    messages: StoredMessage[],
    _model: unknown,
    opts?: { keepRecent?: number },
  ) => {
    const keep = opts?.keepRecent ?? 6
    return [
      { role: 'system' as const, content: 'Summary of earlier conversation:\nshort' },
      ...messages.slice(messages.length - keep),
    ]
  }

  test('THE decision: the share of the window minus what every call carries', () => {
    assert.equal(historyRoom(32_768, 4_000), Math.floor(32_768 * THRESHOLD_RATIO) - 4_000)
    const room = historyRoom(32_768, 4_000)
    assert.equal(historyFits(room, 32_768, 4_000), true)
    assert.equal(historyFits(room + 1, 32_768, 4_000), false)
    // Not the whole window: the share leaves room for the answer and a step's growth.
    assert.equal(historyFits(32_768 - 4_000, 32_768, 4_000), false)
  })

  test('a long chat, a small model: summarised on a model that can read it, the next run fits', async () => {
    const store = new FittingStore(new MemoryStore())
    for (const m of turns(40, 2000)) await store.append('s', m)
    const writer = big()
    const outcome = await fitHistory({
      store,
      sessionId: 's',
      window: 32_768,
      overhead: 4_000,
      previous: writer,
      others: [],
      compress: summary as never,
    })
    assert.deepEqual(outcome, { kind: 'compacted', window: 32_768, by: 'Big' })
    assert.equal(writer.calls, 1, 'the previous model wrote it')
    const seen = await store.load('s')
    assert.match(seen[0].content, /^Summary of earlier conversation/)
    assert.ok(historyFits(estimate(seen), 32_768, 4_000))
    // The whole transcript is still underneath; a turn after it is appended to it.
    await store.append('s', { role: 'user', content: 'Ping' })
    assert.equal((await store.full('s')).length, 81)
    assert.equal((await store.load('s')).at(-1)?.content, 'Ping')
    // Back on a large window: everything again.
    assert.deepEqual(
      await fitHistory({
        store,
        sessionId: 's',
        window: 1_000_000,
        overhead: 4_000,
        previous: undefined,
        others: [],
      }),
      { kind: 'none' },
    )
    assert.equal((await store.load('s')).length, 81)
  })

  test('never on the small model, nor on one no larger than it', () => {
    const small = big('Small', 32_768)
    assert.equal(pickSummariser(100_000, 32_768, small, []), undefined)
    const large = big('Large', 200_000)
    assert.equal(pickSummariser(100_000, 32_768, small, [large])?.label, 'Large')
    // The previous model when it holds the conversation, before a larger one.
    const prev = big('Prev', 128_000)
    assert.equal(pickSummariser(100_000, 32_768, prev, [big('Huge', 2_000_000)])?.label, 'Prev')
    assert.equal(pickSummariser(120_000, 32_768, prev, [big('Huge', 2_000_000)])?.label, 'Huge')
  })

  test('an unknown window: nothing done', async () => {
    const store = new FittingStore(new MemoryStore())
    for (const m of turns(40, 2000)) await store.append('s', m)
    const writer = big()
    const outcome = await fitHistory({
      store,
      sessionId: 's',
      window: undefined,
      overhead: 4_000,
      previous: writer,
      others: [],
      compress: summary as never,
    })
    assert.deepEqual(outcome, { kind: 'none' })
    assert.equal(writer.calls, 0)
    assert.equal((await store.load('s')).length, 80)
  })

  test('no model can summarise, or the summary fails: said, nothing changed', async () => {
    const store = new FittingStore(new MemoryStore())
    for (const m of turns(40, 2000)) await store.append('s', m)
    assert.deepEqual(
      await fitHistory({
        store,
        sessionId: 's',
        window: 32_768,
        overhead: 4_000,
        previous: undefined,
        others: [],
      }),
      { kind: 'no-summary', window: 32_768 },
    )
    assert.deepEqual(
      await fitHistory({
        store,
        sessionId: 's',
        window: 32_768,
        overhead: 4_000,
        previous: big(),
        others: [],
        compress: (async () => {
          throw new Error('boom')
        }) as never,
      }),
      { kind: 'no-summary', window: 32_768 },
    )
    assert.equal((await store.load('s')).length, 80)
  })

  test('summarised and still too long (the newest turns alone do not fit): said as that', async () => {
    const store = new FittingStore(new MemoryStore())
    for (const m of turns(4, 60_000)) await store.append('s', m)
    const outcome = await fitHistory({
      store,
      sessionId: 's',
      window: 32_768,
      overhead: 4_000,
      previous: big(),
      others: [],
      compress: (async (messages: StoredMessage[]) => [
        { role: 'system', content: 'Summary of earlier conversation:\n' + 'long '.repeat(40_000) },
        ...messages.slice(-1),
      ]) as never,
    })
    assert.equal(outcome.kind, 'too-long')
  })

  test('a conversation that fits: nothing summarised', async () => {
    const store = new FittingStore(new MemoryStore())
    for (const m of turns(2, 50)) await store.append('s', m)
    const writer = big()
    assert.deepEqual(
      await fitHistory({
        store,
        sessionId: 's',
        window: 32_768,
        overhead: 4_000,
        previous: writer,
        others: [],
      }),
      { kind: 'none' },
    )
    assert.equal(writer.calls, 0)
  })
})

describe('what the person’s own server said of a failed call', () => {
  const refused = (responseBody: string, statusCode = 400) =>
    new APICallError({
      message: 'x',
      url: 'https://gateway.example/v1/chat/completions',
      requestBodyValues: {},
      statusCode,
      responseBody,
    })
  const said = (body: unknown) =>
    toUserError(
      `Error: ${providerMarker('local:fxqp7a', refused(typeof body === 'string' ? body : JSON.stringify(body)))}`,
      GEMMA,
    )
  const sentence = (message: string) => ({
    key: 'err.serverSaid',
    params: { server: 'CloudFlare Gateway', status: 400, message },
  })

  test('its message is shown, in the shapes servers and gateways use', () => {
    for (const body of [
      { error: { message: 'Invalid model name' } },
      { error: 'Invalid model name' },
      { message: 'Invalid model name' },
      { detail: [{ msg: 'Invalid model name' }] },
      { success: false, errors: [{ code: 7003, message: 'Invalid model name' }] },
      { success: false, error: [{ code: 2005, message: 'Invalid model name' }] },
      [{ error: { message: 'Invalid model name' } }],
      'Invalid\n  model name',
    ])
      assert.deepEqual(said(body), sentence('Invalid model name'), JSON.stringify(body))
  })

  test('Cloudflare’s AI Gateway: a model it lists and does not serve is unavailable, and said', () => {
    const gateway = (internalCode: number, message: string, httpCode = 400) => ({
      success: false,
      result: [],
      messages: [],
      error: [{ code: internalCode, message }],
      name: 'AiGatewayError',
      httpCode,
      internalCode,
      message,
      description: message,
    })
    const invalid = gateway(2008, 'Invalid provider')
    assert.deepEqual(said(invalid), sentence('Invalid provider'))
    const unavailable = (body: unknown, status = 400) =>
      isModelUnavailable('local:fxqp7a', refused(JSON.stringify(body), status))
    assert.ok(unavailable(invalid))
    assert.ok(
      unavailable(gateway(2020, 'This provider does not support Chat completion', 501), 501),
    )
    assert.ok(unavailable(gateway(2049, 'No provider credentials were supplied')))
    assert.ok(!unavailable(gateway(2019, 'Chat completion bad format')))
  })

  test('quotes and brackets in it do not break it; a long one is cut', () => {
    assert.deepEqual(said({ error: 'no "x" [y]' }), sentence('no "x" [y]'))
    const long = said({ error: 'a'.repeat(5000) })
    assert.equal(String(long.params?.message).length, 300)
  })

  test('nothing readable: the status alone, as before', () => {
    for (const body of ['', '<html>Bad gateway</html>', {}, { error: {} }])
      assert.equal(said(body).key, 'err.server', JSON.stringify(body))
  })

  test('a cloud provider’s own text is still never shown', () => {
    const marker = providerMarker('openai', refused('{"error":{"message":"key sk-1"}}'))
    assert.equal(marker, '[provider openai 400]')
  })

  test('the key and the extra headers are taken out of the answer', async () => {
    const fetchImpl = withoutSecrets(
      async () => new Response('{"error":"bad token tok-12345 for te\\"am"}', { status: 401 }),
      ['tok-12345', 'te"am'],
    )
    const res = await fetchImpl('https://gateway.example/v1')
    assert.equal(res.status, 401)
    assert.deepEqual(await res.json(), { error: 'bad token *** for ***' })
    const ok = new Response('tok-12345')
    assert.equal(await withoutSecrets(async () => ok, ['tok-12345'])('x'), ok)
  })

  test('an answer that is only a marker is a failed run, a sentence that quotes one is not', () => {
    assert.ok(isMarkerOnly('[provider local:fxqp7a 400]'))
    assert.ok(
      isMarkerOnly('[provider local:fxqp7a 400] [said "no"]\n\n[provider openai no-answer]'),
    )
    assert.ok(!isMarkerOnly('It said [provider local:fxqp7a 400].'))
    assert.ok(!isMarkerOnly(''))
  })
})
