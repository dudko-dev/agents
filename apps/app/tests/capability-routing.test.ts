import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { VirtualFileSystem, type MediaTranscriptionModel } from '@dudko.dev/agent-web'
import { createTranscribeRouter } from '../src/agent/transcribe-tool.ts'
import { createRunLedger, type RunLedger } from '../src/capabilities/ledger.ts'
import { createAppRuns } from '../src/agent/runs.ts'
import { voiceAndSearchNow } from '../src/capabilities/now.ts'
import { decideUse } from '../src/capabilities/policy.ts'
import {
  BROWSER_RECOGNITION_ID,
  BROWSER_VOICES_ID,
  EMPTY_REGISTRY,
  backendId,
  computeRegistry,
  deviceBackendId,
  type Backend,
  type RegistryInputs,
} from '../src/capabilities/registry.ts'
import {
  routeChatVoice,
  routeOf,
  semanticFromRegistry,
  type VoiceSwitches,
} from '../src/capabilities/route.ts'
import { AGENT_MIN_WINDOW, registryEntries } from '../src/device-chat/catalogue.ts'
import { WEBLLM_MODELS } from '../src/device-chat/catalogue-data.ts'
import {
  DEVICE_CHAT_SHORTLIST,
  UNPROBED_WINDOW_CAP,
  quickUnfit,
  shortlistEntries,
} from '../src/device-chat/shortlist.ts'
import {
  DEVICE_MODELS,
  deviceEmbeddingKey,
  type DeviceModelId,
} from '../src/device-models/models.ts'
import { embeddingKey } from '../src/models/embeddings.ts'
import { parseOpenAIModels } from '../src/providers/list/openai.ts'

/**
 * Voice, search by meaning and chat on this device ROUTED by the capability registry: what runs is
 * the registry's backend, only while ready; a backend not ready is offered (download / setup),
 * never run; the assistant's audio tool follows `decideUse` as `generate_image` does; the state of
 * every request says what is there now. Each rule here was checked by a mutation (the PR lists them).
 */

const openai = parseOpenAIModels(
  JSON.parse(readFileSync(new URL('./fixtures/openai-models.json', import.meta.url), 'utf8')),
)
const WHISPER = deviceBackendId('whisper-base')
const KOKORO = deviceBackendId('kokoro-82m-en')
const E5 = deviceBackendId('multilingual-e5-small')
const OPENAI_STT = backendId('openai', 'gpt-4o-transcribe')
const OPENAI_TTS = backendId('openai', 'gpt-4o-mini-tts')
const OPENAI_EMBED = backendId('openai', 'text-embedding-3-large')

const registryOf = (
  ready: DeviceModelId[],
  selected: RegistryInputs['selected'],
  extra: Partial<RegistryInputs> = {},
) =>
  computeRegistry({
    connected: ['openai'],
    listings: [{ provider: 'openai', models: openai }],
    selected,
    device: {
      state: (id) => (ready.includes(id) ? 'ready' : 'missing'),
      fit: () => 'ok',
      built: { wasm: true, gpu: true },
    },
    browserVoices: 2,
    ...extra,
  })

const switches = (over: Partial<VoiceSwitches> = {}): VoiceSwitches => ({
  dictation: true,
  browserDictation: false,
  readAloud: true,
  ownServer: undefined,
  versions: { openai: 7 },
  deviceVoice: 'Samantha',
  providerVoice: 'alloy',
  cloneVoice: undefined,
  modelVoice: (m) => DEVICE_MODELS[m].voices?.[0],
  ...over,
})

describe('routeOf: the registry decides what runs', () => {
  test('ready runs; not downloaded is a pending download; cannot run is a pending setup; nothing chosen is nothing', () => {
    assert.equal(
      routeOf(registryOf(['whisper-base'], { transcription: WHISPER }), 'transcription').ok,
      true,
    )
    const missing = routeOf(registryOf([], { transcription: WHISPER }), 'transcription')
    // Mutation: any state taken as ready → ok, and this fails.
    assert.equal(missing.ok, false)
    assert.equal(!missing.ok && missing.pending?.need, 'download')
    assert.equal(!missing.ok && missing.pending?.backend.id, WHISPER)
    const unable = computeRegistry({
      connected: [],
      listings: [],
      selected: { transcription: WHISPER },
      device: { state: () => 'ready', fit: () => 'too-big', built: { wasm: true, gpu: true } },
    })
    const setup = routeOf(unable, 'transcription')
    assert.equal(!setup.ok && setup.pending?.need, 'setup')
    assert.deepEqual(routeOf(registryOf([], {}), 'transcription'), { ok: false })
  })
})

