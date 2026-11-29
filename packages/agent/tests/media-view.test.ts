import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { tool } from 'ai'
import { z } from 'zod'
import {
  createAgent,
  type AgentEvent,
  type AgentModel,
  type IAgent,
  type IAgentConfig,
  type IJournalEntry,
  type IPersistence,
  type IRunSnapshot,
} from '../src/index.ts'
import { journalHash } from '../src/journal.ts'
import {
  carriesToolResultPictures,
  closeGeneratedPictures,
  createGeneratedPictures,
  GENERATED_PICTURE_NOTE,
  GENERATED_PICTURE_SHOWN,
  hideShownPictures,
  MEDIA_VIEW_MAX_BYTES,
  MEDIA_VIEW_MAX_SIDE,
  pictureForView,
  readsPicturesByName,
  resolveViewGenerated,
  showWaitingPictures,
  viewsGeneratedPictures,
  withoutGeneratedPictures,
  type IReferenceBounds,
  type MediaFitReference,
} from '../src/media-shared.ts'
import { base64Of, gifOf, jpegOf, mockImageModel, pngOf, svgBytes } from './helpers/media-models.ts'
import {
  startLocalOpenAI,
  systemOf,
  type IChatRequest,
  type ILocalOpenAI,
  type IScriptedReply,
} from './helpers/openai-server.ts'

// media.viewGenerated: the picture generate_image made is shown to the executor's model ONCE, in
// the request right after the call, as an image part of that tool result - and only there. The
// rules of the shared file on their own, then the whole loop over the real wire format of a
// scripted OpenAI-compatible endpoint. No provider is called.

// ── the rules (media-shared.ts) ──────────────────────────────────────────────────────────────────

const gemini = { provider: 'google.generative-ai', modelId: 'gemini-2.5-flash' }

test('view: on only where the adapter carries a picture in a tool result - whatever the setting says', () => {
  // The adapters that send it as an image.
  for (const provider of [
    'google.generative-ai',
    'google.vertex.chat',
    'anthropic.messages',
    'openai.responses',
    'azure.responses',
    'xai.responses',
    'deepseek.chat',
  ]) {
    assert.equal(carriesToolResultPictures({ provider, modelId: 'm' }), true, provider)
  }
  // The ones that would send it as JSON text (megabytes of base64), a gateway id, nothing.
  for (const model of [
    { provider: 'openai.chat', modelId: 'gpt-5' },
    { provider: 'openai-compatible.chat', modelId: 'qwen-vl' },
    { provider: 'moonshot.chat', modelId: 'kimi-k2' },
    { provider: 'google.generative-ai.x', modelId: 'm' },
    'google/gemini-2.5-flash',
    undefined,
    null,
  ]) {
    assert.equal(carriesToolResultPictures(model), false, JSON.stringify(model))
    assert.equal(viewsGeneratedPictures(model, true, true), false, JSON.stringify(model))
  }
  // Off is off; unknown is no; the host's true needs no capability check; the check's true is on.
  assert.equal(viewsGeneratedPictures(gemini, false, true), false)
  assert.equal(viewsGeneratedPictures(gemini, undefined, undefined), false)
  assert.equal(viewsGeneratedPictures(gemini, undefined, false), false)
  assert.equal(viewsGeneratedPictures(gemini, true, undefined), true)
  assert.equal(viewsGeneratedPictures(gemini, true, false), true)
  assert.equal(viewsGeneratedPictures(gemini, undefined, true), true)
})

test('view: which models are known to read pictures by their object (the Node core has no other check)', () => {
  assert.equal(readsPicturesByName(gemini), true)
  assert.equal(readsPicturesByName({ provider: 'anthropic.messages', modelId: 'claude-x' }), true)
  assert.equal(readsPicturesByName({ provider: 'openai.responses', modelId: 'gpt-5' }), true)
  assert.equal(
    readsPicturesByName({ provider: 'openai.responses', modelId: 'gpt-3.5-turbo' }),
    false,
  )
  assert.equal(readsPicturesByName({ provider: 'openai.responses', modelId: 'o3-mini' }), false)
  assert.equal(readsPicturesByName({ provider: 'deepseek.chat', modelId: 'deepseek-chat' }), false)
  assert.equal(
    readsPicturesByName({ provider: 'deepseek.chat', modelId: 'deepseek-v4-flash' }),
    true,
  )
  assert.equal(readsPicturesByName({ provider: 'openai.chat', modelId: 'gpt-5' }), false)
  assert.equal(readsPicturesByName('gpt-5'), false)
})

