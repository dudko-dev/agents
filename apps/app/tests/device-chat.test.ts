import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { contextWindowOf, selectToolMode } from '@dudko.dev/agent-web'
import { prebuiltAppConfig } from '@mlc-ai/web-llm'
import { WEBLLM_MODELS, WEBLLM_VERSION } from '../src/device-chat/catalogue-data.ts'
import {
  SHORTLIST,
  SMALL_GPU_BUFFER,
  UNKNOWN_MEMORY_MB,
  appConfigFor,
  buildOf,
  deviceModels,
  fitOf,
  labelOf,
  licenceOf,
  otherRows,
  recordOf,
  shortlistRows,
  type GpuInfo,
} from '../src/device-chat/catalogue.ts'
import { LICENCES_CHECKED, MODEL_LICENCES } from '../src/device-chat/licence-data.ts'
import {
  DEVICE_CACHES,
  askPersistence,
  deleteAllDeviceModels,
  deleteDeviceModel,
  deviceStates,
  downloadMarkOf,
  downloadedModels,
  filesBase,
  markDownloaded,
} from '../src/device-chat/cache.ts'
import { createEngineSlot } from '../src/device-chat/engine.ts'
import {
  DownloadGateError,
  guardFetch,
  guardedCache,
  namespacedCaches,
} from '../src/device-chat/gate.ts'
import { WEBLLM_MIN_LIMITS, probeGpu } from '../src/device-chat/gpu.ts'
import { downloadModel, stopWorker, workerStarted } from '../src/device-chat/client.ts'
import { createDeviceModel } from '../src/device-chat/model.ts'
import { PROVIDER_HANDLE } from '../src/agent/helpers.ts'
import { checkKeys } from '../src/backup/read.ts'
import { restoreBackup, type RestoreChoice } from '../src/backup/restore.ts'
import { acrossPicks, providerPicks } from '../src/models/rank.ts'
import { resolveRoles, runFacts } from '../src/models/roles.ts'
import { pickTiers } from '../src/models/tiers.ts'
import { onDeviceClass, setOnDeviceName, webllm } from '../src/providers/webllm.ts'
import { PROVIDERS } from '../src/providers/registry.ts'
import { parseAnthropicModels } from '../src/providers/list/anthropic.ts'
import { parseLocalModels } from '../src/providers/list/local.ts'
import {
  ON_DEVICE_PROVIDERS,
  PROVIDER_KINDS,
  isOnDeviceProvider,
  type ProviderId,
} from '../src/providers/types.ts'
import { deleteAppCaches } from '../src/state/wipe.ts'
import { STORAGE } from '../src/storage.ts'
import { DEVICE_DOWNLOADED, DEVICE_WINDOWS } from './helpers/device-chat.ts'
import { CHAT_RUNTIME_BYTES, syncChatRuntimeOffline } from '../src/device-chat/offline.ts'
import { DEVICE_CHAT_DOWNLOADS_CACHE, installList, type ShellPlan } from '../src/pwa/sw-core.ts'

/**
 * "Chat on this device" (WebLLM): the catalogue and what is shown, the WebGPU gate, the worker's
 * download gate (nothing fetched before the person's yes, then only the model's own files), its
 * one engine, the app's own cache names and the exact models downloaded, every wait that ends,
 * backups and "Delete everything", and that Auto never puts an on-device model in a role while a
 * cloud or native one is connected. Nothing here downloads a model - nothing here makes a request.
 */

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'))

const GPU_F16: GpuInfo = { f16: true, maxBufferSize: 4 * 1024 ** 3, memoryMB: 8192 }
const GPU_F32: GpuInfo = { f16: false, maxBufferSize: 4 * 1024 ** 3, memoryMB: 8192 }
/** A phone's GPU in a browser that says nothing of the memory (Safari on an iPhone). */
const PHONE: GpuInfo = { f16: true, maxBufferSize: 256 * 1024 ** 2 }
/** A desktop browser that says nothing of the memory (Safari on a Mac, Firefox). */
const NO_MEMORY: GpuInfo = { f16: true, maxBufferSize: 4 * 1024 ** 3 }