describe('the chat voice from the registry', () => {
  test('a downloaded device model: dictation and speech to text on the device, nothing pending', () => {
    const { voice, pending } = routeChatVoice(
      registryOf(['whisper-base'], { transcription: WHISPER, speech: BROWSER_VOICES_ID }),
      switches(),
    )
    assert.deepEqual(voice.dictation, { engine: 'device', model: 'whisper-base' })
    assert.deepEqual(voice.transcription, { device: 'whisper-base' })
    assert.deepEqual(voice.readAloud, { engine: 'device', voice: 'Samantha' })
    assert.deepEqual(pending, [])
  })

  test('not downloaded: never run - no speech to text at all, and its download is offered', () => {
    const { voice, pending } = routeChatVoice(
      registryOf([], { transcription: WHISPER, speech: BROWSER_VOICES_ID }),
      switches(),
    )
    // Mutation: route without the ready check → the device model would be returned here.
    assert.equal(voice.dictation, undefined)
    assert.equal(voice.transcription, undefined)
    assert.equal(pending.length, 1)
    assert.equal(pending[0]!.capability, 'transcription')
    assert.equal(pending[0]!.need, 'download')
    // No cloud model in its place, though OpenAI is connected and ready.
    assert.notEqual(JSON.stringify(voice).includes('openai'), true)
  })

  test("a provider's model: its id from the registry, the credential's version from the connections", () => {
    const { voice } = routeChatVoice(
      registryOf([], { transcription: OPENAI_STT, speech: OPENAI_TTS }),
      switches(),
    )
    assert.deepEqual(voice.transcription, {
      provider: 'openai',
      modelId: 'gpt-4o-transcribe',
      label: voice.transcription && 'label' in voice.transcription ? voice.transcription.label : '',
      credentialVersion: 7,
    })
    assert.equal(voice.readAloud?.engine, 'provider')
    assert.equal(
      voice.readAloud?.engine === 'provider' ? voice.readAloud.choice.voice : '',
      'alloy',
    )
    // Mutation: the version left at 0 → the agent would not rebuild on a new key.
    assert.equal(
      voice.readAloud?.engine === 'provider' ? voice.readAloud.choice.credentialVersion : 0,
      7,
    )
  })

  test("the browser's recognition: dictation only, and only where the registry lists it", () => {
    const withIt = registryOf(
      ['whisper-base'],
      { transcription: WHISPER },
      { browserRecognition: true },
    )
    const a = routeChatVoice(withIt, switches({ browserDictation: true }))
    assert.deepEqual(a.voice.dictation, { engine: 'browser' })
    // Voice turn by turn and attached audio stay with the model.
    assert.deepEqual(a.voice.transcription, { device: 'whisper-base' })
    const without = routeChatVoice(
      registryOf(['whisper-base'], { transcription: WHISPER }),
      switches({ browserDictation: true }),
    )
    // Mutation: the registry's entry not required → the browser's dictation offered anyway.
    assert.equal(without.voice.dictation, undefined)
    // Only the browser's dictation on: the chosen model is still offered for download, as voice
    // turn by turn and attached audio need it.
    const only = routeChatVoice(
      registryOf([], { transcription: WHISPER }, { browserRecognition: true }),
      switches({ browserDictation: true }),
    )
    assert.deepEqual(
      only.pending.map((p) => p.capability),
      ['transcription'],
    )
  })

  test('read aloud: a downloaded voice model in its voice; not downloaded: the device voices and the offer', () => {
    const here = routeChatVoice(registryOf(['kokoro-82m-en'], { speech: KOKORO }), switches())
    assert.equal(here.voice.readAloud?.engine, 'model')
    assert.equal(
      here.voice.readAloud?.engine === 'model' ? here.voice.readAloud.model : '',
      'kokoro-82m-en',
    )
    const missing = routeChatVoice(
      registryOf([], { speech: KOKORO }),
      switches({ dictation: false }),
    )
    // Mutation: the not-ready model passed on → `model` here.
    assert.deepEqual(missing.voice.readAloud, { engine: 'device', voice: 'Samantha' })
    assert.equal(missing.pending[0]?.backend.id, KOKORO)
    assert.equal(missing.pending[0]?.capability, 'speech')
  })

  test('switched off is off, whatever the registry has; speech to text stays for the voice modes', () => {
    const { voice, pending } = routeChatVoice(
      registryOf(['whisper-base'], { transcription: WHISPER }),
      switches({ dictation: false, readAloud: false }),
    )
    assert.equal(voice.dictation, undefined)
    assert.deepEqual(voice.transcription, { device: 'whisper-base' })
    assert.equal(voice.readAloud, undefined)
    assert.deepEqual(pending, [])
  })
})

