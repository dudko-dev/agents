import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import {
  parseAnthropicModels,
  parseGoogleModels,
  parseOpenAIModels,
  parseOpenRouterModels,
} from '../src/providers/listing.ts'
import { CLOUDFLARE_MODELS } from '../src/providers/cloudflare-models.ts'
import type { ModelInfo } from '../src/providers/types.ts'
import {
  anthropicClass,
  googleClass,
  openaiClass,
  cloudflareClass,
} from '../src/models/families.ts'
import {
  applyOverrides,
  eligibleModels,
  isStale,
  LISTING_MAX_AGE_MS,
  pickTiers,
  runWindow,
} from '../src/models/tiers.ts'

const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'))

const ids = (picks: ReturnType<typeof pickTiers>) =>
  picks && [picks.smart.model.id, picks.medium.model.id, picks.cheap.model.id]

const google = parseGoogleModels(fixture('google-models.json'))
const anthropic = fixture('anthropic-models.json').pages.flatMap(
  parseAnthropicModels,
) as ModelInfo[]
const openai = parseOpenAIModels(fixture('openai-models.json'))
const openrouter = parseOpenRouterModels(fixture('openrouter-models.json'))

const model = (id: string, extra: Partial<ModelInfo> = {}): ModelInfo => ({
  id,
  label: id,
  tools: true,
  ...extra,
})

describe('family tables', () => {
  test('Anthropic: both naming orders, dates apart from versions', () => {
    assert.deepEqual(anthropicClass('claude-opus-5-5')?.version, [5, 5])
    assert.equal(anthropicClass('claude-sonnet-4-5-20250929')?.date, 20250929)
    assert.deepEqual(anthropicClass('claude-3-7-sonnet-20250219')?.version, [3, 7])
    assert.equal(anthropicClass('claude-3-7-sonnet-20250219')?.kind, 'medium')
    assert.deepEqual(anthropicClass('claude-opus-4.5')?.version, [4, 5])
    assert.equal(anthropicClass('claude-fable-5-1')?.kind, 'premium')
    assert.equal(anthropicClass('claude-instant-1'), undefined)
  })
  test('Google: pro / flash / flash-lite only; image, tts, live, omni, customtools and -latest are not families', () => {
    assert.equal(googleClass('gemini-3.8-flash')?.kind, 'medium')
    assert.equal(googleClass('gemini-3.5-flash-lite')?.kind, 'cheap')
    assert.equal(googleClass('gemini-3.1-pro-preview')?.preview, true)
    assert.equal(googleClass('gemini-2.5-flash-preview-09-2025')?.preview, true)
    for (const id of [
      'gemini-3.1-pro-preview-customtools',
      'gemini-3.1-flash-image',
      'gemini-3.8-flash-tts',
      'gemini-omni-1.2-flash',
      'gemini-flash-latest',
      'gemini-3.8-live',
      'gemini-4-argon',
    ]) {
      assert.equal(googleClass(id), undefined, id)
    }
  })
  test('OpenAI: GPT-5 and GPT-6 names, o-series after GPT, pro is premium', () => {
    assert.equal(openaiClass('gpt-6-astra')?.kind, 'smart')
    assert.equal(openaiClass('gpt-6.1-sol')?.kind, 'medium')
    assert.equal(openaiClass('gpt-6-luna')?.kind, 'cheap')
    assert.equal(openaiClass('gpt-5-mini-2025-08-07')?.date, 20250807)
    assert.equal(openaiClass('o3')?.priority, 1)
    assert.equal(openaiClass('gpt-5.5-pro')?.kind, 'premium')
    assert.equal(openaiClass('o3-pro')?.kind, 'premium')
    assert.equal(openaiClass('gpt-4o-realtime-preview'), undefined)
  })
  test('Cloudflare: known families by strength, others by the parameter count', () => {
    assert.equal(cloudflareClass('@cf/zai-org/glm-5.3')?.kind, 'smart')
    assert.equal(cloudflareClass('@cf/zai-org/glm-4.7-flash')?.kind, 'cheap')
    assert.equal(cloudflareClass('@cf/ibm-granite/granite-4.0-h-micro')?.kind, undefined)
    assert.equal(cloudflareClass('@cf/acme/newthing-70b')?.kind, 'medium')
    assert.equal(cloudflareClass('@cf/acme/tiny-1b')?.kind, undefined)
  })
})