describe('the catalogue', () => {
  test('the data is the installed WebLLM’s: every chat model, its memory, window, library and source', async () => {
    const pkg = JSON.parse(
      readFileSync(
        new URL('../node_modules/@mlc-ai/web-llm/package.json', import.meta.url),
        'utf8',
      ),
    ) as { version: string }
    assert.equal(WEBLLM_VERSION, pkg.version, 'run scripts/webllm-catalogue.mjs')
    const chat = prebuiltAppConfig.model_list.filter((r) => !r.model_type)
    assert.deepEqual(
      WEBLLM_MODELS.map((r) => r.id),
      chat.map((r) => r.model_id),
    )
    for (const r of chat) {
      const ours = recordOf(r.model_id)!
      assert.equal(ours.repo, r.model, r.model_id)
      assert.equal(ours.lib, r.model_lib, r.model_id)
      assert.equal(ours.vram, Math.round(r.vram_required_MB ?? 0), r.model_id)
      assert.equal(ours.low, Boolean(r.low_resource_required), r.model_id)
      assert.equal(ours.window, r.overrides?.context_window_size ?? 4096, r.model_id)
      assert.ok(ours.download > 10_000_000, `${r.model_id}: a download size`)
      // The weights from Hugging Face, the library (WebAssembly) from GitHub - nowhere else.
      assert.match(ours.repo, /^https:\/\/huggingface\.co\/[\w.-]+\/[\w.-]+$/)
      assert.match(
        ours.lib,
        /^https:\/\/raw\.githubusercontent\.com\/mlc-ai\/binary-mlc-llm-libs\/.+\.wasm$/,
      )
      // A build that needs the GPU's 16-bit floats says so: never offered to a GPU without them.
      if ((r.required_features ?? []).includes('shader-f16') || /q\df16/.test(r.model_id))
        assert.equal(ours.f16, true, r.model_id)
    }
    // No embedding or vision model: chat only.
    assert.ok(!WEBLLM_MODELS.some((r) => /embed|vision/i.test(r.id)))
    // WebLLM's catalogue pins no hash of any file (what the README's "Trust" says).
    assert.equal(chat.filter((r) => r.integrity).length, 0)
  })

  test('the short list: six models of about 4B and up (no tiny chat model), both builds, each with its licence named', () => {
    assert.equal(SHORTLIST.length, 6)
    for (const p of SHORTLIST) {
      const f16 = recordOf(p.f16)
      const f32 = recordOf(p.f32)
      assert.ok(f16 && f32, p.key)
      assert.equal(f16.f16, true, p.f16)
      assert.equal(f32.f16, false, p.f32)
      // Big enough to drive the agent (the owner's call: no tiny chat model), small enough for a
      // desktop GPU: 3.4 to 6.5 GB of GPU memory in 16-bit.
      assert.ok(f16.vram >= 3400 && f16.vram < 6500 && f32.vram < 8000, p.key)
      assert.doesNotMatch(p.f16, /-(0\.\d|1|1\.\d|2|3)B-/, `${p.key}: not a tiny model`)
      for (const r of [f16, f32]) {
        const l = licenceOf(r)
        assert.match(l.url, /^https:\/\//, r.id)
        assert.ok((l.name ?? '').length > 2, r.id)
        assert.equal(l.commercial, undefined, `${r.id}: commercial use allowed`)
      }
    }
    // None of them on a phone whose browser says nothing of its memory (the small ones are under
    // "Show all" there).
    assert.equal(shortlistRows(PHONE).filter((r) => r.fit === 'ok').length, 0)
    assert.ok(otherRows(PHONE).some((r) => r.fit === 'ok'))
    // Qwen2.5 3B is under Qwen's research licence, not Apache: not on the short list.
    assert.ok(!SHORTLIST.some((p) => /Qwen2\.5-3B/.test(p.f16)))
    assert.deepEqual(
      SHORTLIST.map((p) => licenceOf(recordOf(p.f16)!).name),
      [
        'Apache-2.0',
        'MIT',
        'Apache-2.0',
        'Llama 3.1 Community License',
        'Apache-2.0',
        'Apache-2.0',
      ],
    )
  })

  test('every model’s licence is what its card says: read live, recorded, pinned (mutation: a name of its own → fails)', () => {
    const record = fixture('device-chat/licences.json') as {
      checked: string
      source: string
      models: Record<string, { license?: string; license_name?: string }>
    }
    // The record: its date and source, every model of the catalogue - and the app's data is it.
    assert.match(record.checked, /^\d{4}-\d{2}-\d{2}$/)
    assert.equal(record.checked, LICENCES_CHECKED)
    assert.match(
      record.source,
      /^https:\/\/huggingface\.co\/api\/models\/<repo>\?expand\[\]=cardData /,
    )
    assert.deepEqual(Object.keys(record.models).sort(), WEBLLM_MODELS.map((r) => r.id).sort())
    assert.deepEqual(MODEL_LICENCES, record.models)
    // What each row shows, by this test's own reading of the card's ids.
    const NAMES: Record<string, string> = {
      'apache-2.0': 'Apache-2.0',
      mit: 'MIT',
      gemma: 'Gemma Terms of Use',
      llama2: 'Llama 2 Community License',
      llama3: 'Meta Llama 3 Community License',
      'llama3.1': 'Llama 3.1 Community License',
      'llama3.2': 'Llama 3.2 Community License',
      'qwen-research': 'Qwen Research License',
      'lfm1.0': 'LFM Open License v1.0',
    }
    const counts: Record<string, number> = {}
    for (const r of WEBLLM_MODELS) {
      const card = record.models[r.id]
      const key = card.license === 'other' ? card.license_name : card.license
      const shown = licenceOf(r)
      assert.equal(shown.name, key ? NAMES[key] : undefined, r.id)
      const k = shown.name ?? '(its card)'
      counts[k] = (counts[k] ?? 0) + 1
    }
    assert.deepEqual(counts, {
      'Apache-2.0': 92,
      MIT: 22,
      'Gemma Terms of Use': 13,
      'Meta Llama 3 Community License': 11,
      'Llama 3.2 Community License': 6,
      'Llama 3.1 Community License': 5,
      'Llama 2 Community License': 5,
      'Qwen Research License': 4,
      'LFM Open License v1.0': 4,
      '(its card)': 5,
    })
  })

  test('custom licences named and linked as their cards link them; a limit on commercial use in the row (mutations: no flag / a relative link kept → fail)', () => {
    const of = (id: string) => licenceOf(recordOf(id)!)
    assert.deepEqual(of('Qwen2.5-3B-Instruct-q4f16_1-MLC'), {
      name: 'Qwen Research License',
      url: 'https://huggingface.co/Qwen/Qwen2.5-3B-Instruct/blob/main/LICENSE',
      commercial: 'no',
    })
    assert.equal(of('Qwen2.5-Coder-3B-Instruct-q4f32_1-MLC').commercial, 'no')
    // A relative link is a file of the repository whose card was read.
    assert.deepEqual(of('LFM2.5-350M-q4f16_1-MLC'), {
      name: 'LFM Open License v1.0',
      url: 'https://huggingface.co/mlc-ai/LFM2.5-350M-q4f16_1-MLC/blob/main/LICENSE',
      commercial: 'limited',
    })
    // A licence the card names without a link: the card itself.
    assert.deepEqual(of('Llama-3.2-3B-Instruct-q4f16_1-MLC'), {
      name: 'Llama 3.2 Community License',
      url: 'https://huggingface.co/meta-llama/Llama-3.2-3B-Instruct',
    })
    assert.deepEqual(of('gemma-2-2b-it-q4f16_1-MLC'), {
      name: 'Gemma Terms of Use',
      url: 'https://huggingface.co/google/gemma-2-2b-it',
    })
    // What the card says, even where one would guess otherwise: Gemma 4's card says Apache-2.0
    // and links Google's Gemma 4 licence page.
    assert.deepEqual(of('gemma-4-E2B-it-q4f16_1-MLC'), {
      name: 'Apache-2.0',
      url: 'https://ai.google.dev/gemma/docs/gemma_4_license',
    })
    // `other` with no name, or no licence at all: none named, the card linked.
    assert.deepEqual(of('stablelm-2-zephyr-1_6b-q4f16_1-MLC'), {
      url: 'https://huggingface.co/stabilityai/stablelm-2-zephyr-1_6b',
    })
    assert.deepEqual(of('WizardMath-7B-V1.1-q4f16_1-MLC'), {
      url: 'https://huggingface.co/WizardLMTeam/WizardMath-7B-V1.1',
    })
    // Only those two licences limit commercial use.
    const limited = WEBLLM_MODELS.filter((r) => licenceOf(r).commercial).map((r) => r.id)
    assert.deepEqual(limited.sort(), [
      'LFM2.5-1.2B-Instruct-q4f16_1-MLC',
      'LFM2.5-1.2B-Instruct-q4f32_1-MLC',
      'LFM2.5-350M-q4f16_1-MLC',
      'LFM2.5-350M-q4f32_1-MLC',
      'Qwen2.5-3B-Instruct-q4f16_1-MLC',
      'Qwen2.5-3B-Instruct-q4f32_1-MLC',
      'Qwen2.5-Coder-3B-Instruct-q4f16_1-MLC',
      'Qwen2.5-Coder-3B-Instruct-q4f32_1-MLC',
    ])
    // Every row carries its licence, and says a limit on commercial use in the row itself.
    const qwen = otherRows(GPU_F16).find((r) => r.record.id === 'Qwen2.5-3B-Instruct-q4f16_1-MLC')
    assert.equal(qwen?.licence.commercial, 'no')
    // The screen hands each row's licence - and its commercial limit - to the React package's
    // `<DeviceModels>`, which says it in the row and in the consent, above its Download button
    // (that package's tests/device-models.test.ts; the e2e reads both).
    const ui = read('ui/OnDeviceSetup.tsx')
    assert.match(ui, /<DeviceModels\b/)
    assert.match(ui, /commercial: row\.licence\.commercial/)
    assert.match(ui, /url: row\.licence\.url/)
  })

  test('every model’s name, from its id: no build left in it, unique on every GPU (mutations: the id shown / the bits tag dropped → fail)', () => {
    for (const r of WEBLLM_MODELS) {
      const name = labelOf(r.id)
      assert.doesNotMatch(name, /-MLC$|MLC|q\d+f\d+|_\d/, r.id)
      assert.ok(name.length >= 4 && name === name.trim(), r.id)
    }
    // The two maths of one model share its name (one of them is offered: the GPU's); everything
    // else has a name of its own - among each maths' builds, over the whole catalogue.
    for (const f16 of [true, false]) {
      const names = WEBLLM_MODELS.filter((r) => r.f16 === f16).map((r) => labelOf(r.id))
      assert.equal(new Set(names).size, names.length, `unique among the ${f16 ? 16 : 32}-bit maths`)
    }
    // And what a person sees on either GPU: every row's name once.
    for (const gpu of [GPU_F16, GPU_F32, PHONE, NO_MEMORY]) {
      const names = [...shortlistRows(gpu), ...otherRows(gpu)].map((r) => r.label)
      assert.equal(new Set(names).size, names.length)
    }
    const NAMES: [string, string][] = [
      ['Qwen3-1.7B-q4f16_1-MLC', 'Qwen3 1.7B'],
      ['Qwen3-1.7B-q4f32_1-MLC', 'Qwen3 1.7B'],
      ['Qwen2.5-3B-Instruct-q4f16_1-MLC', 'Qwen2.5 3B Instruct'],
      ['Qwen2.5-Coder-3B-Instruct-q4f32_1-MLC', 'Qwen2.5 Coder 3B Instruct'],
      ['Phi-3.5-mini-instruct-q4f16_1-MLC', 'Phi 3.5 mini Instruct'],
      ['Phi-3.5-mini-instruct-q4f16_1-MLC-1k', 'Phi 3.5 mini Instruct (1k)'],
      ['gemma-2-2b-it-q4f16_1-MLC', 'Gemma 2 2B Instruct'],
      ['gemma-2-2b-jpn-it-q4f16_1-MLC', 'Gemma 2 2B Japanese Instruct'],
      ['gemma3-1b-it-q4f16_1-MLC', 'Gemma 3 1B Instruct'],
      ['gemma-4-E2B-it-q4f16_1-MLC', 'Gemma 4 E2B Instruct'],
      ['Llama-2-7b-chat-hf-q4f16_1-MLC', 'Llama 2 7B Chat'],
      ['Llama-3.1-70B-Instruct-q3f16_1-MLC', 'Llama 3.1 70B Instruct (3-bit)'],
      ['Qwen2.5-0.5B-Instruct-q0f16-MLC', 'Qwen2.5 0.5B Instruct (16-bit)'],
      ['stablelm-2-zephyr-1_6b-q4f32_1-MLC-1k', 'StableLM 2 Zephyr 1.6B (1k)'],
      ['phi-1_5-q4f16_1-MLC', 'Phi 1.5'],
      ['LFM2.5-350M-q4f16_1-MLC', 'LFM2.5 350M'],
      ['Mistral-7B-Instruct-v0.3-q4f16_1-MLC', 'Mistral 7B Instruct v0.3'],
    ]
    for (const [id, name] of NAMES) {
      assert.ok(recordOf(id), id)
      assert.equal(labelOf(id), name, id)
    }
    // The build, as the row's note says it.
    assert.deepEqual(buildOf('Qwen3-1.7B-q4f16_1-MLC'), { bits: 4, window1k: false, math32: false })
    assert.deepEqual(buildOf('Llama-3-8B-Instruct-q4f32_1-MLC-1k'), {
      bits: 4,
      window1k: true,
      math32: true,
    })
    assert.equal(buildOf('Qwen2.5-0.5B-Instruct-q0f32-MLC').bits, 32)
    assert.equal(buildOf('Llama-3-70B-Instruct-q3f16_1-MLC').bits, 3)
    // "32-bit maths" said only where the GPU had the choice.
    const kept = new Set(['Qwen2.5-3B-Instruct-q4f32_1-MLC'])
    const row = otherRows(GPU_F16, kept).find(
      (r) => r.record.id === 'Qwen2.5-3B-Instruct-q4f32_1-MLC',
    )!
    assert.equal(row.build.math32, true)
    assert.ok(otherRows(GPU_F32).every((r) => !r.build.math32))
    const ui = read('ui/OnDeviceSetup.tsx')
    // Every row (and its consent's title) by its name, never the id; the build in its notes.
    assert.match(ui, /name: row\.label,/)
    assert.match(ui, /t\('device\.bits', \{ bits: row\.build\.bits \}\)/)
  })

  test('the build for the GPU: 16-bit with shader-f16, else 32-bit', () => {
    assert.ok(shortlistRows(GPU_F16).every((r) => r.record.f16))
    assert.ok(shortlistRows(GPU_F32).every((r) => !r.record.f16))
  })

  test('what runs here: 16-bit floats, a small GPU, the browser’s memory - unknown is not enough (mutation: unknown counts as enough → fails)', () => {
    const f16 = recordOf('Qwen3-4B-q4f16_1-MLC')!
    const small = recordOf('Qwen3-1.7B-q4f16_1-MLC')!
    const notLow = recordOf('Phi-3.5-mini-instruct-q4f16_1-MLC')!
    assert.equal(fitOf(f16, GPU_F32), 'f16')
    assert.equal(fitOf(f16, GPU_F16), 'ok')
    assert.equal(fitOf(notLow, { ...GPU_F16, maxBufferSize: SMALL_GPU_BUFFER - 1 }), 'memory')
    assert.equal(
      fitOf(notLow, { ...GPU_F16, memoryMB: 16384, maxBufferSize: SMALL_GPU_BUFFER }),
      'ok',
    )
    // A low-resource model on a small GPU: not refused for the GPU - only for the window its
    // 2 GB leave it (8k of Qwen3 1.7B's cache does not fit; Qwen3.5 0.8B's does).
    assert.equal(fitOf(small, PHONE), 'window-memory')
    assert.equal(fitOf(recordOf('Qwen3.5-0.8B-q4f16_1-MLC')!, PHONE), 'ok')
    // At most half the memory the browser reports.
    assert.equal(fitOf(notLow, { ...GPU_F16, memoryMB: 4096 }), 'memory')
    assert.equal(fitOf(notLow, { ...GPU_F16, memoryMB: 16384 }), 'ok')
    // The browser says nothing: only up to UNKNOWN_MEMORY_MB.
    assert.equal(fitOf(f16, PHONE), 'unknown-memory', 'Qwen3 4B (3.4 GB) on an iPhone')
    assert.equal(fitOf(notLow, NO_MEMORY), 'unknown-memory')
    const huge = recordOf('Llama-3.1-70B-Instruct-q3f16_1-MLC')!
    assert.equal(fitOf(huge, NO_MEMORY), 'unknown-memory', 'a 31 GB model is never offered blind')
    assert.ok(
      otherRows(NO_MEMORY).every((r) => r.fit !== 'ok' || r.record.vram <= UNKNOWN_MEMORY_MB),
    )
  })

  test('"Show all": the rest, one build of each model for this GPU, what runs here first, then by memory (mutation: both maths listed → fails)', () => {
    const rows = otherRows(GPU_F32)
    const short = new Set(SHORTLIST.flatMap((p) => [p.f16, p.f32]))
    assert.ok(rows.every((r) => !short.has(r.record.id)))
    // Every other model is there - in the build for this GPU where it has both maths.
    const twin = (id: string) =>
      id.replace(/-q(\d)f(16|32)/, (_, q, m) => `-q${q}f${m === '16' ? '32' : '16'}`)
    const ids = new Set(rows.map((r) => r.record.id))
    for (const r of WEBLLM_MODELS.filter((m) => !short.has(m.id)))
      assert.ok(ids.has(r.id) || ids.has(twin(r.id)), r.id)
    for (const r of rows) {
      if (!recordOf(twin(r.record.id))) continue
      assert.ok(!ids.has(twin(r.record.id)), `${r.record.id}: one build of it`)
      assert.equal(
        r.record.f16,
        false,
        `${r.record.id}: the 32-bit one, on a GPU without 16-bit floats`,
      )
    }
    assert.ok(otherRows(GPU_F16).every((r) => r.record.f16 || !recordOf(twin(r.record.id))))
    // The other build stays listed while it is on the device: it can be deleted.
    const kept = 'Qwen2.5-3B-Instruct-q4f16_1-MLC'
    assert.ok(!ids.has(kept))
    assert.ok(otherRows(GPU_F32, new Set([kept])).some((r) => r.record.id === kept))
    const firstBad = rows.findIndex((r) => r.fit !== 'ok')
    assert.ok(firstBad > 0 && rows.slice(firstBad).every((r) => r.fit !== 'ok'))
    const ok = rows.slice(0, firstBad).map((r) => r.record.vram)
    assert.deepEqual(
      ok,
      [...ok].sort((a, b) => a - b),
    )
  })

  test('the listing: the models downloaded, prompted-only (no native tool calls), no images, the real window', () => {
    const models = deviceModels([...DEVICE_DOWNLOADED, 'not-a-model'], DEVICE_WINDOWS)
    assert.deepEqual(
      models.map((m) => m.id),
      DEVICE_DOWNLOADED,
    )
    for (const m of models) {
      assert.equal(m.tools, false)
      assert.equal(m.vision, false)
      // The window recorded with its download - the one it is loaded with.
      assert.equal(m.contextWindow, 8192)
    }
    // A model with no window the agent can run in is no chat model here: none recorded (WebLLM's
    // 4,096), a model that takes no more (Gemma 2), a -1k build - whatever was recorded.
    assert.deepEqual(deviceModels(['Qwen3-4B-q4f16_1-MLC']), [])
    assert.deepEqual(
      deviceModels(
        ['gemma-2-2b-it-q4f16_1-MLC', 'Llama-3.1-8B-Instruct-q4f16_1-MLC-1k'],
        new Map([
          ['gemma-2-2b-it-q4f16_1-MLC', 16384],
          ['Llama-3.1-8B-Instruct-q4f16_1-MLC-1k', 16384],
        ]),
      ),
      [],
    )
    // A window no step allows is the model's default (and so not offered).
    assert.deepEqual(
      deviceModels(['Qwen3-4B-q4f16_1-MLC'], new Map([['Qwen3-4B-q4f16_1-MLC', 12000]])),
      [],
    )
    assert.equal(labelOf('Qwen3-4B-q4f16_1-MLC'), 'Qwen3 4B')
    // Both maths of one model on the device (a GPU changed): the menu tells them apart.
    assert.deepEqual(
      deviceModels(
        ['Qwen3-4B-q4f16_1-MLC', 'Qwen3-4B-q4f32_1-MLC'],
        new Map([
          ['Qwen3-4B-q4f16_1-MLC', 8192],
          ['Qwen3-4B-q4f32_1-MLC', 8192],
        ]),
      ).map((m) => m.label),
      ['Qwen3 4B', 'Qwen3 4B (f32)'],
    )
    // Sizes on the screen are the app's, in one unit (`formatBytes`: a MB of 1,048,576 bytes) -
    // the chat models' rows, consents and memory as the models of search and speech say theirs.
    const screen = read('ui/OnDeviceSetup.tsx')
    assert.match(
      screen,
      /const size = useCallback\(\(n: number\) => formatBytes\(locale, n\), \[locale\]\)/,
    )
    assert.match(screen, /bytes: size,/)
    assert.match(
      screen,
      /memoryBytes: \(row\.window\.kind === 'ok' \? row\.window\.vram : row\.record\.vram\) \* MIB/,
    )
    assert.match(screen, /limit: size\(UNKNOWN_MEMORY_MB \* MIB\)/)
    assert.doesNotMatch(screen, /1e6|1e9|5e9|limitBytes/)
  })

  test('the app config: the ONE record of the shipped catalogue, the Cache API as its store (mutations: the whole catalogue / no cacheBackend → fail)', () => {
    const id = 'Qwen3-1.7B-q4f16_1-MLC'
    const config = appConfigFor(id, prebuiltAppConfig)
    assert.deepEqual(
      config.model_list.map((r) => r.model_id),
      [id],
    )
    assert.equal(
      config.model_list[0],
      prebuiltAppConfig.model_list.find((r) => r.model_id === id),
    )
    assert.equal(config.cacheBackend, 'cache')
    // An id the catalogue does not have - an embedding model of WebLLM's, a made-up one - is refused.
    assert.throws(() => appConfigFor('snowflake-arctic-embed-m-q0f32-MLC-b32', prebuiltAppConfig))
    assert.throws(() => appConfigFor('https://evil.example/x', prebuiltAppConfig))
    assert.match(
      read('device-chat/device-chat.worker.ts'),
      /appConfig: appConfigFor\(modelId, prebuiltAppConfig, window\)/,
    )
  })
})

describe('the WebGPU gate (never the user agent)', () => {
  const LIMITS = { ...WEBLLM_MIN_LIMITS, maxBufferSize: 2 ** 31 }
  test('no navigator.gpu, no adapter, an adapter that throws', async () => {
    assert.deepEqual(await probeGpu(undefined), { kind: 'no-webgpu' })
    assert.deepEqual(await probeGpu({}), { kind: 'no-webgpu' })
    assert.deepEqual(await probeGpu({ gpu: { requestAdapter: async () => null } }), {
      kind: 'no-adapter',
    })
    assert.deepEqual(
      await probeGpu({
        gpu: {
          requestAdapter: async () => {
            throw new Error('blocked')
          },
        },
      }),
      { kind: 'no-adapter' },
    )
  })
  test('an adapter under WebLLM’s own minimums: nothing offered (mutation: limits not read → fails)', async () => {
    for (const name of Object.keys(WEBLLM_MIN_LIMITS) as (keyof typeof WEBLLM_MIN_LIMITS)[]) {
      const limits = { ...LIMITS, [name]: WEBLLM_MIN_LIMITS[name] - 1 }
      assert.deepEqual(
        await probeGpu({ gpu: { requestAdapter: async () => ({ limits }) } }),
        { kind: 'limits' },
        name,
      )
    }
  })
  test('a fake adapter: shader-f16, maxBufferSize, the browser’s memory', async () => {
    const adapter = (f16: boolean) => ({
      features: new Set(f16 ? ['shader-f16'] : []),
      limits: LIMITS,
    })
    assert.deepEqual(
      await probeGpu({ gpu: { requestAdapter: async () => adapter(true) }, deviceMemory: 8 }),
      { kind: 'ok', gpu: { f16: true, maxBufferSize: 2 ** 31, memoryMB: 8192 } },
    )
    assert.deepEqual(await probeGpu({ gpu: { requestAdapter: async () => adapter(false) } }), {
      kind: 'ok',
      gpu: { f16: false, maxBufferSize: 2 ** 31 },
    })
  })
  test('its worker is out of the shell, beside the other lazy workers (mutation: left out of the pattern → fails)', () => {
    const vite = readFileSync(new URL('../vite.config.ts', import.meta.url), 'utf8')
    const literal = /const LAZY_WORKER_ENTRY =\s+\/(.+)\/\n/.exec(vite)![1]
    const lazy = new RegExp(literal)
    for (const f of [
      '/src/device-chat/device-chat.worker.ts',
      '/src/device-models/device-models.worker.ts',
      '/src/device-models/device-models-gpu.worker.ts',
      '/src/tools/docs/pdf.worker.ts',
    ])
      assert.ok(lazy.test(`/app${f}`), f)
    assert.ok(!lazy.test('/app/src/knowledge/knowledge.worker.ts'), 'not every worker')
  })

  test('the probe reads WebGPU only - no user agent anywhere of the on-device code', () => {
    const files = ['gpu.ts', 'catalogue.ts', 'cache.ts', 'client.ts', 'model.ts', 'gate.ts']
    for (const f of [...files, 'engine.ts', 'device-chat.worker.ts'])
      assert.doesNotMatch(read(`device-chat/${f}`), /userAgent|platform\b/, f)
    for (const f of ['ui/OnDeviceSetup.tsx', 'providers/webllm.ts'])
      assert.doesNotMatch(read(f), /userAgent/, f)
  })
})

describe('the download gate (the worker’s fetch)', () => {
  const record = recordOf('Qwen3-1.7B-q4f16_1-MLC')!
  const base = filesBase(record)
  const spy = () => {
    const calls: { url: string; init?: RequestInit }[] = []
    const real = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      calls.push({ url, init })
      return new Response('{}', { status: 200 })
    }
    return { calls, ...guardFetch(real) }
  }

  test('CLOSED from the start: nothing at all leaves before the yes (mutation: open by default → fails)', async () => {
    const { calls, fetch, gate } = spy()
    assert.equal(gate.open, false)
    await assert.rejects(fetch(`${base}tensor-cache.json`), DownloadGateError)
    await assert.rejects(fetch(record.lib), (e: DownloadGateError) => e.reason === 'closed')
    assert.deepEqual(calls, [])
  })

  test('after the yes: that model’s files and its library only, GET / HEAD, https (mutations: the host, the repository’s prefix, the method → fail)', async () => {
    const { calls, fetch, gate } = spy()
    gate.allow(record)
    await fetch(`${base}tensor-cache.json`)
    await fetch(new Request(`${base}params_shard_0.bin`))
    await fetch(record.lib, { method: 'HEAD' })
    assert.equal(calls.length, 3)
    const refused = [
      // Another model's files, a repository whose name begins like this one's, the library's folder.
      `${filesBase(recordOf('Qwen3-4B-q4f16_1-MLC')!)}tensor-cache.json`,
      `${record.repo}-evil/resolve/main/x.bin`,
      record.lib.replace(/[^/]+$/, 'other-webgpu.wasm'),
      'https://example.com/x',
      'https://openrouter.ai/api/v1/models',
      base.replace('https:', 'http:') + 'x',
      `https://user:pw@huggingface.co/${record.repo.slice('https://huggingface.co/'.length)}/x`,
      `https://huggingface.co.evil.example/${record.repo.slice('https://huggingface.co/'.length)}/x`,
      'not a url',
    ]
    for (const url of refused)
      await assert.rejects(fetch(url), (e: DownloadGateError) => e.reason === 'refused', url)
    await assert.rejects(fetch(`${base}x`, { method: 'POST' }), DownloadGateError)
    await assert.rejects(fetch(new Request(`${base}x`, { method: 'PUT' })), DownloadGateError)
    assert.equal(calls.length, 3, 'nothing refused reached the network')
  })

  test('no credentials and no referrer go with a model file (mutation: either dropped → fails)', async () => {
    const { calls, fetch, gate } = spy()
    gate.allow(record)
    await fetch(`${base}tensor-cache.json`, {
      credentials: 'include',
      referrerPolicy: 'unsafe-url',
    })
    await fetch(new Request(`${base}params_shard_0.bin`))
    for (const c of calls) {
      assert.equal(c.init?.credentials, 'omit', c.url)
      assert.equal(c.init?.referrerPolicy, 'no-referrer', c.url)
    }
  })

  test('closed again when the download is over (mutation: close does nothing → fails)', async () => {
    const { calls, fetch, gate } = spy()
    gate.allow(record)
    gate.close()
    await assert.rejects(fetch(`${base}tensor-cache.json`), DownloadGateError)
    assert.deepEqual(calls, [])
  })

  test('the browser’s Cache.add goes through the gate too (mutation: the real add → fails)', async () => {
    const { calls, fetch, gate } = spy()
    const stored: string[] = []
    const cache = {
      put: async (req: Request) => void stored.push(req.url),
      add: async () => {
        throw new Error('the browser’s own add must never be called')
      },
    } as unknown as Cache
    const guarded = guardedCache(cache, fetch)
    await assert.rejects(guarded.add(`${base}params_shard_1.bin`), DownloadGateError)
    assert.deepEqual(stored, [])
    gate.allow(record)
    await guarded.add(`${base}params_shard_1.bin`)
    assert.deepEqual(stored, [`${base}params_shard_1.bin`])
    assert.equal(calls.length, 1)
  })

  test('the worker: the guarded fetch is installed first; loads and calls go through ONE engine', () => {
    const src = read('device-chat/device-chat.worker.ts')
    assert.match(src, /self\.fetch = guarded/)
    assert.match(src, /slot\.load\(keyOf\(m\.modelId, m\.window\), m\.download === true,/)
    assert.match(src, /slot\.use\(keyOf\(m\.modelId, m\.window\), controller\.signal,/)
    // The only engine is the slot's; nothing is loaded as a script, nothing is evaluated.
    assert.equal(src.match(/webLLM\(/g)?.length, 1)
    assert.doesNotMatch(src, /importScripts|new Function|eval\(/)
  })

  test('the page asks for a download in ONE place: the consent dialog’s button', () => {
    const ui = read('ui/OnDeviceSetup.tsx')
    assert.equal(ui.match(/downloadModel\(/g)?.length, 1)
    // `download` (the only caller) runs from the component's `onDownload` only - which the React
    // package calls from its consent's confirm button and nowhere else (its
    // tests/device-models.test.ts scans for that).
    assert.equal(ui.match(/void download\(/g)?.length, 1)
    assert.match(
      ui,
      /onDownload=\{\(id\) => \{\s+const row = byId\.get\(id\)\s+if \(row\) void download\(row\)\s+else if \(odIds\.has\(id\)\) odRows\.onDownload\(id\)\s+\}\}/,
    )
    assert.match(read('device-chat/client.ts'), /t: 'load', id, modelId, download: true,/)
    // Nothing else of the app sends `download: true`.
    for (const f of ['device-chat/model.ts', 'providers/webllm.ts', 'device-chat/engine.ts'])
      assert.doesNotMatch(read(f), /download: true/, f)
  })
})

describe('the one engine (engine.ts)', () => {
  const record = recordOf('Qwen3-1.7B-q4f16_1-MLC')!
  const other = recordOf('Qwen3-4B-q4f16_1-MLC')!
  /** A fake engine: each load waits for `release`, the log says what happened in which order. */
  const world = () => {
    const log: string[] = []
    let open = false
    const gate = {
      allow: () => {
        open = true
        log.push('gate open')
      },
      close: () => {
        open = false
        log.push('gate closed')
      },
      get open() {
        return open
      },
    }
    const pending: (() => void)[] = []
    let fail = false
    let fire: (() => void) | undefined
    const slot = createEngineSlot<{ id: string; unload: () => Promise<void> }>({
      recordOf,
      gate,
      idleMs: 1000,
      timers: {
        set: (fn) => {
          fire = fn
          return 1
        },
        clear: () => {
          fire = undefined
        },
      },
      create: async (id) => {
        log.push(`create ${id}${open ? ' (gate open)' : ''}`)
        await new Promise<void>((resolve) => pending.push(resolve))
        if (fail) throw new Error('network')
        log.push(`loaded ${id}`)
        return { id, unload: async () => void log.push(`unload ${id}`) }
      },
    })
    const step = async () => {
      for (let i = 0; i < 20 && pending.length === 0; i++) await new Promise((r) => setImmediate(r))
      pending.shift()?.()
      for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r))
    }
    return {
      log,
      slot,
      gate,
      step,
      fail: () => (fail = true),
      fireIdle: () => fire?.(),
      idleArmed: () => fire !== undefined,
    }
  }
  const signal = () => new AbortController().signal

  test('one after another: never two engines built at once (mutation: no serialization → fails)', async () => {
    const w = world()
    const a = w.slot.use(record.id, signal(), async (m) => m.id)
    const b = w.slot.use(other.id, signal(), async (m) => m.id)
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r))
    // The second waits while the first engine is being built.
    assert.deepEqual(w.log, [`create ${record.id}`])
    await w.step()
    await w.step()
    assert.deepEqual(await Promise.all([a, b]), [record.id, other.id])
    assert.deepEqual(w.log, [
      `create ${record.id}`,
      `loaded ${record.id}`,
      'gate closed',
      `unload ${record.id}`,
      `create ${other.id}`,
      `loaded ${other.id}`,
      'gate closed',
    ])
  })

  test('the same model for several stages is loaded once (mutation: no reuse → fails)', async () => {
    const w = world()
    const calls = [1, 2, 3].map(() => w.slot.use(record.id, signal(), async (m) => m.id))
    await w.step()
    await Promise.all(calls)
    assert.equal(w.log.filter((l) => l.startsWith('create')).length, 1)
    assert.equal(w.slot.loaded, record.id)
  })

  test('the gate opens only while a download builds its engine, and closes on failure too (mutations: allow on a call / no close on failure → fail)', async () => {
    const w = world()
    const call = w.slot.use(record.id, signal(), async () => 'x')
    await w.step()
    await call
    assert.ok(!w.log.some((l) => l.includes('gate open')), 'a call never opens the gate')
    await w.slot.unload()
    w.fail()
    const load = w.slot.load(other.id, true, () => undefined)
    await w.step()
    await assert.rejects(load, /network/)
    assert.equal(w.gate.open, false)
    assert.ok(w.log.includes(`create ${other.id} (gate open)`))
    assert.equal(w.log.at(-1), 'gate closed')
    // An id outside the catalogue never builds anything.
    await assert.rejects(
      w.slot.load('made-up', true, () => undefined),
      /not a model/,
    )
    assert.equal(w.gate.open, false)
  })

  test('a downloaded model nobody chats with leaves the GPU; a call before that keeps it (mutation: no idle unload → fails)', async () => {
    const w = world()
    const load = w.slot.load(record.id, true, () => undefined)
    await w.step()
    await load
    assert.equal(w.slot.loaded, record.id)
    assert.ok(w.idleArmed())
    w.fireIdle()
    await w.slot.unload() // queued after the idle unload: both done
    assert.equal(w.slot.loaded, undefined)
    assert.ok(w.log.includes(`unload ${record.id}`))
    // A call within the minute: the model stays.
    const again = w.slot.load(record.id, true, () => undefined)
    await w.step()
    await again
    await w.slot.use(record.id, signal(), async () => 'x')
    assert.equal(w.idleArmed(), false)
    assert.equal(w.slot.loaded, record.id)
  })

  test('a call cancelled while it waits never starts (AbortError)', async () => {
    const w = world()
    const first = w.slot.use(record.id, signal(), async () => 'first')
    const controller = new AbortController()
    const second = w.slot.use(other.id, controller.signal, async () => 'second')
    controller.abort()
    await w.step()
    assert.equal(await first, 'first')
    await assert.rejects(second, (e: Error) => e.name === 'AbortError')
    assert.ok(!w.log.includes(`create ${other.id}`))
  })
})

/** A Cache Storage in memory: what `open` made is listed. */
const fakeCaches = () => {
  const store = new Map<string, Map<string, Response>>()
  const cacheOf = (m: Map<string, Response>) =>
    ({
      keys: async () => [...m.keys()].map((u) => new Request(u)),
      match: async (r: RequestInfo) => m.get(typeof r === 'string' ? r : r.url)?.clone(),
      put: async (r: RequestInfo, res: Response) =>
        void m.set(typeof r === 'string' ? r : r.url, res),
      delete: async (r: RequestInfo) => m.delete(typeof r === 'string' ? r : r.url),
    }) as unknown as Cache
  return {
    store,
    open: async (name: string) => {
      if (!store.has(name)) store.set(name, new Map())
      return cacheOf(store.get(name)!)
    },
    has: async (name: string) => store.has(name),
    delete: async (name: string) => store.delete(name),
    keys: async () => [...store.keys()],
    match: async () => undefined,
  }
}

/** A model's files as WebLLM leaves them: its weights' list, `listed` shards of which `shards` are there, and its library. */
const putFiles = async (
  cs: ReturnType<typeof fakeCaches>,
  id: string,
  shards: number,
  listed = shards,
) => {
  const r = recordOf(id)!
  const model = await cs.open(DEVICE_CACHES.model)
  const json = `${filesBase(r)}tensor-cache.json`
  const records = Array.from({ length: listed }, (_, i) => ({ dataPath: `params_shard_${i}.bin` }))
  await model.put(json, new Response(JSON.stringify({ records })))
  for (let i = 0; i < shards; i++)
    await model.put(`${filesBase(r)}params_shard_${i}.bin`, new Response('x'))
  await (
    await cs.open(DEVICE_CACHES.config)
  ).put(`${filesBase(r)}mlc-chat-config.json`, new Response('{}'))
  if (shards === listed) await (await cs.open(DEVICE_CACHES.wasm)).put(r.lib, new Response('wasm'))
}

describe('the cache names and the models on the device', () => {
  test('WebLLM’s fixed names under the app’s prefix; the demo’s caches untouched', async () => {
    const real = fakeCaches()
    await real.open('webllm/model') // the demo's, on the same origin
    const { fetch } = guardFetch(async () => new Response(''))
    const view = namespacedCaches(real, STORAGE.deviceChatModels, fetch)
    await view.open('webllm/model')
    assert.ok(real.store.has(`${STORAGE.deviceChatModels}webllm/model`))
    assert.deepEqual(await view.keys(), ['webllm/model'])
    await view.delete('webllm/model')
    assert.ok(real.store.has('webllm/model'), 'the demo’s cache is still there')
    assert.equal(STORAGE.deviceChatModels, 'agent-app-device-chat-')
    assert.ok(Object.values(DEVICE_CACHES).every((n) => n.startsWith(STORAGE.deviceChatModels)))
  })

  test('downloaded by its EXACT id: a -1k build that shares the files is not (mutation: files alone count → fails)', async () => {
    const cs = fakeCaches()
    assert.deepEqual(await downloadedModels(cs), [])
    assert.equal(cs.store.size, 0, 'has() first: open would make the cache')
    for (const id of ['gemma-2-2b-it-q4f16_1-MLC', 'Phi-3.5-mini-instruct-q4f16_1-MLC']) {
      await putFiles(cs, id, 2)
      await markDownloaded(cs, id)
    }
    // The 1k siblings share the repository AND the library: they are not downloaded, not partial.
    assert.equal(
      recordOf('gemma-2-2b-it-q4f16_1-MLC-1k')!.lib,
      recordOf('gemma-2-2b-it-q4f16_1-MLC')!.lib,
    )
    assert.deepEqual((await downloadedModels(cs)).sort(), [
      'Phi-3.5-mini-instruct-q4f16_1-MLC',
      'gemma-2-2b-it-q4f16_1-MLC',
    ])
    const states = await deviceStates(cs)
    assert.equal(states.get('gemma-2-2b-it-q4f16_1-MLC-1k'), undefined)
    // So Auto never gets a 1,024-token build from a download of the 4k one.
    // Their windows as recorded (Gemma 2's own is 4,096: it is no chat model here at all).
    const windows = new Map([
      ['gemma-2-2b-it-q4f16_1-MLC', 8192],
      ['Phi-3.5-mini-instruct-q4f16_1-MLC', 8192],
    ])
    const picks = acrossPicks([
      { provider: 'webllm', models: deviceModels(await downloadedModels(cs), windows) },
    ])!
    assert.equal(runFacts(picks).window, 8192)
    assert.equal(picks.smart.model.id, 'Phi-3.5-mini-instruct-q4f16_1-MLC')
  })

  test('a record without its files, or files without a record: partial, never downloaded', async () => {
    const cs = fakeCaches()
    await putFiles(cs, 'Qwen3-1.7B-q4f16_1-MLC', 1, 3) // stopped part way
    assert.equal((await deviceStates(cs)).get('Qwen3-1.7B-q4f16_1-MLC'), 'partial')
    await putFiles(cs, 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC', 2) // every file, no record
    assert.equal((await deviceStates(cs)).get('Qwen2.5-1.5B-Instruct-q4f16_1-MLC'), 'partial')
    await markDownloaded(cs, 'Qwen3-4B-q4f16_1-MLC') // a record, no file (evicted)
    assert.equal((await deviceStates(cs)).get('Qwen3-4B-q4f16_1-MLC'), 'partial')
    assert.deepEqual(await downloadedModels(cs), [])
    // A record and the weights, but its library gone: not downloaded either (a chat would fail).
    await markDownloaded(cs, 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC')
    assert.deepEqual(await downloadedModels(cs), ['Qwen2.5-1.5B-Instruct-q4f16_1-MLC'])
    await (
      await cs.open(DEVICE_CACHES.wasm)
    ).delete(recordOf('Qwen2.5-1.5B-Instruct-q4f16_1-MLC')!.lib)
    assert.deepEqual(await downloadedModels(cs), [])
    assert.match(downloadMarkOf('a b'), /^https:\/\/downloads\.invalid\/a%20b$/)
  })

  test('delete one: its record, its files - unless another model downloaded here shares them (mutation: shared files deleted → fails)', async () => {
    const cs = fakeCaches()
    const four = 'gemma-2-2b-it-q4f16_1-MLC'
    const one = 'gemma-2-2b-it-q4f16_1-MLC-1k'
    await putFiles(cs, four, 2)
    await markDownloaded(cs, four)
    await markDownloaded(cs, one) // the person downloaded the 1k build too
    assert.deepEqual((await downloadedModels(cs)).sort(), [four, one])
    await deleteDeviceModel(cs, recordOf(one)!)
    assert.deepEqual(await downloadedModels(cs), [four], 'the 4k build keeps its files and library')
    await deleteDeviceModel(cs, recordOf(four)!)
    assert.deepEqual(await downloadedModels(cs), [])
    assert.equal(cs.store.get(DEVICE_CACHES.model)!.size, 0)
    assert.equal(cs.store.get(DEVICE_CACHES.config)!.size, 0)
    assert.equal(cs.store.get(DEVICE_CACHES.wasm)!.size, 0, 'its library went too')
    await cs.open('agent-app-shell-x')
    // Search by meaning and speech to text keep their models in a cache of their own: removing
    // "Chat on this device" never deletes them (mutation: a prefix that covers both → fails).
    await cs.open(STORAGE.deviceModels)
    await deleteAllDeviceModels(cs)
    assert.deepEqual([...cs.store.keys()].sort(), [STORAGE.deviceModels, 'agent-app-shell-x'])
    assert.ok(!STORAGE.deviceModels.startsWith(STORAGE.deviceChatModels))
    assert.ok(!STORAGE.deviceChatModels.startsWith(STORAGE.deviceModels))
  })

  test('persistent storage is asked after a download, and its answer read', async () => {
    assert.equal(await askPersistence(undefined), 'unknown')
    assert.equal(await askPersistence({}), 'unknown')
    assert.equal(await askPersistence({ persist: async () => true }), 'kept')
    assert.equal(await askPersistence({ persist: async () => false }), 'may-evict')
    let asked = false
    assert.equal(
      await askPersistence({
        persisted: async () => true,
        persist: async () => (asked = true),
      }),
      'kept',
    )
    assert.equal(asked, false, 'already kept: not asked again')
    assert.equal(
      await askPersistence({
        persist: async () => {
          throw new Error('refused')
        },
      }),
      'may-evict',
    )
    assert.match(read('ui/OnDeviceSetup.tsx'), /askPersistence\(/)
  })
})

describe('"Delete everything", removing the provider, backups', () => {
  test('"Delete everything" deletes both features’ models and the shell - even when the worker’s chunk cannot load (mutations: one step / the other feature’s cache kept → fail)', async () => {
    const cs = fakeCaches()
    for (const n of [
      'agent-app-shell-v1',
      `${STORAGE.deviceChatModels}webllm/model`,
      DEVICE_CACHES.downloads,
      STORAGE.deviceModels,
      'webllm/model',
    ])
      await cs.open(n)
    await deleteAppCaches(cs, async () => {
      throw new TypeError('Failed to fetch dynamically imported module')
    })
    assert.deepEqual([...cs.store.keys()], ['webllm/model'], 'only the demo’s is left')
    // The worker is stopped first, when it can be.
    const order: string[] = []
    const cs2 = fakeCaches()
    await cs2.open(DEVICE_CACHES.model)
    const del = cs2.delete
    cs2.delete = async (n: string) => (order.push(`delete ${n}`), del(n))
    await deleteAppCaches(cs2, async () => void order.push('stop'))
    assert.deepEqual(order, ['stop', `delete ${DEVICE_CACHES.model}`])
  })

  test('removing the provider deletes its models and stops the worker', () => {
    assert.match(read('state/use-connections.ts'), /PROVIDERS\[provider\]\.forget\?\.\(\)/)
    assert.match(
      read('providers/webllm.ts'),
      /stopWorker\(\)\s+await deleteAllDeviceModels\(pageCaches\(\)\)/,
    )
  })

  test('a backup never brings "Chat on this device" back: no connection, no model choices (mutations: either kept → fails)', async () => {
    const keys = checkKeys(
      { providers: { webllm: {}, google: { apiKey: 'k' } }, mcpHeaders: {} },
      [],
    )
    assert.deepEqual(keys.providers, { google: { apiKey: 'k' } })
    const put: string[] = []
    const choice = {
      chats: false,
      settings: false,
      models: true,
      skills: false,
      mcp: false,
      facts: false,
      lessons: false,
      files: false,
      replaceSkills: false,
    } as RestoreChoice
    const opened = {
      manifest: {},
      archive: new Uint8Array(),
      models: {
        ok: true,
        value: [
          { provider: 'webllm', overrides: { smart: 'Qwen3-4B-q4f16_1-MLC' } },
          { provider: 'google', overrides: { smart: 'gemini-x' } },
        ],
      },
    } as unknown as Parameters<typeof restoreBackup>[0]
    const target = {
      models: {
        get: async () => undefined,
        put: async (c: { provider: ProviderId }) => void put.push(c.provider),
        reset: async () => undefined,
      },
    } as unknown as Parameters<typeof restoreBackup>[2]
    const result = await restoreBackup(opened, choice, target)
    assert.deepEqual(put, ['google'])
    assert.deepEqual(result.models, { ok: true, counts: { restored: 1 } })
    // What a backup is made of leaves it out too, and never names a model cache.
    const io = read('backup/app-io.ts')
    assert.equal(io.match(/if \(isOnDeviceProvider\((provider|id)\)\) continue/g)?.length, 2)
    for (const f of ['backup/format.ts', 'backup/write.ts', 'backup/app-io.ts'])
      assert.doesNotMatch(read(f), /deviceChatModels|webllm\/|device-chat\/cache/, f)
  })
})

/** A stand-in for the browser's Worker: what the page posts is recorded, answers are scripted. */
class FakeWorker {
  static last: FakeWorker | undefined
  posted: { t: string; id?: number }[] = []
  terminated = false
  onmessage: ((e: { data: unknown }) => void) | null = null
  onerror: (() => void) | null = null
  constructor() {
    FakeWorker.last = this
  }
  postMessage(m: { t: string; id?: number }) {
    this.posted.push(m)
  }
  answer(data: unknown) {
    this.onmessage?.({ data })
  }
  terminate() {
    this.terminated = true
  }
}
;(globalThis as unknown as { Worker: unknown }).Worker = FakeWorker

/** Whether a promise settles within a moment. */
const settles = async (p: Promise<unknown>) =>
  Promise.race([
    p.then(
      () => 'resolved',
      (e: Error) => `rejected ${e.name}`,
    ),
    new Promise((r) => setTimeout(() => r('pending'), 200)),
  ])

describe('every wait ends: abort, Stop, a worker that fails', () => {
  const callId = (w: FakeWorker) => w.posted.filter((m) => m.t === 'call').at(-1)!.id!

  test('a generate call aborted rejects at once and tells the worker (mutation: the old cancel → pending, fails)', async () => {
    stopWorker()
    const model = createDeviceModel('Qwen3-1.7B-q4f16_1-MLC') as unknown as {
      doGenerate: (o: unknown) => Promise<unknown>
    }
    const controller = new AbortController()
    const call = model.doGenerate({ prompt: [], abortSignal: controller.signal })
    const w = FakeWorker.last!
    const id = callId(w)
    controller.abort()
    assert.equal(await settles(call), 'rejected AbortError')
    assert.ok(w.posted.some((m) => m.t === 'abort' && m.id === id))
    // Already aborted: nothing is sent.
    const before = w.posted.length
    assert.equal(
      await settles(model.doGenerate({ prompt: [], abortSignal: AbortSignal.abort() })),
      'rejected AbortError',
    )
    assert.equal(w.posted.length, before)
  })

  test('a stream aborted errors at once (not a stream that ends as if the answer were whole)', async () => {
    stopWorker()
    const model = createDeviceModel('Qwen3-1.7B-q4f16_1-MLC') as unknown as {
      doStream: (o: unknown) => Promise<{ stream: ReadableStream }>
    }
    const controller = new AbortController()
    const { stream } = await model.doStream({ prompt: [], abortSignal: controller.signal })
    const reader = stream.getReader()
    const read1 = reader.read()
    controller.abort()
    assert.equal(await settles(read1), 'rejected AbortError')
  })

  test('an answer, an error: each settles its call', async () => {
    stopWorker()
    const model = createDeviceModel('Qwen3-1.7B-q4f16_1-MLC') as unknown as {
      doGenerate: (o: unknown) => Promise<unknown>
    }
    const ok = model.doGenerate({ prompt: [] })
    const w = FakeWorker.last!
    w.answer({ t: 'result', id: callId(w), result: { content: [] } })
    assert.equal(await settles(ok), 'resolved')
    const bad = model.doGenerate({ prompt: [] })
    w.answer({ t: 'error', id: callId(w), message: 'x', failure: 'missing' })
    assert.equal(await settles(bad), 'rejected DeviceModelError')
  })

  test('Stop of a download rejects it (`stopped`) and ends the worker', async () => {
    stopWorker()
    const download = downloadModel('Qwen3-1.7B-q4f16_1-MLC', () => undefined)
    const w = FakeWorker.last!
    assert.ok(workerStarted())
    assert.deepEqual(w.posted[0], { t: 'init', prefix: STORAGE.deviceChatModels })
    stopWorker()
    assert.equal(await settles(download), 'rejected AbortError')
    assert.equal(w.terminated, true)
    assert.equal(workerStarted(), false)
  })

  test('a worker whose script fails ends every wait and is started afresh next time', async () => {
    stopWorker()
    const download = downloadModel('Qwen3-1.7B-q4f16_1-MLC', () => undefined)
    const w = FakeWorker.last!
    w.onerror?.()
    assert.equal(await settles(download), 'rejected DeviceModelError')
    assert.equal(workerStarted(), false)
    stopWorker()
  })
})

describe('the model the core gets, and the provider', () => {
  test('a WebLLM model to the core: prompted tools, the window it is loaded with, no images', () => {
    const m = createDeviceModel('Qwen3-1.7B-q4f16_1-MLC')
    assert.equal(selectToolMode(m), 'prompted')
    assert.equal(contextWindowOf(m), 4096)
    assert.equal(contextWindowOf(createDeviceModel('gemma-2-2b-it-q4f16_1-MLC-1k')), 1024)
    assert.deepEqual((m as unknown as { supportedUrls: object }).supportedUrls, {})
  })
  test('the provider: on the device, no key, chat only, its name translated like the local server’s', () => {
    assert.deepEqual(ON_DEVICE_PROVIDERS, ['webllm'])
    assert.ok(
      isOnDeviceProvider('webllm') &&
        !isOnDeviceProvider('local:main') &&
        !isOnDeviceProvider('google'),
    )
    assert.deepEqual(webllm.fields, [])
    assert.equal(webllm.onDevice, true)
    assert.equal(PROVIDERS.local.onDevice, undefined, 'the local server is not on the device')
    for (const c of [
      'imageGeneration',
      'searchGrounding',
      'transcription',
      'speech',
      'embeddings',
    ] as const)
      assert.equal(webllm.capabilities[c], undefined, c)
    assert.equal(webllm.isUnavailable({ statusCode: 404, body: {} } as never), false)
    assert.equal(webllm.isChat({ id: 'x', label: 'x', tools: false }), true)
    assert.equal(PROVIDERS.webllm.label, 'Chat on this device')
    setOnDeviceName('Chat auf diesem Gerät')
    assert.equal(PROVIDERS.webllm.label, 'Chat auf diesem Gerät')
    setOnDeviceName('Chat on this device')
    assert.match(read('i18n/react.tsx'), /setOnDeviceName\(translate\('prov\.webllmName'\)\)/)
  })
  test('size classes from the id: Smart from 3B, Balanced from 1.6B', () => {
    assert.equal(onDeviceClass('Qwen3-4B-q4f16_1-MLC').kind, 'smart')
    assert.equal(onDeviceClass('Phi-3.5-mini-instruct-q4f16_1-MLC').kind, 'smart')
    assert.equal(onDeviceClass('Qwen3-1.7B-q4f16_1-MLC').kind, 'medium')
    assert.equal(onDeviceClass('Qwen2.5-1.5B-Instruct-q4f16_1-MLC').kind, 'cheap')
    assert.equal(onDeviceClass('SmolLM2-360M-Instruct-q4f16_1-MLC').kind, 'cheap')
  })
  test('its helper handle is its own: no two providers share one', () => {
    assert.equal(PROVIDER_HANDLE.webllm, 'device')
    assert.equal(
      new Set(PROVIDER_KINDS.map((id) => PROVIDER_HANDLE[id])).size,
      PROVIDER_KINDS.length,
    )
  })
})

describe('roles: #177’s keys decide - no Auto role while a cloud or native model is connected', () => {
  const device = {
    provider: 'webllm' as const,
    models: deviceModels(DEVICE_DOWNLOADED, DEVICE_WINDOWS),
  }
  const cloud = {
    provider: 'anthropic' as const,
    models: fixture('anthropic-models.json').pages.flatMap((p: unknown) => parseAnthropicModels(p)),
  }
  const server = {
    provider: 'local:main' as const,
    models: parseLocalModels(fixture('local-models.json').ollama),
  }

  test('WebLLM and one cloud provider: every role the cloud’s, in either order (mutation: WebLLM with native tool calls → fails)', () => {
    for (const listings of [
      [device, cloud],
      [cloud, device],
    ]) {
      const picks = acrossPicks(listings)!
      for (const tier of ['smart', 'medium', 'cheap'] as const)
        assert.equal(picks[tier].provider, 'anthropic', tier)
      assert.equal(
        runFacts(picks).prompted,
        false,
        'connecting it never makes a cloud run prompted',
      )
    }
    // Even where the window does not decide (a cloud listing of small windows): free, it would
    // win Fast by cost - `native` is what keeps it out.
    const small = {
      ...cloud,
      models: cloud.models.map((m: object) => ({ ...m, contextWindow: 4096 })),
    }
    for (const tier of ['smart', 'medium', 'cheap'] as const)
      assert.equal(acrossPicks([device, small])![tier].provider, 'anthropic', tier)
  })

  test('WebLLM alone: Smart, Balanced and Fast from it - ONE model, the strongest, so one engine (mutation: three models → fails)', () => {
    const picks = acrossPicks([device])!
    const own = providerPicks('webllm', device.models)!
    for (const tier of ['smart', 'medium', 'cheap'] as const) {
      assert.equal(picks[tier].provider, 'webllm', tier)
      assert.equal(picks[tier].model.id, 'Qwen3-4B-q4f16_1-MLC', tier)
      assert.equal(own[tier].model.id, 'Qwen3-4B-q4f16_1-MLC', tier)
    }
    assert.equal(picks.distinct, 1)
    assert.deepEqual(pickTiers('webllm', device.models)!.medium.reason, {
      code: 'reused',
      of: 'smart',
    })
    // A run of it is prompted throughout (`tools: false`).
    assert.equal(runFacts(picks).prompted, true)
  })

  test('WebLLM beside the person’s own server (both prompted, neither cloud): the server’s first', () => {
    const picks = acrossPicks([device, server])!
    assert.equal(picks.smart.provider, 'local:main')
  })

  test('the person’s choice of an on-device model for a role is kept', () => {
    const { picks } = resolveRoles({
      operator: 'anthropic',
      connected: ['anthropic', 'webllm'],
      listings: [cloud, device],
      choices: { cheap: { provider: 'webllm', id: DEVICE_DOWNLOADED[0] } },
      across: true,
    })
    assert.equal(picks!.cheap.provider, 'webllm')
    assert.equal(picks!.smart.provider, 'anthropic')
    assert.equal(runFacts(picks!).prompted, true, 'the person chose it: the run is prompted')
  })

  test('connecting it (a download) never makes it the chat’s provider', () => {
    assert.match(
      read('App.tsx'),
      /if \(!operator && !PROVIDERS\[provider\]\.onDevice\) setChatProvider\(provider\)/,
    )
  })
})

describe('offline across updates: the chat’s worker kept while a chat model is on the device', () => {
  const plan: ShellPlan = {
    version: 'v1',
    scope: '/app/',
    precache: ['/app/', '/app/assets/index-1.js'],
    ondevice: ['/app/assets/device-models.worker-1.js'],
    ondeviceGpu: [],
    gpuModels: [],
    ondeviceG2p: [],
    g2pModels: [],
    deviceChat: ['/app/assets/device-chat.worker-1.js'],
  }
  const sw = read('pwa/sw.ts')

  test('a new version installs the chat’s worker with the shell only while a chat model is recorded', () => {
    assert.deepEqual(installList(plan, false, false), plan.precache)
    assert.deepEqual(installList(plan, true, false), [...plan.precache, ...plan.ondevice])
    assert.deepEqual(installList(plan, false, true), [...plan.precache, ...plan.deviceChat])
    assert.deepEqual(installList(plan, true, true), [
      ...plan.precache,
      ...plan.ondevice,
      ...plan.deviceChat,
    ])
    // A file named twice is fetched once.
    assert.deepEqual(installList({ ...plan, deviceChat: [plan.precache[1]!] }, false, true), [
      ...plan.precache,
    ])
    assert.match(
      sw,
      /installList\(plan, models\.any, await deviceChatKept\(\), models\.gpu, models\.g2p\)/,
    )
  })

  test('what decides is the app’s record of the chat models downloaded - only looked at by the worker', () => {
    // The service worker's copy of the name is the record's name (`DEVICE_CACHES.downloads`).
    assert.equal(DEVICE_CHAT_DOWNLOADS_CACHE, DEVICE_CACHES.downloads)
    assert.ok(DEVICE_CHAT_DOWNLOADS_CACHE.startsWith(STORAGE.deviceChatModels))
    assert.match(
      sw,
      /\(await \(await caches\.open\(DEVICE_CHAT_DOWNLOADS_CACHE\)\)\.keys\(\)\)\.length > 0/,
    )
    // Never answered from, written or deleted: named only in the import and the look.
    assert.equal(sw.match(/DEVICE_CHAT_DOWNLOADS_CACHE/g)?.length, 3)
  })

  test('a change of the models brings the caches in line: kept with a model, taken out of every cache with none', () => {
    const sync = sw.slice(
      sw.indexOf('const syncDeviceChat'),
      sw.indexOf("self.addEventListener('activate'"),
    )
    assert.match(sync, /if \(await deviceChatKept\(\)\)/)
    // Kept: the plan's own files only, never a URL the page names.
    assert.match(sync, /for \(const url of plan\.deviceChat\)\s+if \(!\(await cache\.match/)
    assert.doesNotMatch(sync, /event\.data/)
    // None: out of this version's cache and the older ones.
    assert.match(
      sync,
      /for \(const own of ownCaches\(await caches\.keys\(\), plan\.version\)\)[^]*for \(const url of plan\.deviceChat\) await cache\.delete\(url/,
    )
    assert.match(sw, /type === 'sync-device-chat'/)
    // Asked after a download ended (recorded first), after a model was deleted, and when the
    // provider is removed.
    assert.match(
      read('device-chat/client.ts'),
      /markDownloaded\(pageCaches\(\), modelId, window\)\.then\(\(\) => \{\s+void syncChatRuntimeOffline\(\)/,
    )
    assert.match(
      read('ui/OnDeviceSetup.tsx'),
      /await deleteDeviceModel\(pageCaches\(\), row\.record\)\s+(\/\/[^\n]*\n\s+)*void syncChatRuntimeOffline\(\)/,
    )
    assert.match(
      read('providers/webllm.ts'),
      // (Its modules come through the host: `AppHost.deviceChat.load`.)
      /await deleteAllDeviceModels\(pageCaches\(\)\)\s+(\/\/[^\n]*\n\s+)*void syncChatRuntimeOffline\(\)/,
    )
  })

  test('no service worker: nothing is kept, and nothing waits', async () => {
    assert.equal(await syncChatRuntimeOffline(), false)
  })

  test('the size kept beside the model is said in the consent, and the build holds it to the files', () => {
    assert.ok(CHAT_RUNTIME_BYTES > 5e6 && CHAT_RUNTIME_BYTES < 8e6)
    assert.match(
      read('ui/OnDeviceSetup.tsx'),
      /t\('device\.consentRuntime', \{ size: size\(CHAT_RUNTIME_BYTES\) \}\)/,
    )
    const vite = readFileSync(new URL('../vite.config.ts', import.meta.url), 'utf8')
    assert.match(
      vite,
      /if \(Math\.abs\(chatRuntime - CHAT_RUNTIME_BYTES\) > CHAT_RUNTIME_BYTES \/ 100\)/,
    )
    assert.match(vite, /deviceChat: chatFiles\b/)
    // The worker's files and the page's lazy ones, none of the shell's: the last model's deletion
    // takes the plan's files out of the caches.
    assert.match(
      vite,
      /const chatFiles = \[\.\.\.DEVICE_CHAT_FILES, \.\.\.\[\.\.\.chatStart\]\.filter\(\(f\) => !shell\.has\(f\)\)\]/,
    )
  })
})
