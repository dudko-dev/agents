import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import {
  DEVICE_EMBEDDING_MODEL,
  DEVICE_EMBEDDING_MODELS,
  DEVICE_MODELS,
  E5_WINDOW,
  GEMMA_WINDOW,
  deviceEmbeddingKey,
  deviceEmbeddingModelOf,
  embeddingDimensionsOf,
  embeddingInput,
  embeddingWindowOf,
  modelBytes,
} from '../src/device-models/models.ts'
import { deviceEmbedder } from '../src/device-models/adapters.ts'
import { semanticFloor } from '../src/knowledge/limits.ts'
import { parseSettings } from '../src/state/settings.ts'

const src = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')

/**
 * EmbeddingGemma 2 beside e5 in Search by meaning: each a separate choice, e5 the default; its
 * text model only; its own prefixes, window, size of vector and floor; another model is a switch
 * Settings asks first (everything is embedded again).
 */
describe('EmbeddingGemma 2 on this device', () => {
  const gemma = DEVICE_MODELS['embeddinggemma-2']

  test('a second choice of Search by meaning - e5 stays the default', () => {
    assert.deepEqual(DEVICE_EMBEDDING_MODELS, ['multilingual-e5-small', 'embeddinggemma-2'])
    assert.equal(DEVICE_EMBEDDING_MODEL, 'multilingual-e5-small')
    assert.equal(deviceEmbeddingModelOf(undefined), 'multilingual-e5-small')
    assert.equal(deviceEmbeddingModelOf('embeddinggemma-2'), 'embeddinggemma-2')
    // Not an embedding model, or nothing known: the default, never another kind of model.
    assert.equal(deviceEmbeddingModelOf('whisper-base'), 'multilingual-e5-small')
    assert.equal(deviceEmbeddingModelOf('__proto__'), 'multilingual-e5-small')
  })

  test('its text model only, pinned: no vision or audio encoder among its files', () => {
    assert.equal(gemma.kind, 'embeddings')
    assert.equal(gemma.textOnly, true)
    assert.equal(gemma.device, 'wasm')
    assert.equal(gemma.license, 'Apache-2.0')
    assert.match(gemma.revision, /^[0-9a-f]{40}$/)
    for (const f of gemma.files) {
      assert.match(f.sha256, /^[0-9a-f]{64}$/, f.path)
      assert.doesNotMatch(f.path, /vision|audio/, f.path)
    }
    assert.deepEqual(
      gemma.files.map((f) => f.path),
      [
        'config.json',
        'tokenizer.json',
        'tokenizer_config.json',
        'onnx/model_q4.onnx',
        'onnx/model_q4.onnx_data',
      ],
    )
    assert.equal(modelBytes(gemma), 206_696_682)
  })

  test('the worker drops the encoders of pictures and sound from the config of a text-only model', () => {
    const worker = src('device-models/worker-main.ts')
    assert.match(
      worker,
      /m\.textOnly\s*\?\s*Object\.assign\(await tf\.AutoConfig\.from_pretrained\(m\.repo, options\), \{\s*vision_config: null,\s*audio_config: null,/,
    )
    assert.match(
      worker,
      /tf\.AutoModel\.from_pretrained\(m\.repo, \{ \.\.\.model, \.\.\.\(config \? \{ config \} : \{\}\) \}\)/,
    )
  })

  test("its card's prefixes - e5's stay e5's", () => {
    assert.equal(
      embeddingInput('embeddinggemma-2', 'query', 'счёт за трубы'),
      'task: search result | query: счёт за трубы',
    )
    assert.equal(
      embeddingInput('embeddinggemma-2', 'document', 'Оплата ремонта'),
      'title: none | text: Оплата ремонта',
    )
    assert.equal(embeddingInput('multilingual-e5-small', 'query', 'a'), 'query: a')
    assert.equal(embeddingInput('multilingual-e5-small', 'document', 'a'), 'passage: a')
  })

  test('768 numbers, in the vectors key with its commit: switching models clears the vectors', () => {
    assert.equal(embeddingDimensionsOf('embeddinggemma-2'), 768)
    assert.equal(embeddingDimensionsOf('multilingual-e5-small'), 384)
    assert.equal(deviceEmbeddingKey(gemma), `device|embeddinggemma-2@${gemma.revision}|768`)
    assert.notEqual(
      deviceEmbeddingKey(gemma),
      deviceEmbeddingKey(DEVICE_MODELS['multilingual-e5-small']),
    )
  })

  test('its own window, wider than e5', () => {
    assert.equal(embeddingWindowOf('embeddinggemma-2'), GEMMA_WINDOW)
    assert.equal(embeddingWindowOf('multilingual-e5-small'), E5_WINDOW)
    assert.ok(GEMMA_WINDOW.maxChars > E5_WINDOW.maxChars)
  })

  test('the embedder sends the model it was made for, and cuts by its window', async () => {
    const calls: { model: string; texts: string[] }[] = []
    const embedder = deviceEmbedder(
      async (model, texts) => {
        calls.push({ model, texts })
        return texts.map(() => [1, 0])
      },
      deviceEmbeddingKey(gemma),
      'embeddinggemma-2',
    )
    assert.equal(embedder.key, deviceEmbeddingKey(gemma))
    await embedder.embed(['x'.repeat(1_500)], 'document', new AbortController().signal)
    assert.equal(calls[0]!.model, 'embeddinggemma-2')
    // 1,500 characters: one piece for Gemma (e5 would cut it in two).
    assert.equal(calls[0]!.texts.length, 1)
  })

  test('its floor is its own, measured: over the unrelated (0.65-0.69), under the answer (0.854)', () => {
    const key = deviceEmbeddingKey(gemma)
    assert.equal(semanticFloor(key), 0.75)
    assert.ok(semanticFloor(key) > 0.685 && semanticFloor(key) < 0.854)
    assert.equal(semanticFloor(deviceEmbeddingKey(DEVICE_MODELS['multilingual-e5-small'])), 0.8)
  })

  test('the setting keeps only a model of the list', () => {
    assert.equal(
      parseSettings(JSON.stringify({ deviceEmbeddingModel: 'embeddinggemma-2' }))
        .deviceEmbeddingModel,
      'embeddinggemma-2',
    )
    for (const bad of ['whisper-base', 'gemma', 7, null])
      assert.equal(
        parseSettings(JSON.stringify({ deviceEmbeddingModel: bad })).deviceEmbeddingModel,
        undefined,
        String(bad),
      )
  })

  test('Settings: a model of the device is a switch it asks first while on - saved only on confirm', () => {
    const ui = src('ui/settings/MemorySection.tsx')
    // While on, a choice is a draft (the switch question), never saved at once.
    assert.match(
      ui,
      /if \(on\) choose\(\{ provider: 'device', model: m \}\)\s*else semantic\.onProvider\('device', m\)/,
    )
    assert.match(ui, /semantic\.onSwitch\('device', deviceModel\)/)
    assert.match(ui, /t\('od\.semSwitchAsk', \{ model: deviceLabel \}\)/)
    // The download and the readiness are those of the model shown.
    assert.match(ui, /useDeviceModel\(deviceModel\)/)
    // Every model of the device in the ONE picker, each with its state (`ui/CapabilityPicker.tsx`).
    assert.match(ui, /useDeviceModelsSource\('embeddings', DEVICE_EMBEDDING_MODELS\)/)
    assert.match(ui, /modelTestId: 'semantic-device-model'/)
    const en = src('i18n/en.ts')
    assert.match(en, /'od\.semSwitchAsk':\s*'[^']*again[^']*deleted/)
  })

  test('App: turned on, switched or chosen while off, the device model is saved through its check', () => {
    const app = src('App.tsx')
    assert.match(app, /deviceEmbeddingModel: deviceEmbeddingModelOf\(chosen\.model\)/)
    assert.match(
      app,
      /semanticEngine: 'device', deviceEmbeddingModel: deviceEmbeddingModelOf\(model\)/,
    )
    assert.match(app, /update\(\{ deviceEmbeddingModel: deviceEmbeddingModelOf\(id\) \}\)/)
    // The embedder is the registry's device backend - the model saved - with its key (`route.ts`).
    assert.match(app, /\? deviceBackendId\(deviceEmbedModel\)/)
    assert.match(src('capabilities/route.ts'), /key: deviceEmbeddingKey\(DEVICE_MODELS\[device\]\)/)
  })
})
