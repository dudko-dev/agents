import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createAgent,
  createFileTools,
  MemoryStore,
  VirtualFileSystem,
  type AgentEvent,
  type BrowserAgentConfig,
  type RunPersistence,
  type RunSnapshot,
} from '../dist/index.js'
import { base64Of, jpegOf, mockImageModel, pngOf } from './helpers/media-models.ts'
import { scriptedModel, stageOf, type CallInfo, type Reply } from './helpers/scripted-model.ts'

// media.viewGenerated in the browser core: the picture generate_image made is shown to the
// executor's model ONCE - an image part of that call's result in the next call - and nowhere
// else. A scripted language model (whose `provider` is what the capability checks read), a mock
// image model, an in-memory workspace. The rules themselves are the shared file's, tested in the
// Node package (tests/media-view.test.ts there).

const plan = JSON.stringify({
  thought: 'Draw it.',
  steps: [{ description: 'Draw it', expectedOutcome: 'a picture', suggestedTools: [] }],
})

// The executor draws once per prompt in `prompts`, one call per round, then answers.
const drawer =
  (prompts: string[]) =>
  (info: CallInfo): Reply => {
    switch (stageOf(info)) {
      case 'planner':
        return { text: plan }
      case 'executor': {
        const prompt = prompts[info.toolResults]
        return prompt && info.tools.includes('generate_image')
          ? { toolCalls: [{ name: 'generate_image', args: { prompt } }] }
          : { text: 'The picture is done.' }
      }
      case 'replanner':
        return { text: JSON.stringify({ mode: 'finish', reason: 'done' }) }
      default:
        return { text: 'Here it is.' }
    }
  }

type Part = {
  type: string
  toolName?: string
  output?: { type: string; value: unknown }
  text?: string
  mediaType?: string
  data?: { type: string; data: unknown }
}
type Message = { role: string; content: Part[] | string }

const bytesOf = (data: unknown): Uint8Array | undefined =>
  data instanceof Uint8Array
    ? data
    : typeof data === 'string'
      ? new Uint8Array(Buffer.from(data, 'base64'))
      : undefined

// The pictures of one call's generate_image results, one list per result in order.
const picturesIn = (info: CallInfo): Uint8Array[][] =>
  ((info.options.prompt ?? []) as Message[])
    .filter((m) => m.role === 'tool' && Array.isArray(m.content))
    .flatMap((m) => m.content as Part[])
    .filter((p) => p.type === 'tool-result' && p.toolName === 'generate_image')
    .map((p) =>
      p.output?.type === 'content'
        ? (p.output.value as Part[])
            .filter((v) => v.type === 'file')
            .map((v) => bytesOf(v.data?.data) as Uint8Array)
        : [],
    )

const executorCalls = (calls: CallInfo[]): CallInfo[] =>
  calls.filter((c) => stageOf(c) === 'executor')

const PICTURES = [pngOf(1024, 1024, 3_000), pngOf(1024, 768, 3_100)]

const recordingPersistence = () => {
  const written: unknown[] = []
  const keep = (s: RunSnapshot) => {
    written.push(JSON.parse(JSON.stringify(s)))
  }
  const persistence: RunPersistence = {
    onRunStart: keep,
    onStepComplete: keep,
    onRunComplete: keep,
  }
  return { written, persistence }
}

// Everything a host can see of a run, as JSON: the picture is in none of it.
const assertNoPicture = (what: string, value: unknown, pictures: Uint8Array[]) => {
  const json = JSON.stringify(value)
  for (const p of pictures) {
    assert.ok(!json.includes(base64Of(p).slice(0, 60)), `${what} carries a picture`)
  }
  assert.ok(!json.includes('shown to you this once'), `${what} carries the picture's note`)
}