test('view: the setting is true, false or absent', () => {
  assert.equal(resolveViewGenerated(undefined), undefined)
  assert.equal(resolveViewGenerated(true), true)
  assert.equal(resolveViewGenerated(false), false)
  for (const bad of ['yes', 1, null, {}]) {
    assert.throws(() => resolveViewGenerated(bad), {
      message: 'media.viewGenerated must be true or false',
    })
  }
})

const fitTo =
  (answer: () => Uint8Array | undefined, seen: IReferenceBounds[] = []): MediaFitReference =>
  async (_picture, bounds) => {
    seen.push(bounds)
    const bytes = answer()
    return bytes ? { bytes } : undefined
  }

test('view: a picture within the bounds is shown as it is; one over them only as a smaller copy, never the original', async () => {
  const small = pngOf(1024, 1024, 4000)
  const shown = await pictureForView(small, '/m/a.png')
  assert.ok('picture' in shown)
  assert.equal(shown.picture.bytes, small)
  assert.equal(shown.picture.mediaType, 'image/png')
  assert.equal(shown.picture.path, '/m/a.png')
  // The bounds themselves pass; one pixel or one byte more does not.
  assert.ok('picture' in (await pictureForView(jpegOf(MEDIA_VIEW_MAX_SIDE, 10), '/m/a.jpg')))
  assert.ok('picture' in (await pictureForView(pngOf(10, 10, MEDIA_VIEW_MAX_BYTES), '/m/a.png')))
  for (const over of [
    pngOf(MEDIA_VIEW_MAX_SIDE + 1, 10),
    pngOf(10, MEDIA_VIEW_MAX_SIDE + 1),
    pngOf(10, 10, MEDIA_VIEW_MAX_BYTES + 1),
  ]) {
    const r = await pictureForView(over, '/m/big.png')
    assert.ok('note' in r)
    assert.match(r.note, /not shown to you/)
    assert.match(r.note, /over 1568 px or 3\.8 MiB/)
  }
  // Not a picture a model reads (or one whose size cannot be read): never shown.
  for (const odd of [svgBytes(), gifOf(10, 10), new Uint8Array([0x89, 0x50, 0x4e, 0x47])]) {
    const r = await pictureForView(odd, '/m/x')
    assert.ok('note' in r)
  }
})

test('view: over the bounds, the host makes a copy - asked for the view bounds, its answer checked again', async () => {
  const big = pngOf(4096, 4096, 6000)
  const seen: IReferenceBounds[] = []
  const fitted = jpegOf(1536, 1536, 3000)
  const r = await pictureForView(big, '/m/big.png', {
    fit: fitTo(() => fitted, seen),
    timeoutMs: 5_000,
  })
  assert.ok('picture' in r)
  assert.equal(r.picture.bytes, fitted)
  assert.equal(r.picture.mediaType, 'image/jpeg')
  assert.deepEqual(seen, [{ maxSide: MEDIA_VIEW_MAX_SIDE, maxBytes: MEDIA_VIEW_MAX_BYTES }])
  // An answer still over the view bounds, nothing, a failure, a picture of another kind: not shown.
  for (const answer of [
    () => pngOf(2000, 2000, 3000),
    () => undefined,
    () => {
      throw new Error('codec broke')
    },
    () => svgBytes(),
  ]) {
    const no = await pictureForView(big, '/m/big.png', { fit: fitTo(answer), timeoutMs: 5_000 })
    assert.ok('note' in no, String(answer))
    assert.match(no.note, /not shown to you/)
  }
  // The run's stop is not a refusal: it is thrown.
  const ac = new AbortController()
  ac.abort(new Error('stopped'))
  await assert.rejects(
    pictureForView(big, '/m/big.png', {
      fit: fitTo(() => fitted),
      timeoutMs: 5_000,
      signal: ac.signal,
    }),
    { message: 'stopped' },
  )
})