describe('picks per provider (recorded-shape listings)', () => {
  test('Google (a real listing): newest Pro (a preview: no stable Pro of 3.x), newest Flash, newest Flash-Lite', () => {
    const picks = pickTiers('google', google)!
    assert.deepEqual(ids(picks), [
      'gemini-3.1-pro-preview',
      'gemini-3.8-flash',
      'gemini-3.5-flash-lite',
    ])
    assert.deepEqual(picks.smart.reason, { code: 'newest', family: 'Gemini Pro', preview: true })
    assert.equal(picks.distinct, 3)
    assert.equal(runWindow(picks), 1_048_576)
  })
  test('Google: a preview is passed over when a stable release of its version or newer exists', () => {
    const picks = pickTiers('google', [
      ...google,
      model('gemini-3.1-pro', { contextWindow: 1_048_576 }),
    ])!
    assert.equal(picks.smart.model.id, 'gemini-3.1-pro')
    assert.equal((picks.smart.reason as { preview: boolean }).preview, false)
  })
  test('Anthropic: newest Opus, Sonnet, Haiku; Fable is never picked on its own; windows from the family', () => {
    const picks = pickTiers('anthropic', anthropic)!
    assert.deepEqual(ids(picks), [
      'claude-opus-5-5',
      'claude-sonnet-5-5',
      'claude-haiku-4-5-20251001',
    ])
    assert.equal(runWindow(picks), 200_000)
  })
  test('OpenAI: GPT-6 Astra / Sol (newest) / Luna; no audio, image, embedding, pro or codex model', () => {
    const picks = pickTiers('openai', openai)!
    assert.deepEqual(ids(picks), ['gpt-6-astra', 'gpt-6.1-sol', 'gpt-6-luna'])
  })
  test('OpenAI without GPT-6: gpt-5.5 > gpt-5.5-mini > gpt-5-nano, the undated alias over a snapshot', () => {
    const five = openai.filter((m) => !m.id.startsWith('gpt-6'))
    assert.deepEqual(ids(pickTiers('openai', five)), ['gpt-5.5', 'gpt-5.5-mini', 'gpt-5-nano'])
    const noFive = five.filter((m) => !m.id.startsWith('gpt-5') && !m.id.startsWith('gpt-4'))
    assert.equal(
      pickTiers('openai', noFive)!.smart.model.id,
      'o3',
      'o-series when there is no GPT flagship',
    )
  })
  test('OpenRouter: newest flagship and middle model across vendors, the cheapest light one; no :free, router or tool-less model', () => {
    const picks = pickTiers('openrouter', openrouter)!
    assert.deepEqual(ids(picks), [
      'anthropic/claude-opus-5.5',
      'google/gemini-3.8-flash',
      'meta-llama/llama-4-scout',
    ])
    assert.deepEqual(picks.cheap.reason, { code: 'cheapest' })
    assert.ok(!openrouter.some((m) => m.id === 'thedrummer/rocinante-12b'), 'no tools: not listed')
    // A model that makes images is listed for `generate_image`, and is never a chat model.
    const image = openrouter.find((m) => m.id === 'google/gemini-3.1-flash-image')
    assert.deepEqual([image?.image, image?.tools], [true, false])
    assert.ok(!eligibleModels('openrouter', openrouter).some((m) => m.image))
  })
  test('OpenRouter with only unknown vendors: by price, dearest / middle / cheapest', () => {
    const unknown = openrouter.filter((m) => /^(moonshotai|qwen|z-ai)\//.test(m.id))
    const picks = pickTiers('openrouter', unknown)!
    assert.deepEqual(ids(picks), ['moonshotai/kimi-k3', 'z-ai/glm-5.3', 'qwen/qwen3.8-27b'])
    assert.deepEqual(
      [picks.smart.reason.code, picks.medium.reason.code, picks.cheap.reason.code],
      ['priciest', 'middle', 'cheapest'],
    )
  })
  test('Cloudflare (the built-in list): GLM-5.3, Qwen3.8, the cheapest capable light model', () => {
    const picks = pickTiers('cloudflare', CLOUDFLARE_MODELS)!
    assert.deepEqual(ids(picks), [
      '@cf/zai-org/glm-5.3',
      '@cf/qwen/qwen3.8-27b',
      '@cf/google/gemma-4-26b-a4b-it',
    ])
    assert.equal(runWindow(picks), 256_000)
  })
})

describe('fewer models, overrides, staleness', () => {
  test('three different models whenever there are three: the nearest one left fills a tier', () => {
    const sonnets = [
      model('claude-sonnet-5-5'),
      model('claude-sonnet-4-5-20250929'),
      model('claude-3-7-sonnet-20250219'),
    ]
    const picks = pickTiers('anthropic', sonnets)!
    assert.equal(picks.distinct, 3)
    assert.equal(picks.medium.model.id, 'claude-sonnet-5-5')
    assert.equal(picks.smart.reason.code, 'nearest')
  })
  test('two models: one plays two roles, and says whose', () => {
    const picks = pickTiers('anthropic', [model('claude-opus-5-5'), model('claude-sonnet-5-5')])!
    assert.equal(picks.distinct, 2)
    assert.equal(picks.cheap.model.id, 'claude-sonnet-5-5')
    assert.deepEqual(picks.cheap.reason, { code: 'reused', of: 'medium' })
  })
  test('one model: the only one, in every role', () => {
    const picks = pickTiers('anthropic', [model('claude-haiku-4-5')])!
    assert.equal(picks.distinct, 1)
    assert.deepEqual(picks.smart.reason, { code: 'only' })
    assert.equal(picks.medium.model.id, 'claude-haiku-4-5')
  })
  test('nothing that can drive the agent: no picks', () => {
    assert.equal(
      pickTiers('openai', [model('whisper-1'), model('text-embedding-3-large')]),
      undefined,
    )
    assert.equal(pickTiers('anthropic', [model('claude-fable-5-1')]), undefined, 'premium only')
  })
  test('an override wins; an id the listing lost is ignored', () => {
    const auto = pickTiers('anthropic', anthropic)!
    const picks = applyOverrides(
      'anthropic',
      auto,
      { cheap: 'claude-sonnet-4-5-20250929', smart: 'gone' },
      anthropic,
    )
    assert.equal(picks.cheap.model.id, 'claude-sonnet-4-5-20250929')
    assert.deepEqual(picks.cheap.reason, { code: 'override' })
    assert.equal(picks.smart.model.id, 'claude-opus-5-5')
    const fable = applyOverrides('anthropic', auto, { smart: 'claude-fable-5-1' }, anthropic)
    assert.equal(fable.smart.model.id, 'claude-fable-5-1', 'a premium model can be chosen by hand')
  })
  test('a listing is read again after seven days', () => {
    assert.equal(isStale(1000, 1000 + LISTING_MAX_AGE_MS - 1), false)
    assert.equal(isStale(1000, 1000 + LISTING_MAX_AGE_MS), true)
    assert.equal(isStale(Number.NaN, 0), true)
  })
  test('the same listing gives the same picks (pure, order-independent)', () => {
    const shuffled = [...openrouter].reverse()
    assert.deepEqual(
      ids(pickTiers('openrouter', shuffled)),
      ids(pickTiers('openrouter', openrouter)),
    )
  })
})
