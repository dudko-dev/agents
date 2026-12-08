import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { createRunLedger } from '../src/capabilities/ledger.ts'
import { decideUse, personPicked } from '../src/capabilities/policy.ts'
import { registryEntries } from '../src/device-chat/catalogue.ts'
import {
  BROWSER_VOICES_ID,
  CAPABILITIES,
  backendId,
  computeRegistry,
  defaultOf,
  deviceBackendId,
  find,
  of,
  type RegistryInputs,
} from '../src/capabilities/registry.ts'
import { imageWishOf } from '../src/capabilities/wishes.ts'
import type { DeviceModelId } from '../src/device-models/models.ts'
import { pickImageModel } from '../src/models/image.ts'
import { parseGoogleModels } from '../src/providers/list/google.ts'

/**
 * The capability registry (one source of truth for what can run now) and the policy the tool
 * wrappers enforce over it. Each rule of `policy.ts` is held here; the PR lists the mutation
 * checks (each rule's condition removed: its test fails).
 */

const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'))
const google = parseGoogleModels(fixture('google-models.json'))
const nano = pickImageModel('google', google)!.model
const NANO = backendId('google', nano.id)
const FLUX = deviceBackendId('flux2-klein-4b')

const inputs = (over: {
  ready?: DeviceModelId[]
  downloading?: DeviceModelId[]
  selectedImage?: string
  gpu?: boolean
  noF16?: DeviceModelId[]
}): RegistryInputs => ({
  connected: ['google'],
  listings: [{ provider: 'google', models: google }],
  selected: { image: over.selectedImage ?? NANO },
  device: {
    state: (id) =>
      over.ready?.includes(id)
        ? 'ready'
        : over.downloading?.includes(id)
          ? 'downloading'
          : 'missing',
    fit: (id) => (over.noF16?.includes(id) ? 'no-f16' : 'ok'),
    built: { wasm: true, gpu: over.gpu ?? true },
  },
})

const ctx = (goal: string, choices: string[] = [], requested?: string) => ({
  goal,
  choices,
  ...(requested !== undefined ? { requested } : {}),
})

describe('the registry', () => {
  test('every capability, the cloud models of a connected key and every model of this device', () => {
    const reg = computeRegistry(inputs({ ready: ['flux2-klein-4b'] }))
    for (const c of CAPABILITIES) assert.ok(reg[c], c)
    const images = of(reg, 'image')
    const nanoB = find(reg, 'image', NANO)!
    assert.equal(nanoB.kind, 'cloud')
    assert.equal(nanoB.billing, 'paid')
    assert.equal(nanoB.isDefault, true)
    assert.equal(images[0].id, NANO, 'the default first')
    const flux = find(reg, 'image', FLUX)!
    assert.deepEqual(flux.state, { s: 'ready' })
    assert.equal(flux.kind, 'device')
    assert.equal(flux.billing, 'free')
    assert.match(flux.note, /512×512/)
    const sana = find(reg, 'image', deviceBackendId('sana-sprint-0.6b'))!
    assert.equal(sana.state.s, 'needs-download')
    assert.ok(sana.state.s === 'needs-download' && sana.state.bytes > 1e9)
    // Chat models of the key, with their window and tool mode; on-device speech, embeddings.
    const chat = of(reg, 'chat')
    assert.ok(chat.length > 0 && chat.every((b) => b.chat && b.kind === 'cloud'))
    assert.ok(of(reg, 'transcription').some((b) => b.provider === 'device'))
    assert.ok(of(reg, 'embeddings').some((b) => b.id === 'device:multilingual-e5-small'))
    assert.ok(of(reg, 'speech').some((b) => b.id === 'device:kokoro-82m-en'))
    assert.deepEqual(defaultOf(reg, 'image')?.id, NANO)
  })

  test('a model that cannot run here is unavailable, with why - even when it is downloaded', () => {
    const reg = computeRegistry(
      inputs({ ready: ['flux2-klein-4b'], noF16: ['flux2-klein-4b'], gpu: true }),
    )
    const flux = find(reg, 'image', FLUX)!
    assert.equal(flux.state.s, 'unavailable')
    const noGpuBuild = computeRegistry(inputs({ ready: ['flux2-klein-4b'], gpu: false }))
    assert.equal(find(noGpuBuild, 'image', FLUX)!.state.s, 'unavailable')
  })

  test('chat on this device: the catalogue beside the downloads; the browser voices; decisions are their own', () => {
    const reg = computeRegistry({
      ...inputs({}),
      deviceChat: registryEntries(['Qwen3-8B-q4f16_1-MLC']),
      browserVoices: 3,
      decisionBackends: [
        {
          id: 'google/gemini-decision',
          capability: 'decisions',
          label: 'Gemini Decision',
          kind: 'cloud',
          billing: 'paid',
          state: { s: 'ready' },
          provider: 'google',
          modelId: 'gemini-decision',
          note: '',
          isDefault: false,
        },
      ],
      selected: { image: NANO, speech: BROWSER_VOICES_ID, decisions: 'google/gemini-decision' },
    })
    const qwen4 = find(reg, 'chat', 'webllm/Qwen3-4B-q4f16_1-MLC')!
    assert.equal(qwen4.state.s, 'needs-download')
    assert.ok(qwen4.state.s === 'needs-download' && qwen4.state.bytes > 1e9)
    assert.equal(qwen4.kind, 'device')
    assert.equal(qwen4.chat?.windowSource, 'device')
    assert.equal(find(reg, 'chat', 'webllm/Qwen3-8B-q4f16_1-MLC')!.state.s, 'ready')
    assert.equal(defaultOf(reg, 'speech')?.id, BROWSER_VOICES_ID)
    assert.deepEqual(
      of(reg, 'decisions').map((b) => b.id),
      ['google/gemini-decision'],
    )
    assert.equal(defaultOf(reg, 'decisions')?.capability, 'decisions')
    // No voices: no such backend.
    assert.equal(
      of(computeRegistry(inputs({})), 'speech').some((b) => b.id === BROWSER_VOICES_ID),
      false,
    )
  })

  test('the same inputs give the same version; a download changes it', () => {
    const a = computeRegistry(inputs({}))
    assert.equal(computeRegistry(inputs({})).version, a.version)
    assert.notEqual(computeRegistry(inputs({ ready: ['flux2-klein-4b'] })).version, a.version)
  })

  test('find by id, model id or an unambiguous label', () => {
    const reg = computeRegistry(inputs({ ready: ['flux2-klein-4b'] }))
    assert.equal(find(reg, 'image', 'flux2-klein-4b')?.id, FLUX)
    assert.equal(find(reg, 'image', 'FLUX.2 klein 4B')?.id, FLUX)
    assert.equal(find(reg, 'image', 'nope'), undefined)
  })
})