type Msg = { role: string; content: unknown }
const resultOf = (
  id: string,
  toolName = 'generate_image',
  output: unknown = { type: 'json', value: { path: `/m/${id}.png` } },
) => ({
  role: 'tool',
  content: [{ type: 'tool-result', toolCallId: id, toolName, output }],
})
const partsOf = (m: Msg): { type: string; output: { type: string; value: unknown } }[] =>
  m.content as never

test('view: a waiting picture goes into its own result once - then it is out of every later request', () => {
  const pictures = createGeneratedPictures()
  const bytes = pngOf(64, 64)
  pictures.open = true
  pictures.waiting.set('c1', { bytes, mediaType: 'image/png', path: '/m/c1.png' })
  const other = resultOf('c9', 'web_fetch', { type: 'text', value: 'page' })
  const messages: Msg[] = [{ role: 'user', content: 'draw' }, resultOf('c1'), other]
  const first = showWaitingPictures(messages, pictures)
  const out = partsOf(first[1])[0].output
  assert.equal(out.type, 'content')
  assert.deepEqual(out.value, [
    { type: 'text', text: JSON.stringify({ path: '/m/c1.png' }) },
    { type: 'text', text: GENERATED_PICTURE_NOTE },
    { type: 'file', mediaType: 'image/png', data: { type: 'data', data: bytes } },
  ])
  // Only that result changed; the inputs were not edited in place.
  assert.equal(first[0], messages[0])
  assert.equal(first[2], other)
  assert.equal(partsOf(messages[1])[0].output.type, 'json')
  assert.equal(pictures.waiting.size, 0)
  assert.deepEqual([...pictures.shown], ['1:0'])
  // The next round: nothing is put in again, and the picture is taken out (the edited request
  // carries forward in the SDK).
  assert.equal(showWaitingPictures(first, pictures), first)
  const next = hideShownPictures(first, pictures)
  assert.deepEqual(partsOf(next[1])[0].output.value, [
    { type: 'text', text: JSON.stringify({ path: '/m/c1.png' }) },
    { type: 'text', text: GENERATED_PICTURE_SHOWN },
  ])
  assert.equal(next[2], other)
  // Again: nothing left to take out.
  assert.equal(hideShownPictures(next, pictures), next)
})

test('view: a closed step drops its pictures; other tools, error results and foreign ids are left alone', () => {
  const pictures = createGeneratedPictures()
  pictures.waiting.set('c1', { bytes: pngOf(8, 8), mediaType: 'image/png', path: '/m/c1.png' })
  const messages: Msg[] = [resultOf('c1')]
  // Not open (the step's model does not see pictures): unchanged, and the picture is gone.
  assert.equal(showWaitingPictures(messages, pictures), messages)
  assert.equal(pictures.waiting.size, 0)
  assert.equal(pictures.shown.size, 0)
  // Open, but the result is an error, or the picture's id is another tool's.
  pictures.open = true
  pictures.waiting.set('e1', { bytes: pngOf(8, 8), mediaType: 'image/png', path: '/m/e1.png' })
  pictures.waiting.set('w1', { bytes: pngOf(8, 8), mediaType: 'image/png', path: '/m/w1.png' })
  const errors: Msg[] = [
    resultOf('e1', 'generate_image', { type: 'error-text', value: 'refused' }),
    resultOf('w1', 'web_fetch', { type: 'json', value: { ok: 1 } }),
  ]
  const same = showWaitingPictures(errors, pictures)
  assert.equal(same, errors)
  assert.equal(pictures.waiting.has('w1'), true, "another tool's result never takes a picture")
  // A shown id whose result carries no picture any more is left as it is.
  pictures.shown.add('0:0')
  const plain: Msg[] = [resultOf('x1')]
  assert.equal(hideShownPictures(plain, pictures), plain)
  // The end of the step empties everything.
  closeGeneratedPictures(pictures)
  assert.equal(pictures.open, false)
  assert.equal(pictures.waiting.size, 0)
  assert.equal(pictures.shown.size, 0)
})