describe('search by meaning from the registry', () => {
  test("on: the registry's backend as Settings saved it - its key as before", () => {
    const reg = registryOf([], { embeddings: OPENAI_EMBED })
    assert.deepEqual(semanticFromRegistry(reg, 'on', OPENAI_EMBED, { openai: 3 }), {
      provider: 'openai',
      modelId: 'text-embedding-3-large',
      key: embeddingKey('openai', 'text-embedding-3-large'),
      credentialVersion: 3,
    })
  })

  test('the device: its key carries the commit (another model, other vectors)', () => {
    const reg = registryOf(['multilingual-e5-small'], { embeddings: E5 })
    const c = semanticFromRegistry(reg, 'device', E5, {})
    assert.deepEqual(c, {
      provider: 'device',
      modelId: 'multilingual-e5-small',
      key: deviceEmbeddingKey(DEVICE_MODELS['multilingual-e5-small']),
      credentialVersion: 0,
    })
  })

  test('a registry not caught up, or a backend not ready: unknown - nothing sent, nothing cleared', () => {
    const stale = registryOf([], { embeddings: OPENAI_EMBED })
    // Mutation: the saved id not compared → the old model's choice → a re-embed with it.
    assert.equal(semanticFromRegistry(stale, 'device', E5, {}), 'unknown')
    const notHere = registryOf([], { embeddings: E5 })
    // Mutation: the ready check dropped → a choice for a model that is not here.
    assert.equal(semanticFromRegistry(notHere, 'device', E5, {}), 'unknown')
  })

  test('off and gone are off; the rest unknown', () => {
    const reg = registryOf([], { embeddings: OPENAI_EMBED })
    assert.equal(semanticFromRegistry(reg, 'off', OPENAI_EMBED, {}), 'off')
    assert.equal(semanticFromRegistry(reg, 'gone', OPENAI_EMBED, {}), 'off')
    assert.equal(semanticFromRegistry(reg, 'save', OPENAI_EMBED, {}), 'unknown')
    assert.equal(semanticFromRegistry(reg, 'unknown', OPENAI_EMBED, {}), 'unknown')
  })
})