describe('what the person asks for', () => {
  test('families and kinds, in English and Russian', () => {
    assert.deepEqual(imageWishOf('через flux')?.families, ['flux'])
    assert.deepEqual(imageWishOf('а локальная модель?')?.kinds, ['device', 'server'])
    assert.deepEqual(imageWishOf('make it on this device')?.kinds, ['device'])
    assert.equal(imageWishOf('сделай бесплатно')?.billing, 'free')
    assert.deepEqual(imageWishOf('use nano banana')?.families, ['nano-banana'])
    assert.equal(imageWishOf('картинку велика создай'), undefined)
    assert.equal(imageWishOf('feel free to draw a cat'), undefined)
  })
})

describe('the policy', () => {
  test('P1: the paid default runs when the person asks for nothing else', () => {
    const reg = computeRegistry(inputs({ ready: ['flux2-klein-4b'] }))
    const d = decideUse(reg, 'image', ctx('картинку велика создай'))
    assert.equal(d.ok && d.backend.id, NANO)
  })

  test('P1: a paid model that is not the default needs the person to name or pick it', () => {
    const reg = computeRegistry(inputs({ selectedImage: FLUX, ready: ['flux2-klein-4b'] }))
    const refused = decideUse(reg, 'image', ctx('a cat', [], NANO))
    assert.equal(!refused.ok && refused.need, 'ask')
    const named = decideUse(reg, 'image', ctx('a cat with nano banana', [], NANO))
    assert.equal(named.ok, true)
    const picked = decideUse(reg, 'image', ctx('a cat', ['Nano Banana (paid)'], NANO))
    assert.equal(picked.ok, true)
  })

  test('the person names a downloaded model: it is used, with no model given and the paid default aside', () => {
    const reg = computeRegistry(inputs({ ready: ['flux2-klein-4b'] }))
    const d = decideUse(reg, 'image', ctx('через flux'))
    assert.equal(d.ok && d.backend.id, FLUX)
    assert.equal(d.ok && d.byWish, true)
    const local = decideUse(reg, 'image', ctx('а локальная модель?'))
    assert.equal(local.ok && local.backend.id, FLUX)
  })

  test('P2: the person names a model that is not downloaded: no substitute, paid or free', () => {
    const reg = computeRegistry(inputs({ ready: ['janus-pro-1b'] }))
    const d = decideUse(reg, 'image', ctx('через flux'))
    assert.equal(d.ok, false)
    assert.equal(!d.ok && d.need, 'ask')
    assert.match(!d.ok ? d.message : '', /not downloaded/)
    // The model passes the paid default by name: still refused.
    const nanoByName = decideUse(reg, 'image', ctx('через flux', [], NANO))
    assert.equal(nanoByName.ok, false)
    // A free substitute too.
    const janus = decideUse(reg, 'image', ctx('через flux', [], 'device:janus-pro-1b'))
    assert.equal(janus.ok, false)
  })

  test('P2: the person names a model that does not exist: refused until they pick in a card', () => {
    const reg = computeRegistry(inputs({}))
    const d = decideUse(reg, 'image', ctx('сделай через midjourney'))
    assert.equal(!d.ok && d.need, 'ask')
    assert.match(!d.ok ? d.message : '', /no such model/)
    const after = decideUse(
      reg,
      'image',
      ctx('сделай через midjourney', ['Nano Banana — платно, квота ключа'], NANO),
    )
    assert.equal(after.ok && after.backend.id, NANO)
  })

  test('P3: a backend that is not ready never runs; one to download says so', () => {
    const reg = computeRegistry(inputs({ downloading: ['sana-sprint-0.6b'] }))
    const flux = decideUse(reg, 'image', ctx('a cat', [], FLUX))
    assert.equal(!flux.ok && flux.need, 'download')
    assert.match(!flux.ok ? flux.message : '', /Settings → Images/)
    const sana = decideUse(reg, 'image', ctx('a cat', [], 'device:sana-sprint-0.6b'))
    assert.equal(!sana.ok && sana.need, 'download')
    const cannot = computeRegistry(inputs({ ready: ['flux2-klein-4b'], noF16: ['flux2-klein-4b'] }))
    const d = decideUse(cannot, 'image', ctx('a cat', [], FLUX))
    assert.equal(!d.ok && d.need, 'setup')
  })

  test('P4: an unknown model is refused with the list', () => {
    const reg = computeRegistry(inputs({ ready: ['flux2-klein-4b'] }))
    const d = decideUse(reg, 'image', ctx('a cat', [], 'dall-e-9'))
    assert.equal(!d.ok && d.need, 'unknown')
    assert.match(!d.ok ? d.message : '', /device:flux2-klein-4b/)
  })

  test("a pick matches the backend by its names, never by another's", () => {
    const reg = computeRegistry(inputs({ ready: ['flux2-klein-4b'] }))
    const nanoB = find(reg, 'image', NANO)!
    assert.equal(personPicked(nanoB, ['Нарисовать SVG']), false)
    assert.equal(personPicked(nanoB, ['FLUX.2 klein (бесплатно)']), false)
    assert.equal(personPicked(nanoB, ['Через Nano Banana']), true)
  })
})

