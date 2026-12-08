import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { VirtualFileSystem, type MediaImageModel } from '@dudko.dev/agent-web'
import { createImageRouter, imageModelsNow } from '../src/agent/image-tool.ts'
import { createRunLedger } from '../src/capabilities/ledger.ts'
import {
  backendId,
  computeRegistry,
  deviceBackendId,
  type Backend,
  type RegistryInputs,
} from '../src/capabilities/registry.ts'
import type { DeviceModelId } from '../src/device-models/models.ts'
import { pickImageModel } from '../src/models/image.ts'
import { parseGoogleModels } from '../src/providers/list/google.ts'

/**
 * `generate_image` routed by the capability registry: the person's word picks the model, a paid
 * substitute waits for their pick, and nothing is built - nor paid - for a refused call.
 */

const google = parseGoogleModels(
  JSON.parse(readFileSync(new URL('./fixtures/google-models.json', import.meta.url), 'utf8')),
)
const NANO = backendId('google', pickImageModel('google', google)!.model.id)
const FLUX = deviceBackendId('flux2-klein-4b')
// A 1 × 1 PNG.
const PNG = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  ),
  (c) => c.charCodeAt(0),
)

const fakeModel = (modelId: string): MediaImageModel =>
  ({
    specificationVersion: 'v4',
    provider: 'test',
    modelId,
    maxImagesPerCall: 1,
    doGenerate: async () => ({
      images: [PNG],
      warnings: [],
      response: { timestamp: new Date(), modelId, headers: undefined },
    }),
  }) as unknown as MediaImageModel

const setup = (ready: DeviceModelId[]) => {
  const inputs: RegistryInputs = {
    connected: ['google'],
    listings: [{ provider: 'google', models: google }],
    selected: { image: NANO },
    device: {
      state: (id) => (ready.includes(id) ? 'ready' : 'missing'),
      fit: () => 'ok',
      built: { wasm: true, gpu: true },
    },
  }
  const registry = computeRegistry(inputs)
  const ledger = createRunLedger()
  const built: string[] = []
  const tool = createImageRouter({
    registry: () => registry,
    ledger,
    build: async (b: Backend) => {
      built.push(b.id)
      return fakeModel(b.modelId)
    },
    files: new VirtualFileSystem({ memory: true }),
    maxCalls: 4,
    timeoutMs: () => undefined,
  })
  const call = (input: Record<string, unknown>) =>
    tool.execute!(input as never, { toolCallId: 't1', messages: [] } as never) as Promise<
      Record<string, unknown>
    >
  return { registry, ledger, built, call }
}

describe('generate_image over the registry', () => {
  test('"через flux" with FLUX downloaded: FLUX on the device makes it, Google is never built', async () => {
    const { ledger, built, call } = setup(['flux2-klein-4b'])
    ledger.observe({ type: 'run.start', goal: 'через flux' })
    const out = await call({ prompt: 'an elephant' })
    assert.deepEqual(built, [FLUX])
    assert.deepEqual(out.madeBy, {
      id: FLUX,
      label: 'FLUX.2 klein 4B',
      where: 'this device',
      cost: 'free',
    })
    assert.match(String(out.path), /^\/media\//)
  })

  test('"через flux" with FLUX NOT downloaded: refused with the download named; nothing built', async () => {
    const { ledger, built, call } = setup([])
    ledger.observe({ type: 'run.start', goal: 'через flux' })
    await assert.rejects(call({ prompt: 'an elephant' }), /not downloaded/)
    await assert.rejects(call({ prompt: 'an elephant', model: NANO }), /ask_user/)
    assert.deepEqual(built, [])
  })

  test('no flux at all: Nano Banana only after the person picked it in a card', async () => {
    const { ledger, built, call } = setup([])
    ledger.observe({ type: 'run.start', goal: 'сделай через midjourney' })
    await assert.rejects(call({ prompt: 'an elephant', model: NANO }), /no such model/)
    assert.deepEqual(built, [])
    ledger.observe({
      type: 'user.question-asked',
      id: 'q',
      options: [{ label: 'Nano Banana', description: 'платно' }, { label: 'SVG' }],
    })
    ledger.observe({
      type: 'user.question-answered',
      id: 'q',
      action: 'choice',
      automatic: false,
      choice: ['Nano Banana'],
    })
    const out = await call({ prompt: 'an elephant', model: NANO })
    assert.deepEqual(built, [NANO])
    assert.equal((out.madeBy as { cost: string }).cost, "paid with the key's image quota")
  })

  test('nothing asked for: the Settings default, and the result says it was paid', async () => {
    const { ledger, built, call } = setup(['flux2-klein-4b'])
    ledger.observe({ type: 'run.start', goal: 'картинку велика создай' })
    const out = await call({ prompt: 'an elephant' })
    assert.deepEqual(built, [NANO])
    assert.match(String(out.say), /paid with the key's image quota/)
  })

  test('the STATE lists the models now: FLUX on this device, free, ready; Nano Banana paid, the default', () => {
    const { registry } = setup(['flux2-klein-4b'])
    const text = imageModelsNow(registry)
    assert.match(text, /device:flux2-klein-4b - FLUX\.2 klein 4B: on this device, free, ready/)
    assert.match(text, /PAID \(the key's quota\), ready, the Settings default/)
    assert.match(text, /never the chat model/)
  })
})