test('view: the journal hashes a generate_image result without its output - with or without a picture it is one request', () => {
  const pictures = createGeneratedPictures()
  pictures.open = true
  pictures.waiting.set('c1', { bytes: pngOf(32, 32), mediaType: 'image/png', path: '/m/c1.png' })
  const replayed: Msg[] = [{ role: 'user', content: 'draw' }, resultOf('c1')]
  const live = showWaitingPictures(replayed, pictures)
  assert.notEqual(journalHash({ prompt: live }), journalHash({ prompt: replayed }))
  assert.equal(
    journalHash({ prompt: withoutGeneratedPictures(live) }),
    journalHash({ prompt: withoutGeneratedPictures(replayed) }),
  )
  // Another tool's result is hashed as it is.
  const a = [resultOf('c2', 'web_fetch', { type: 'text', value: 'one' })]
  const b = [resultOf('c2', 'web_fetch', { type: 'text', value: 'two' })]
  assert.notEqual(
    journalHash({ prompt: withoutGeneratedPictures(a) }),
    journalHash({ prompt: withoutGeneratedPictures(b) }),
  )
})

// ── the whole loop ───────────────────────────────────────────────────────────────────────────────

type Stage = 'planner' | 'executor' | 'replanner' | 'synthesizer'
const stageOf = (req: IChatRequest): Stage => {
  const system = systemOf(req)
  if (system.includes('You are the Planner')) return 'planner'
  if (system.includes('You are the Replanner')) return 'replanner'
  if (system.includes('You are the Synthesizer')) return 'synthesizer'
  return 'executor'
}
// The executor's round of a step: how many answers it already gave.
const roundOf = (req: IChatRequest): number =>
  req.messages.filter((m) => m.role === 'assistant').length

const plan = JSON.stringify({
  thought: 'Draw it.',
  steps: [{ id: 's1', description: 'Draw it', expectedOutcome: 'a picture', suggestedTools: [] }],
})
const draw = (prompt: string): IScriptedReply => ({
  toolCalls: [{ name: 'generate_image', args: { prompt } }],
})

const scriptOf =
  (rounds: IScriptedReply[]) =>
  (req: IChatRequest): IScriptedReply => {
    switch (stageOf(req)) {
      case 'planner':
        return { text: plan }
      case 'executor':
        return rounds[roundOf(req)] ?? { text: 'The picture is done.' }
      case 'replanner':
        return { text: JSON.stringify({ mode: 'finish', reason: 'done' }) }
      default:
        return { text: 'Here it is.' }
    }
  }

// A model whose adapter carries a picture in a tool result, under the id of one that does: the
// real openai-compatible adapter with multi-part tool content, pointed at the scripted endpoint -
// so what the agent gave the model is on the wire (an `image_url` part of the tool message).
const carrierAt = (
  baseURL: string,
  provider = 'google.generative-ai',
  modelId = 'gemini-2.5-flash',
): AgentModel => {
  const inner = createOpenAICompatible({
    name: 'carrier',
    baseURL,
    supportsMultiPartToolContent: true,
  })(modelId)
  return {
    specificationVersion: inner.specificationVersion,
    provider,
    modelId,
    supportedUrls: inner.supportedUrls,
    doGenerate: (o: Parameters<typeof inner.doGenerate>[0]) => inner.doGenerate(o),
    doStream: (o: Parameters<typeof inner.doStream>[0]) => inner.doStream(o),
  } as AgentModel
}

// The pictures in one request's tool messages, one list per tool message in order (base64 data
// URLs). By place, not by id: the scripted endpoint repeats call ids across rounds.
const picturesIn = (req: IChatRequest): string[][] =>
  req.messages
    .filter((m) => m.role === 'tool')
    .map((m) =>
      Array.isArray(m.content)
        ? (m.content as { type?: string; image_url?: { url?: string } }[])
            .filter((p) => p.type === 'image_url')
            .map((p) => String(p.image_url?.url ?? ''))
        : [],
    )