const run = async (
  prompts: string[],
  as: { provider?: string; modelId?: string },
  extra: Partial<BrowserAgentConfig> = {},
  pictures: Uint8Array[] = PICTURES,
) => {
  const model = scriptedModel(drawer(prompts), as)
  let n = 0
  const image = mockImageModel(() => pictures[n++ % pictures.length])
  const vfs = new VirtualFileSystem({ memory: true })
  const memory = new MemoryStore()
  const snaps = recordingPersistence()
  const { media, ...rest } = extra
  const agent = await createAgent({
    model: model.model,
    tools: createFileTools(vfs),
    memory,
    persistence: snaps.persistence,
    ...rest,
    media: { imageModel: image.model, ...media },
  })
  const events: AgentEvent[] = []
  const result = await agent.run('draw kites', { onEvent: (e) => events.push(e) })
  return { model, image, vfs, memory, snaps, events, result }
}

const GEMINI = { provider: 'google.generative-ai', modelId: 'gemini-2.5-flash' }

test('view: the next executor call carries the picture in its own result - once; nothing else ever does', async () => {
  const r = await run(['a red kite', 'a blue kite'], GEMINI)
  const rounds = executorCalls(r.model.calls)
  assert.equal(rounds.length, 3)
  assert.deepEqual(picturesIn(rounds[0]), [])
  assert.deepEqual(picturesIn(rounds[1]), [[PICTURES[0]]])
  // The next call: the first result has it no more, the second carries its own.
  assert.deepEqual(picturesIn(rounds[2]), [[], [PICTURES[1]]])
  const prompt2 = JSON.stringify(rounds[2].options.prompt)
  assert.ok(prompt2.includes('was shown to you once'))
  // Not the planner, not the synthesizer, not the host: events, the result, checkpoints, memory.
  for (const c of r.model.calls.filter((c) => stageOf(c) !== 'executor')) {
    assertNoPicture(stageOf(c), c.options.prompt, PICTURES)
  }
  assertNoPicture('events', r.events, PICTURES)
  assertNoPicture('result', r.result, PICTURES)
  assertNoPicture('checkpoints', r.snaps.written, PICTURES)
  assertNoPicture('memory', await r.memory.load('default'), PICTURES)
  // The tool's output is the path; the workspace has the original.
  const out = r.result.trace[0].toolCalls[0].output as { path: string }
  assert.deepEqual(Object.keys(out).sort(), ['bytes', 'mediaType', 'path'])
  const file = await r.vfs.read(out.path)
  assert.deepEqual(new Uint8Array(Buffer.from(String(file?.content), 'base64')), PICTURES[0])
})

test('view: off for a model not known to read pictures, for an adapter that would send it as text, when switched off, in the prompted mode', async () => {
  for (const [as, extra] of [
    // Unknown provider: unknown = no.
    [{ provider: 'scripted' }, {}],
    // The host says the model reads no picture.
    [GEMINI, { vision: false }],
    [GEMINI, { inputs: { images: false } }],
    // Switched off.
    [GEMINI, { media: { viewGenerated: false } }],
    // Chat Completions would stringify it - even when the host says true.
    [{ provider: 'openai.chat', modelId: 'gpt-5' }, { media: { viewGenerated: true } }],
    [{ provider: 'openai-compatible.chat', modelId: 'qwen-vl' }, { vision: true }],
  ] as [{ provider: string; modelId?: string }, Partial<BrowserAgentConfig>][]) {
    const r = await run(['a red kite'], as, extra)
    for (const c of r.model.calls)
      assertNoPicture(JSON.stringify([as, extra]), c.options.prompt, PICTURES)
    const out = r.result.trace[0]?.toolCalls[0]?.output as { pictureNote?: string } | undefined
    assert.ok(out, JSON.stringify([as, extra]))
    assert.equal(out.pictureNote, undefined)
  }
  // The prompted tool mode is text: the tool runs, no picture goes anywhere.
  let drew = 0
  const prompted = scriptedModel((info) => {
    if (stageOf(info) === 'planner') {
      return { text: JSON.stringify({ reply: '', plan: ['Draw it'], ...JSON.parse(plan) }) }
    }
    if (stageOf(info) === 'executor' && drew++ === 0) {
      return {
        text: JSON.stringify({
          reply: '',
          actions: [{ tool: 'generate_image', args: { prompt: 'a red kite' } }],
        }),
      }
    }
    return { text: 'The picture is done.' }
  }, GEMINI)
  // Over the bounds: a step that held pictures for its model would say this one is not shown.
  const image = mockImageModel(() => pngOf(3_000, 2_000, 4_000))
  const agent = await createAgent({
    model: prompted.model,
    toolMode: 'prompted',
    tools: createFileTools(new VirtualFileSystem({ memory: true })),
    media: { imageModel: image.model },
  })
  const done = await agent.run('draw a kite')
  assert.equal(image.calls.length, 1, 'the tool ran')
  assert.equal(done.trace[0].toolCalls[0].ok, true)
  // Nothing is held for a model on the prompted path: the result is the path alone.
  assert.equal(
    (done.trace[0].toolCalls[0].output as { pictureNote?: string }).pictureNote,
    undefined,
  )
  for (const c of prompted.calls) {
    assertNoPicture('prompted', c.options.prompt, PICTURES)
  }
  // Claude through its own adapter: known to read pictures, on by default.
  const r = await run(['a red kite'], { provider: 'anthropic.messages', modelId: 'x' }, {})
  assert.deepEqual(picturesIn(executorCalls(r.model.calls)[1]), [[PICTURES[0]]])
})