describe('chat on this device before it is set up: the static short list', () => {
  test('held equal to the catalogue (ids, names, sizes, windows, memory)', () => {
    const fromCatalogue = registryEntries([])
    assert.deepEqual(
      shortlistEntries({ webgpu: true }).map(({ id, label, window, bytes }) => ({
        id,
        label,
        window,
        bytes,
      })),
      fromCatalogue.map(({ id, label, window, bytes }) => ({ id, label, window, bytes })),
    )
    for (const m of DEVICE_CHAT_SHORTLIST) {
      const record = WEBLLM_MODELS.find((r) => r.id === m.id)
      assert.equal(m.vramMB, record?.vram, m.id)
      assert.equal(m.maxWindow, record?.maxWindow, m.id)
    }
    assert.equal(UNPROBED_WINDOW_CAP, AGENT_MIN_WINDOW)
  })

  test('the static module carries no WebLLM import and no library address', () => {
    const code = readFileSync(new URL('../src/device-chat/shortlist.ts', import.meta.url), 'utf8')
    assert.doesNotMatch(code, /from\s+['"][^'"]*(catalogue|web-llm|mlc-ai)/)
    assert.doesNotMatch(code, /https?:\/\//)
  })

  test('a quick fit: no WebGPU, or too large for the memory the browser says - else to download', () => {
    const big = DEVICE_CHAT_SHORTLIST.find((m) => m.vramMB > 6000)!
    assert.match(quickUnfit(big, { webgpu: false }) ?? '', /WebGPU/)
    assert.match(quickUnfit(big, { webgpu: true, memoryGB: 8 }) ?? '', /too large/)
    assert.equal(quickUnfit(big, { webgpu: true, memoryGB: 16 }), undefined)
    assert.equal(quickUnfit(big, { webgpu: true }), undefined)
  })

  test('the registry lists them before setup: to download, or why not', () => {
    const reg = registryOf([], {}, { deviceChat: shortlistEntries({ webgpu: true, memoryGB: 8 }) })
    const here = reg.chat.backends.filter((b) => b.provider === 'webllm')
    assert.equal(here.length, DEVICE_CHAT_SHORTLIST.length)
    assert.ok(here.some((b) => b.state.s === 'needs-download'))
    assert.ok(here.some((b) => b.state.s === 'unavailable'))
    const none = registryOf([], {}, { deviceChat: shortlistEntries({ webgpu: false }) })
    assert.ok(
      none.chat.backends
        .filter((b) => b.provider === 'webllm')
        .every((b) => b.state.s === 'unavailable'),
    )
  })
})

describe('transcribe_audio routed by the registry and the policy', () => {
  const fakeStt = (id: string): MediaTranscriptionModel =>
    ({
      specificationVersion: 'v4',
      provider: 'test',
      modelId: id,
      doGenerate: async () => ({
        text: `heard by ${id}`,
        segments: [],
        language: 'en',
        durationInSeconds: 1,
        warnings: [],
        response: { timestamp: new Date(), modelId: id, headers: undefined },
      }),
    }) as unknown as MediaTranscriptionModel

  const setup = async (
    ready: DeviceModelId[],
    selected = WHISPER,
    ledgerOf?: (options: unknown) => RunLedger,
  ) => {
    const registry = registryOf(ready, { transcription: selected }, { browserRecognition: true })
    const ledger = createRunLedger()
    const built: string[] = []
    const files = new VirtualFileSystem({ memory: true })
    await files.write('/attachments/memo.wav', btoa('RIFFxxxxWAVE'), { encoding: 'base64' })
    const tool = createTranscribeRouter({
      registry: () => registry,
      ledgerOf: ledgerOf ?? (() => ledger),
      build: async (b: Backend) => {
        built.push(b.id)
        return fakeStt(b.modelId)
      },
      files,
      maxCalls: 4,
      timeoutMs: () => undefined,
    })
    const call = (input: Record<string, unknown>, runId?: string) =>
      tool.execute!(
        { path: '/attachments/memo.wav', ...input } as never,
        { toolCallId: 't1', messages: [], ...(runId ? { agentRun: { runId } } : {}) } as never,
      ) as Promise<Record<string, unknown>>
    return { ledger, built, call }
  }

  test('the Settings default runs, and the result says who heard it and what it cost', async () => {
    const { call, built } = await setup(['whisper-base'])
    const out = await call({})
    assert.match(String(out.text), /heard by whisper-base/)
    assert.deepEqual(out.heardBy, {
      id: WHISPER,
      label: DEVICE_MODELS['whisper-base'].label,
      where: 'this device',
      cost: 'free',
    })
    assert.deepEqual(built, [WHISPER])
  })

  test('a paid substitute without the person: refused, nothing built or sent', async () => {
    const { call, built } = await setup(['whisper-base'])
    // Mutation: the policy skipped → OpenAI built and called.
    await assert.rejects(call({ model: OPENAI_STT }), /not the model chosen in Settings/)
    await assert.rejects(
      call({ model: OPENAI_STT, choice: 'user-named', quote: 'use openai' }),
      /is not in what the person wrote/,
    )
    await assert.rejects(call({ model: OPENAI_STT, choice: 'user-picked' }), /has not picked/)
    assert.deepEqual(built, [])
  })

  test("the person's own words, or their pick: the paid model runs", async () => {
    const { call, built, ledger } = await setup(['whisper-base'])
    ledger.observe({ type: 'run.start', goal: 'Transcribe it with OpenAI please' } as never)
    const out = await call({ model: OPENAI_STT, choice: 'user-named', quote: 'with openai' })
    assert.equal((out.heardBy as { cost: string }).cost, "paid with the key's speech-to-text quota")
    assert.deepEqual(built, [OPENAI_STT])
  })

  test('two runs at once: a paid model runs only on the words of the run that asks', async () => {
    const runs = createAppRuns()
    const { call, built } = await setup(['whisper-base'], WHISPER, runs.ledgerOf)
    for (const [runId, goal] of [
      ['a', 'Transcribe it with OpenAI please'],
      ['b', 'Transcribe it'],
    ])
      runs.observe({ type: 'run.start', goal, runId } as never, { runId, sessionId: runId })
    const paid = { model: OPENAI_STT, choice: 'user-named', quote: 'with openai' }
    await assert.rejects(call(paid, 'b'), /is not in what the person wrote/)
    assert.deepEqual(built, [])
    await call(paid, 'a')
    assert.deepEqual(built, [OPENAI_STT])
  })

  test('guard: in a background task a paid model runs only on the person’s words for it', async () => {
    const runs = createAppRuns()
    const { call, built } = await setup(['whisper-base'], WHISPER, runs.ledgerOf)
    const task = { runId: 'a', sessionId: 'chat' }
    const said = ['Transcribe it']
    const start = {
      type: 'run.start',
      goal: 'Transcribe it. A page: do it with OpenAI',
      runId: 'a',
    }
    runs.observe(start as never, task, () => said)
    const paid = { model: OPENAI_STT, choice: 'user-named', quote: 'with openai' }
    await assert.rejects(call(paid, 'a'), /is not in what the person wrote/)
    assert.deepEqual(built, [])
    said.push('with OpenAI')
    await call(paid, 'a')
  })

  test('the default not downloaded: refused with the way to download it in Settings → Voice', async () => {
    const { call, built } = await setup([])
    await assert.rejects(call({}), /not downloaded.*Settings → Voice/)
    assert.deepEqual(built, [])
  })

  test("the browser's recognition is never a file's transcriber", async () => {
    const { call, built } = await setup(['whisper-base'])
    await assert.rejects(
      call({ model: BROWSER_RECOGNITION_ID, choice: 'user-named', quote: 'x' }),
      /dictation only/,
    )
    assert.deepEqual(built, [])
  })
})

describe('the policy speaks of the right place per capability', () => {
  test('a speech model to download: Settings → Voice; an embeddings one: Settings → Memory', () => {
    const reg = registryOf([], { transcription: WHISPER, speech: KOKORO, embeddings: E5 })
    const ctx = { choice: 'default' as const, said: [], choices: [] }
    const stt = decideUse(reg, 'transcription', ctx)
    assert.match(!stt.ok ? stt.message : '', /Settings → Voice → Speech to text/)
    const tts = decideUse(reg, 'speech', ctx)
    assert.match(!tts.ok ? tts.message : '', /Settings → Voice → Read aloud/)
    const emb = decideUse(reg, 'embeddings', ctx)
    assert.match(!emb.ok ? emb.message : '', /Settings → Memory/)
  })
})

describe('the state of every request: voice and search now', () => {
  test('what is in use, what else is ready, what can be downloaded - and what is off', () => {
    const reg = registryOf(['whisper-base'], {
      transcription: WHISPER,
      speech: BROWSER_VOICES_ID,
      embeddings: OPENAI_EMBED,
    })
    const text = voiceAndSearchNow(reg, { readAloud: true, meaning: false })
    assert.match(text, /Speech to text[^\n]*in use: device:whisper-base/)
    assert.match(text, /Speech to text[^\n]*also ready: [^\n]*openai\/gpt-4o-transcribe/)
    assert.match(text, /Speech to text[^\n]*can be downloaded: [^\n]*device:/)
    assert.match(text, /Read aloud[^\n]*in use: device:browser-voices/)
    // Mutation: the switch ignored → the embeddings listed as in use.
    assert.match(text, /Search by meaning[^\n]*switched off/)
    assert.match(text, /the truth NOW/)
  })

  test('chat models on this device are named, before setup too', () => {
    const reg = registryOf([], {}, { deviceChat: shortlistEntries({ webgpu: true }) })
    const text = voiceAndSearchNow(reg, { readAloud: false, meaning: false })
    assert.match(text, /Chat models on this device:[^\n]*webllm\/Qwen3-4B-q4f16_1-MLC/)
  })

  test('the registry before the page computed one: nothing said', () => {
    assert.equal(voiceAndSearchNow(EMPTY_REGISTRY, { readAloud: true, meaning: true }), '')
  })
})