const descriptionOf = (req: IChatRequest): string =>
  String(
    (req.tools as { function?: { name?: string; description?: string } }[] | undefined)?.find(
      (t) => t.function?.name === 'generate_image',
    )?.function?.description,
  )
const executorRounds = (llm: ILocalOpenAI): IChatRequest[] =>
  llm.requests.filter((r) => stageOf(r) === 'executor')
const dataUrl = (bytes: Uint8Array, type = 'image/png') => `data:${type};base64,${base64Of(bytes)}`

// Distinct pictures, one per call (the image model answers them in turn).
const PICTURES = [pngOf(1024, 1024, 3000), pngOf(1024, 768, 3100), pngOf(512, 512, 3200)]

interface IStack {
  llm: ILocalOpenAI
  root: string
  image: ReturnType<typeof mockImageModel>
  open: (extra?: Partial<IAgentConfig>, model?: AgentModel) => Promise<IAgent>
}

const withStack = async (
  rounds: IScriptedReply[],
  body: (s: IStack) => Promise<void>,
  pictures: Uint8Array[] = PICTURES,
): Promise<void> => {
  const llm = await startLocalOpenAI(scriptOf(rounds))
  const root = await mkdtemp(path.join(tmpdir(), 'agent-media-view-'))
  let n = 0
  const image = mockImageModel(() => pictures[n++ % pictures.length])
  const agents: IAgent[] = []
  try {
    await body({
      llm,
      root,
      image,
      open: async (extra = {}, model = carrierAt(llm.baseURL)) => {
        const { media, ...rest } = extra
        const agent = await createAgent({
          clientName: 'media-view-test',
          model,
          mcpServers: {},
          maxIterations: 4,
          maxStepsPerTask: 6,
          logLevel: 'none',
          llmMaxRetries: 0,
          sandboxRoot: root,
          keepSandbox: true,
          ...rest,
          media: { imageModel: image.model, ...media },
        })
        agents.push(agent)
        return agent
      },
    })
  } finally {
    for (const a of agents) await a.close().catch(() => {})
    await llm.close()
    await rm(root, { recursive: true, force: true })
  }
}

// Everything a host can see of a run, as JSON: the picture must be in none of it.
const assertNoPicture = (what: string, value: unknown, bytes: Uint8Array[]): void => {
  const json = JSON.stringify(value)
  for (const b of bytes) {
    assert.ok(!json.includes(base64Of(b)), `${what}: carries a picture's base64`)
  }
  assert.ok(!json.includes('data:image/'), `${what}: carries a data URL`)
  assert.ok(!json.includes(GENERATED_PICTURE_NOTE), `${what}: carries the picture's note`)
}

const snapshotsOf = () => {
  const written: IRunSnapshot[] = []
  const keep = (s: IRunSnapshot) => {
    written.push(JSON.parse(JSON.stringify(s)) as IRunSnapshot)
  }
  const persistence: IPersistence = {
    onRunStart: keep,
    onStepComplete: keep,
    onRunComplete: keep,
  }
  return { written, persistence }
}

