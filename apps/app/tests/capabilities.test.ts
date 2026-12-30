import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { createRunLedger } from '../src/capabilities/ledger.ts'
import {
  decideUse,
  personPicked,
  quoteIsTheirs,
  type UseChoice,
} from '../src/capabilities/policy.ts'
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
import type { DeviceModelId } from '../src/device-models/models.ts'
import { imageRouterDescription } from '../src/agent/image-tool.ts'
import { systemInstruction } from '../src/agent/instructions.ts'
import { PICTURE_CHOICES } from '../src/state/settings.ts'
import { transcribeRouterDescription } from '../src/agent/transcribe-tool.ts'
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

const ctx = (
  said: string,
  choice: UseChoice,
  extra: { requested?: string; quote?: string; choices?: string[] } = {},
) => ({
  said: [said],
  choice,
  choices: extra.choices ?? [],
  ...(extra.requested !== undefined ? { requested: extra.requested } : {}),
  ...(extra.quote !== undefined ? { quote: extra.quote } : {}),
})

describe('with "Questions to you" off, nothing tells the model to call ask_user', () => {
  test('the instruction, with any choice about pictures', () => {
    for (const choice of PICTURE_CHOICES) {
      const on = systemInstruction(choice, 'Nano Banana 2')
      // asks is the last of the instruction's arguments.
      const off = systemInstruction(
        choice,
        'Nano Banana 2',
        false,
        false,
        undefined,
        false,
        'provider',
        false,
        undefined,
        undefined,
        undefined,
        false,
      )
      assert.ok(on.includes('ask_user') || choice !== 'ask', choice)
      assert.doesNotMatch(off, /ask_user/, choice)
    }
  })
  test('the descriptions of the model routers', () => {
    for (const text of [imageRouterDescription, transcribeRouterDescription]) {
      assert.match(text(true), /ask_user/)
      assert.doesNotMatch(text(false), /ask_user|user-picked/)
    }
  })
  test('the refusals', () => {
    const reg = computeRegistry(inputs({ ready: ['flux2-klein-4b'] }))
    const sana = deviceBackendId('sana-sprint-0.6b')
    const refused = [
      ctx('a cat', 'default', { requested: 'nope' }),
      ctx('a cat', 'default', { requested: FLUX }),
      ctx('a cat', 'default', { requested: sana }),
      ctx('a cat', 'user-named', { requested: FLUX, quote: 'use flux' }),
      ctx('a cat', 'user-picked', { requested: FLUX }),
    ]
    for (const asked of refused) {
      const on = decideUse(reg, 'image', asked)
      const off = decideUse(reg, 'image', { ...asked, asks: false })
      assert.equal(on.ok, false)
      assert.equal(off.ok, false)
      assert.ok(!off.ok && !off.message.includes('ask_user'), !off.ok ? off.message : '')
    }
  })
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
    // The role's decision models, then the classifier on this device (the registry's own).
    assert.deepEqual(
      of(reg, 'decisions').map((b) => b.id),
      ['google/gemini-decision', deviceBackendId('mdeberta-v3-xnli')],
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

describe('the policy: whose choice it is, checked against what the person did', () => {
  test('default: the Settings default runs; nothing else does, paid or free', () => {
    const reg = computeRegistry(inputs({ ready: ['flux2-klein-4b'] }))
    const d = decideUse(reg, 'image', ctx('картинку слона', 'default'))
    assert.equal(d.ok && d.backend.id, NANO)
    const flux = decideUse(reg, 'image', ctx('картинку слона', 'default', { requested: FLUX }))
    assert.equal(!flux.ok && flux.need, 'ask')
    const paid = computeRegistry(inputs({ selectedImage: FLUX, ready: ['flux2-klein-4b'] }))
    const nano = decideUse(paid, 'image', ctx('a cat', 'default', { requested: NANO }))
    assert.equal(!nano.ok && nano.need, 'ask')
  })

  test('user-named: a ready backend runs when the quote is in what the person wrote', () => {
    const reg = computeRegistry(inputs({ ready: ['flux2-klein-4b'] }))
    const d = decideUse(
      reg,
      'image',
      ctx('картинку слона через FLUX', 'user-named', { requested: FLUX, quote: 'через  flux' }),
    )
    assert.equal(d.ok && d.backend.id, FLUX)
  })

  test('user-named: a quote that is not in what the person wrote is refused - the model cannot invent a request', () => {
    const reg = computeRegistry(inputs({ selectedImage: FLUX, ready: ['flux2-klein-4b'] }))
    const d = decideUse(
      reg,
      'image',
      ctx('a cat, please', 'user-named', { requested: NANO, quote: 'use nano banana' }),
    )
    assert.equal(!d.ok && d.need, 'ask')
    const empty = decideUse(
      reg,
      'image',
      ctx('a cat', 'user-named', { requested: NANO, quote: '' }),
    )
    assert.equal(empty.ok, false)
  })

  test('the quote check is the same in every language and script', () => {
    const said = [
      'Нарисуй слона через Flux, пожалуйста',
      'Draw an elephant with   FLUX please',
      '象の絵をＦＬＵＸで描いて',
      'ارسم فيلا باستخدام flux من فضلك',
    ]
    const quotes = ['через flux', 'with flux', 'fluxで描いて', 'باستخدام flux']
    said.forEach((s, i) => assert.equal(quoteIsTheirs(quotes[i], [s]), true, s))
    assert.equal(quoteIsTheirs('через nano banana', said), false)
    assert.equal(quoteIsTheirs('ナノバナナ', said), false)
    assert.equal(quoteIsTheirs('باستخدام nano', said), false)
    assert.equal(quoteIsTheirs('   ', said), false)
  })

  test('user-picked: only after a real pick of an option that names the backend', () => {
    const reg = computeRegistry(inputs({ selectedImage: FLUX, ready: ['flux2-klein-4b'] }))
    const label = find(reg, 'image', NANO)!.label
    const none = decideUse(reg, 'image', ctx('a cat', 'user-picked', { requested: NANO }))
    assert.equal(!none.ok && none.need, 'ask')
    const other = decideUse(
      reg,
      'image',
      ctx('a cat', 'user-picked', { requested: NANO, choices: ['FLUX.2 klein 4B free'] }),
    )
    assert.equal(other.ok, false)
    const picked = decideUse(
      reg,
      'image',
      ctx('a cat', 'user-picked', { requested: NANO, choices: [`${label} (paid)`] }),
    )
    assert.equal(picked.ok && picked.backend.id, NANO)
  })

  test('not ready: never runs, whoever chose it - one to download says where', () => {
    const reg = computeRegistry(inputs({ downloading: ['sana-sprint-0.6b'] }))
    const flux = decideUse(
      reg,
      'image',
      ctx('через flux', 'user-named', { requested: FLUX, quote: 'flux' }),
    )
    assert.equal(!flux.ok && flux.need, 'download')
    assert.match(!flux.ok ? flux.message : '', /Settings → Images/)
    const sana = decideUse(
      reg,
      'image',
      ctx('x', 'user-picked', {
        requested: 'device:sana-sprint-0.6b',
        choices: ['SANA-Sprint 0.6B'],
      }),
    )
    assert.equal(!sana.ok && sana.need, 'download')
    const cannot = computeRegistry(inputs({ ready: ['flux2-klein-4b'], noF16: ['flux2-klein-4b'] }))
    const d = decideUse(
      cannot,
      'image',
      ctx('flux', 'user-named', { requested: FLUX, quote: 'flux' }),
    )
    assert.equal(!d.ok && d.need, 'setup')
  })

  test('an unknown model is refused with the list; no default is "setup"', () => {
    const reg = computeRegistry(inputs({ ready: ['flux2-klein-4b'] }))
    const d = decideUse(reg, 'image', ctx('a cat', 'default', { requested: 'dall-e-9' }))
    assert.equal(!d.ok && d.need, 'unknown')
    assert.match(!d.ok ? d.message : '', /device:flux2-klein-4b/)
    const none = computeRegistry({ ...inputs({}), selected: {} })
    const n = decideUse(none, 'image', ctx('a cat', 'default'))
    assert.equal(!n.ok && n.need, 'setup')
  })

  test("a pick matches the backend by its id, model id or label - never by another's", () => {
    const reg = computeRegistry(inputs({ ready: ['flux2-klein-4b'] }))
    const flux = find(reg, 'image', FLUX)!
    assert.equal(personPicked(flux, ['Нарисовать SVG']), false)
    assert.equal(personPicked(flux, [`${find(reg, 'image', NANO)!.label} (платно)`]), false)
    assert.equal(personPicked(flux, ['FLUX.2 klein 4B — бесплатно']), true)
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
    l.observe({ type: 'message.delivered', id: 'm', text: 'лучше SANA', at: 'step' })
    assert.deepEqual(l.said(), ['через flux', 'лучше SANA'])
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
