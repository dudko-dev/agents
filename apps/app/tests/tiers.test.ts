import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import {
  parseAnthropicModels,
  parseGoogleModels,
  parseOpenAIModels,
  parseOpenRouterModels,
} from '../src/providers/listing.ts'
import type { ModelInfo } from '../src/providers/types.ts'
import {
  FAMILY_DATA,
  anthropicClass,
  googleClass,
  openaiClass,
  openrouterClass,
} from '../src/models/families.ts'
import {
  eligibleModels,
  isStale,
  LISTING_MAX_AGE_MS,
  pickTiers,
  runWindow,
} from '../src/models/tiers.ts'
import { resolveRoles } from '../src/models/roles.ts'

const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'))

const ids = (picks: ReturnType<typeof pickTiers>) =>
  picks && [picks.smart.model.id, picks.medium.model.id, picks.cheap.model.id]

const google = parseGoogleModels(fixture('google-models.json'))
/** The same listing as it was before Gemini 4. */
const gemini3 = google.filter((m) => !m.id.startsWith('gemini-4-'))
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
  test('Google: pro / flash / flash-lite and the Gemini 4 code names by id; image, tts, live, omni, customtools, -latest and unknown code names are not families', () => {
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
      'gemini-pro-latest',
      'gemini-3.8-live',
      // A code name is placed by its exact id only: a new one, or another version of one, waits
      // until it is read about (FAMILY_DATA.google.named).
      'gemini-4-xenon',
      'gemini-4.1-carbon',
      'gemini-4-carbon-preview',
      'gemini-4-neon-tts',
      'toString',
    ]) {
      assert.equal(googleClass(id), undefined, id)
    }
  })
  test("Gemini 4's code names: the tiers Google's pages give them, version 4, Argon after Carbon", () => {
    const placed = (id: string) => {
      const c = googleClass(id)
      return c && [c.kind, c.family, c.key, c.version, c.preview, c.priority]
    }
    assert.deepEqual(placed('gemini-4-carbon'), [
      'smart',
      'Gemini Carbon',
      'google:carbon',
      [4],
      false,
      0,
    ])
    assert.deepEqual(placed('gemini-4-argon'), [
      'smart',
      'Gemini Argon',
      'google:argon',
      [4],
      false,
      1,
    ])
    assert.deepEqual(placed('gemini-4-neon'), [
      'medium',
      'Gemini Neon',
      'google:neon',
      [4],
      false,
      0,
    ])
    assert.deepEqual(placed('gemini-4-hydrogen'), [
      'cheap',
      'Gemini Hydrogen',
      'google:hydrogen',
      [4],
      false,
      0,
    ])
    // The same table through OpenRouter's `google/` ids.
    assert.equal(openrouterClass('google/gemini-4-neon')?.kind, 'medium')
    assert.deepEqual(FAMILY_DATA.google.reviewedOutside, [], 'nothing left out on purpose')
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
})

describe('picks per provider (recorded-shape listings)', () => {
  test("Google (today's listing, 2026-11-30): Gemini 4 Carbon / Neon / Hydrogen, as Google's pages place them", () => {
    const picks = pickTiers('google', google)!
    assert.deepEqual(ids(picks), ['gemini-4-carbon', 'gemini-4-neon', 'gemini-4-hydrogen'])
    assert.deepEqual(picks.smart.reason, {
      code: 'newest',
      family: 'Gemini Carbon',
      preview: false,
    })
    assert.deepEqual(picks.medium.reason, { code: 'newest', family: 'Gemini Neon', preview: false })
    assert.deepEqual(picks.cheap.reason, {
      code: 'newest',
      family: 'Gemini Hydrogen',
      preview: false,
    })
    assert.equal(picks.distinct, 3)
    // The windows are the listing's (1,048,576 for all four).
    assert.equal(runWindow(picks), 1_048_576)
  })
  test('Google: version 4 ranks above 3.x in its tier - without Carbon, Argon is Smart (not 3.1 Pro); without the rest, 3.x', () => {
    const without = (...gone: string[]) => google.filter((m) => !gone.includes(m.id))
    assert.deepEqual(ids(pickTiers('google', without('gemini-4-carbon'))), [
      'gemini-4-argon',
      'gemini-4-neon',
      'gemini-4-hydrogen',
    ])
    assert.deepEqual(
      ids(pickTiers('google', without('gemini-4-carbon', 'gemini-4-argon', 'gemini-4-neon'))),
      ['gemini-3.1-pro-preview', 'gemini-3.8-flash', 'gemini-4-hydrogen'],
    )
    assert.deepEqual(ids(pickTiers('google', without('gemini-4-hydrogen'))), [
      'gemini-4-carbon',
      'gemini-4-neon',
      'gemini-3.5-flash-lite',
    ])
  })
  test('Google without Gemini 4: newest Pro (a preview: no stable Pro of 3.x), newest Flash, newest Flash-Lite', () => {
    const picks = pickTiers('google', gemini3)!
    assert.deepEqual(ids(picks), [
      'gemini-3.1-pro-preview',
      'gemini-3.8-flash',
      'gemini-3.5-flash-lite',
    ])
    assert.deepEqual(picks.smart.reason, { code: 'newest', family: 'Gemini Pro', preview: true })
  })
  test('Google: a preview is passed over when a stable release of its version or newer exists', () => {
    const picks = pickTiers('google', [
      ...gemini3,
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
  test('OpenAI, December 2026: GPT-6.3 Astra / GPT-6.2 Sol / Luna; Terra is Balanced only without Sol', () => {
    const listing = ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna'].map((id) =>
      model(id),
    )
    assert.deepEqual(openaiClass('gpt-6.1-terra')?.kind, 'medium')
    assert.deepEqual(ids(pickTiers('openai', listing)), [
      'gpt-6.3-astra',
      'gpt-6.2-sol',
      'gpt-6-luna',
    ])
    assert.deepEqual(
      ids(
        pickTiers(
          'openai',
          listing.filter((m) => m.id !== 'gpt-6.2-sol'),
        ),
      ),
      ['gpt-6.3-astra', 'gpt-6.1-terra', 'gpt-6-luna'],
    )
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
  test('a choice wins; an id the listing lost falls back to Auto; a premium model can be chosen', () => {
    const listings = [{ provider: 'anthropic' as const, models: anthropic }]
    const at = (choices: Parameters<typeof resolveRoles>[0]['choices']) =>
      resolveRoles({
        operator: 'anthropic',
        connected: ['anthropic'],
        listings,
        choices,
        across: false,
      })
    const { picks, fallbacks } = at({
      cheap: { provider: 'anthropic', id: 'claude-sonnet-4-5-20250929' },
      smart: { provider: 'anthropic', id: 'gone' },
    })
    assert.equal(picks!.cheap.model.id, 'claude-sonnet-4-5-20250929')
    assert.deepEqual(picks!.cheap.reason, { code: 'override' })
    assert.equal(picks!.smart.model.id, 'claude-opus-5-5')
    assert.deepEqual(
      fallbacks.map((f) => f.tier),
      ['smart'],
    )
    const fable = at({ smart: { provider: 'anthropic', id: 'claude-fable-5-1' } }).picks!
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