test('loop: the next executor request carries the picture in its own result - once; the one after it does not', async () => {
  await withStack([draw('a red kite'), draw('a blue kite')], async ({ llm, open, image }) => {
    const events: AgentEvent[] = []
    const snaps = snapshotsOf()
    const agent = await open({ persistence: snaps.persistence })
    const result = await agent.run({ input: 'draw two kites', onEvent: (e) => events.push(e) })
    assert.equal(image.calls.length, 2)
    const rounds = executorRounds(llm)
    assert.equal(rounds.length, 3)
    // The tool tells the model a picture may come, once.
    assert.match(descriptionOf(rounds[0]), /the picture itself in the result, ONCE/)
    // Round 0: nothing made yet.
    assert.deepEqual(picturesIn(rounds[0]), [])
    // Round 1: the first call's result carries the first picture, inline.
    const r1 = picturesIn(rounds[1])
    assert.deepEqual(r1, [[dataUrl(PICTURES[0])]])
    // Round 2: the first result has it no more (a line says it was shown), the second has its own.
    const r2 = picturesIn(rounds[2])
    assert.deepEqual(r2, [[], [dataUrl(PICTURES[1])]])
    const firstResult = JSON.stringify(rounds[2].messages.filter((m) => m.role === 'tool')[0])
    assert.ok(firstResult.includes('was shown to you once'), firstResult)
    // The note goes with the picture only.
    assert.ok(JSON.stringify(rounds[1].messages).includes('shown to you this once'))
    // Nothing else the model is sent carries it: not the synthesizer, not a later stage.
    for (const req of llm.requests.filter((r) => stageOf(r) !== 'executor')) {
      assertNoPicture(`${stageOf(req)} request`, req, PICTURES)
    }
    // Nor anything the host sees: events, the result (trace included), the snapshots.
    assertNoPicture('events', events, PICTURES)
    assertNoPicture('result', result, PICTURES)
    assertNoPicture('snapshots', snaps.written, PICTURES)
    // The tool's output is the path, as ever.
    const outputs = result.trace.flatMap((s) => s.toolCalls.map((c) => c.output))
    assert.equal(outputs.length, 2)
    for (const o of outputs) {
      assert.deepEqual(Object.keys(o as object).sort(), ['bytes', 'mediaType', 'path'])
    }
    // The file on disk is the original.
    const saved = (outputs[0] as { path: string }).path
    assert.deepEqual(new Uint8Array(await readFile(saved)), PICTURES[0])
  })
})

test('loop: a model whose adapter would send it as text, or with viewGenerated off, gets the path alone - the request as before', async () => {
  const baseline: string[] = []
  // Off on a model that could see it.
  await withStack([draw('a red kite')], async ({ llm, open }) => {
    const agent = await open({ media: { viewGenerated: false } })
    const result = await agent.run({ input: 'draw a kite' })
    for (const req of llm.requests) assertNoPicture('request', req, PICTURES)
    const [call] = result.trace[0].toolCalls
    assert.equal((call.output as { pictureNote?: string }).pictureNote, undefined)
    baseline.push(JSON.stringify(executorRounds(llm)[1].messages.filter((m) => m.role === 'tool')))
    // The tool says what it always said: the path, never the picture.
    const said = descriptionOf(executorRounds(llm)[0])
    assert.match(said, /never the picture itself/)
    assert.doesNotMatch(said, /ONCE/)
  })
  // OpenAI's Chat Completions under its own id: its adapter would stringify the picture - never,
  // even when the host says true; and the OpenAI-compatible endpoint as it comes.
  for (const [model, setting] of [
    [(u: string) => carrierAt(u, 'openai.chat', 'gpt-5'), true],
    [(u: string) => carrierAt(u, 'openai-compatible.chat', 'qwen-vl-max'), undefined],
    [
      (u: string) =>
        createOpenAICompatible({ name: 'plain', baseURL: u })('scripted') as AgentModel,
      true,
    ],
    // A text-only family on a carrier: not by default.
    [(u: string) => carrierAt(u, 'openai.responses', 'gpt-3.5-turbo'), undefined],
  ] as const) {
    await withStack([draw('a red kite')], async ({ llm, open }) => {
      const agent = await open(
        { media: setting === undefined ? {} : { viewGenerated: setting } },
        model(llm.baseURL),
      )
      const result = await agent.run({ input: 'draw a kite' })
      for (const req of llm.requests) assertNoPicture('request', req, PICTURES)
      const [call] = result.trace[0].toolCalls
      assert.equal((call.output as { pictureNote?: string }).pictureNote, undefined)
    })
  }
  // The host's true on a text-only family whose adapter carries it: shown.
  await withStack([draw('a red kite')], async ({ llm, open }) => {
    const agent = await open(
      { media: { viewGenerated: true } },
      carrierAt(llm.baseURL, 'openai.responses', 'gpt-3.5-turbo'),
    )
    await agent.run({ input: 'draw a kite' })
    assert.deepEqual(picturesIn(executorRounds(llm)[1]), [[dataUrl(PICTURES[0])]])
  })
  assert.equal(baseline.length, 1)
})