describe('the run ledger: only a real click is a choice', () => {
  const asked = {
    type: 'user.question-asked',
    id: 'q1',
    options: [{ label: 'Nano Banana', description: 'paid' }, { label: 'SVG' }],
  }
  test('a click on an offered option is recorded with its words', () => {
    const l = createRunLedger()
    l.observe({ type: 'run.start', goal: 'через flux' })
    l.observe(asked)
    l.observe({
      type: 'user.question-answered',
      id: 'q1',
      action: 'choice',
      automatic: false,
      choice: ['Nano Banana'],
    })
    assert.equal(l.goal(), 'через flux')
    assert.deepEqual(l.choices(), ['Nano Banana paid'])
  })
  test('nothing the person did not click: automatic, declined, a label not offered, a new run', () => {
    const l = createRunLedger()
    l.observe({ type: 'run.start', goal: 'x' })
    l.observe(asked)
    for (const e of [
      { action: 'choice', automatic: true, choice: ['Nano Banana'] },
      { action: 'declined', automatic: false },
      { action: 'timeout', automatic: true },
      { action: 'choice', automatic: false, choice: ['Midjourney'] },
    ])
      l.observe({ type: 'user.question-answered', id: 'q1', ...e })
    assert.deepEqual(l.choices(), [])
    l.observe({
      type: 'user.question-answered',
      id: 'q1',
      action: 'choice',
      automatic: false,
      choice: ['SVG'],
    })
    l.observe({ type: 'run.start', goal: 'y' })
    assert.deepEqual(l.choices(), [], 'a new run starts with no choice')
  })
})