test('view: over the bounds - not shown without a way to make it smaller, and the model is told; with the hook the copy is shown, never the original', async () => {
  const huge = pngOf(3_000, 2_000, 4_000)
  const r = await run(['a wide sea'], GEMINI, {}, [huge])
  for (const c of r.model.calls) assertNoPicture('call', c.options.prompt, [huge])
  const out = r.result.trace[0].toolCalls[0].output as { pictureNote?: string }
  assert.match(String(out.pictureNote), /not shown to you \(3000x2000 px/)
  assert.ok(
    JSON.stringify(executorCalls(r.model.calls)[1].options.prompt).includes('not shown to you'),
  )

  const copy = jpegOf(1_500, 1_000, 2_500)
  const seen: unknown[] = []
  const fitted = await run(
    ['a wide sea'],
    GEMINI,
    {
      media: {
        fitReference: async (_p, bounds) => {
          seen.push(bounds)
          return { bytes: copy }
        },
      },
    },
    [huge],
  )
  assert.deepEqual(seen, [{ maxSide: 1568, maxBytes: 3_932_160 }])
  assert.deepEqual(picturesIn(executorCalls(fitted.model.calls)[1]), [[copy]])
  for (const c of fitted.model.calls) {
    assert.ok(!JSON.stringify(c.options.prompt).includes(base64Of(huge).slice(0, 60)))
  }
})

test('view: a step holds at most four pictures for its model - a fifth made in the same round is not shown, and says so', async () => {
  const many = [0, 1, 2, 3, 4].map((i) => pngOf(256 + i, 256, 3_000 + i))
  let n = 0
  const model = scriptedModel((info) => {
    if (stageOf(info) === 'planner') return { text: plan }
    if (stageOf(info) === 'executor' && info.toolResults === 0) {
      return {
        toolCalls: many.map((_, i) => ({ name: 'generate_image', args: { prompt: `kite ${i}` } })),
      }
    }
    return { text: 'Done.' }
  }, GEMINI)
  const image = mockImageModel(() => many[n++])
  const agent = await createAgent({
    model: model.model,
    tools: createFileTools(new VirtualFileSystem({ memory: true })),
    media: { imageModel: image.model },
  })
  const result = await agent.run('draw five kites')
  assert.equal(picturesIn(executorCalls(model.calls)[1]).flat().length, 4)
  const notes = result.trace[0].toolCalls.map(
    (c) => (c.output as { pictureNote?: string }).pictureNote,
  )
  assert.equal(notes.filter(Boolean).length, 1)
  assert.match(String(notes.find(Boolean)), /already holds as many pictures/)
})