test('loop: a picture over the bounds is not shown without a way to make it smaller - the model is told; with the hook, the copy is', async () => {
  const huge = pngOf(3000, 2000, 4000)
  await withStack(
    [draw('a wide sea')],
    async ({ llm, open }) => {
      const agent = await open()
      const result = await agent.run({ input: 'draw the sea' })
      for (const req of llm.requests) assertNoPicture('request', req, [huge])
      const note = (result.trace[0].toolCalls[0].output as { pictureNote?: string }).pictureNote
      assert.match(String(note), /not shown to you \(3000x2000 px/)
      // The model reads why.
      assert.ok(JSON.stringify(executorRounds(llm)[1].messages).includes('not shown to you'))
    },
    [huge],
  )
  const copy = jpegOf(1500, 1000, 2500)
  const seen: IReferenceBounds[] = []
  await withStack(
    [draw('a wide sea')],
    async ({ llm, open }) => {
      const agent = await open({ media: { fitReference: fitTo(() => copy, seen) } })
      const result = await agent.run({ input: 'draw the sea' })
      assert.deepEqual(seen, [{ maxSide: MEDIA_VIEW_MAX_SIDE, maxBytes: MEDIA_VIEW_MAX_BYTES }])
      assert.deepEqual(picturesIn(executorRounds(llm)[1]), [[dataUrl(copy, 'image/jpeg')]])
      // Never the original, anywhere; and the file is the original.
      for (const req of llm.requests) {
        assert.ok(!JSON.stringify(req).includes(base64Of(huge)), 'the original was sent')
      }
      const out = result.trace[0].toolCalls[0].output as { path: string; pictureNote?: string }
      assert.equal(out.pictureNote, undefined)
      assert.deepEqual(new Uint8Array(await readFile(out.path)), huge)
    },
    [huge],
  )
})

test('loop: a step whose last round made the picture sends it nowhere - the next step starts without it', async () => {
  // One round per step: the call is the step's last round, so no request of that step follows.
  await withStack([draw('a red kite')], async ({ llm, open }) => {
    const agent = await open({ maxStepsPerTask: 1, maxIterations: 2 })
    await agent.run({ input: 'draw a kite' })
    for (const req of llm.requests) assertNoPicture('request', req, PICTURES)
  })
})

test('loop: a step holds at most four pictures for its model - a fifth made in the same round is not shown, and says so', async () => {
  const five: IScriptedReply = {
    toolCalls: ['one', 'two', 'three', 'four', 'five'].map((p) => ({
      name: 'generate_image',
      args: { prompt: `kite ${p}` },
    })),
  }
  const many = [0, 1, 2, 3, 4].map((i) => pngOf(256 + i, 256, 3000 + i))
  await withStack(
    [five],
    async ({ llm, open }) => {
      const agent = await open()
      const result = await agent.run({ input: 'draw five kites' })
      const shown = picturesIn(executorRounds(llm)[1])
      assert.equal(shown.flat().length, 4)
      const notes = result.trace[0].toolCalls.map(
        (c) => (c.output as { pictureNote?: string }).pictureNote,
      )
      assert.equal(notes.filter(Boolean).length, 1)
      assert.match(String(notes.find(Boolean)), /already holds as many pictures/)
    },
    many,
  )
})

test('loop: five calls of one round made smaller at once - still four shown: the cap is held again when the pictures are ready', async () => {
  const five: IScriptedReply = {
    toolCalls: [0, 1, 2, 3, 4].map((i) => ({
      name: 'generate_image',
      args: { prompt: `sea ${i}` },
    })),
  }
  const big = [0, 1, 2, 3, 4].map((i) => pngOf(3000 + i, 2000, 4000 + i))
  // Every call waits in the hook until all five are there: they pass the first check together.
  let arrived = 0
  let all: () => void = () => {}
  const together = new Promise<void>((resolve) => (all = resolve))
  const fitReference: MediaFitReference = async () => {
    arrived += 1
    if (arrived === 5) all()
    await together
    return { bytes: jpegOf(1500, 1000, 2500 + arrived) }
  }
  await withStack(
    [five],
    async ({ llm, open }) => {
      const agent = await open({ media: { fitReference } })
      const result = await agent.run({ input: 'draw five seas' })
      assert.equal(arrived, 5)
      assert.equal(picturesIn(executorRounds(llm)[1]).flat().length, 4)
      const notes = result.trace[0].toolCalls.map(
        (c) => (c.output as { pictureNote?: string }).pictureNote,
      )
      assert.equal(notes.filter(Boolean).length, 1)
    },
    big,
  )
})

// ── the call journal: a resume replays what had a picture in it ────────────────────────────────────

test('journal: the picture is never on record, and a resume replays the round that saw it - no divergence, no second image', async () => {
  const appends: IJournalEntry[] = []
  const saved = new Map<string, IRunSnapshot>()
  const keep = (s: IRunSnapshot) => {
    saved.set(s.runId, JSON.parse(JSON.stringify(s)) as IRunSnapshot)
  }
  const persistence: IPersistence = {
    onRunStart: keep,
    onStepComplete: keep,
    onRunResume: keep,
    onRunPark: keep,
    onRunComplete: keep,
    loadRun: (runId) => structuredClone(saved.get(runId) ?? null),
    journal: {
      append: async (_runId, entry) => {
        appends.push(JSON.parse(JSON.stringify(entry)) as IJournalEntry)
      },
      load: () => structuredClone(appends),
    },
  }
  const sent: unknown[] = []
  const tools = {
    send_card: tool({
      description: 'send_card: sends the picture (a write).',
      inputSchema: z.object({ to: z.string() }),
      execute: async (input) => {
        sent.push(input)
        return 'sent'
      },
    }),
  }
  const rounds: IScriptedReply[] = [
    draw('a birthday card'),
    { toolCalls: [{ name: 'send_card', args: { to: 'a@example.test' } }] },
  ]
  await withStack(rounds, async ({ llm, open, image }) => {
    const approval = (
      onRequest: (req: { toolName: string }) => unknown,
    ): Partial<IAgentConfig> => ({
      persistence,
      tools,
      toolApproval: { mode: 'ask-writes', onRequest: onRequest as never },
    })
    // The picture is allowed; the card waits for the person.
    const first = await open(
      approval((req) => (req.toolName === 'send_card' ? { park: true } : true)),
    )
    const parked = await first.run({ input: 'draw a card and send it' })
    const id = parked.parked?.items[0]?.id as string
    assert.ok(id, 'the write parked the run')
    // The round after the picture carried it.
    assert.deepEqual(picturesIn(executorRounds(llm)[1]), [[dataUrl(PICTURES[0])]])
    const before = llm.requests.length
    const events: AgentEvent[] = []
    const second = await open(approval(() => true))
    const [runId] = [...saved.keys()]
    const result = await second.run({
      input: '',
      resumeFromRunId: runId,
      answers: { [id]: true },
      onEvent: (e) => events.push(e),
    })
    assert.equal(result.parked, undefined)
    assert.deepEqual(sent, [{ to: 'a@example.test' }])
    // Replayed, not diverged: the two recorded executor rounds are not asked again, and the
    // picture is not made again.
    assert.equal(events.filter((e) => e.type === 'journal.diverged').length, 0)
    assert.equal(image.calls.length, 1)
    const resumed = llm.requests.slice(before)
    assert.ok(resumed.length > 0)
    assert.ok(
      resumed.every((r) => stageOf(r) !== 'executor' || roundOf(r) >= 2),
      'a recorded round was sent again',
    )
    // Nothing of the picture is on record.
    assertNoPicture('journal', appends, PICTURES)
    assertNoPicture('snapshots', [...saved.values()], PICTURES)
  })
})
