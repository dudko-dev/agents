import assert from 'node:assert/strict'
import { unfitReason } from '../src/models/fitness.ts'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import {
  QUICK,
  QUICK_LIMIT,
  QUICK_LIMIT_EACH,
  effectivePicks,
  menuRows,
  parseQuickId,
  quickModelId,
  quickModels,
} from '../src/models/quick.ts'
import { classify } from '../src/models/classify.ts'
import { acrossPicks, providerPicks, type RolePicks } from '../src/models/rank.ts'
import { singleRolePicks } from '../src/models/roles.ts'
import { eligibleModels, runWindow } from '../src/models/tiers.ts'
import { parseGoogleModels } from '../src/providers/list/google.ts'
import { parseAnthropicModels } from '../src/providers/list/anthropic.ts'
import { parseOpenAIModels } from '../src/providers/list/openai.ts'
import type { ModelInfo, ProviderId } from '../src/providers/types.ts'

const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'))
const listing = parseGoogleModels(fixture('google-models.json'))
const claude = fixture('anthropic-models.json').pages.flatMap((p: unknown) =>
  parseAnthropicModels(p),
)
const eligible = eligibleModels('google', listing)
const auto = providerPicks('google', listing)!
const listings = [
  { provider: 'google' as const, models: listing },
  { provider: 'anthropic' as const, models: claude },
]

describe('one model for everything', () => {
  test('a chosen model plays all three roles: no tiers, no escalation', () => {
    const picks = singleRolePicks(listings, { provider: 'google', id: auto.cheap.model.id })!
    assert.deepEqual(
      [picks.smart.model.id, picks.medium.model.id, picks.cheap.model.id],
      Array(3).fill(auto.cheap.model.id),
    )
    assert.equal(picks.smart.provider, 'google')
    assert.equal(picks.distinct, 1, 'use-app-agent mounts executor tiers only when distinct > 1')
    assert.equal(runWindow(picks), auto.cheap.model.contextWindow ?? runWindow(picks))
  })
  test('one model of ANOTHER provider than the chat provider: every role on it', () => {
    const id = eligibleModels('anthropic', claude)[0].id
    const picks = singleRolePicks(listings, { provider: 'anthropic', id })!
    assert.deepEqual(
      [picks.smart.provider, picks.medium.provider, picks.cheap.provider],
      ['anthropic', 'anthropic', 'anthropic'],
    )
    // The same id under the wrong provider is not that model.
    assert.equal(singleRolePicks(listings, { provider: 'google', id }), undefined)
  })
  test('Auto is the roles; a model that cannot run the agent (or is gone) falls back to Auto', () => {
    assert.equal(effectivePicks(auto, undefined).picks, auto)
    assert.equal(effectivePicks(auto, undefined).single, undefined)
    const one = effectivePicks(
      auto,
      singleRolePicks(listings, { provider: 'google', id: auto.medium.model.id }),
    )
    assert.deepEqual(one.single, { provider: 'google', id: auto.medium.model.id })
    assert.equal(one.picks?.distinct, 1)
    const notChat = listing.find(
      (m) => !eligible.includes(m) && unfitReason('google', m) !== 'too-small',
    )
    for (const gone of ['no-such-model', notChat?.id ?? 'x']) {
      const back = effectivePicks(auto, singleRolePicks(listings, { provider: 'google', id: gone }))
      assert.equal(back.picks, auto, gone)
      assert.equal(back.single, undefined)
    }
    // A provider that is not connected (no listing) has no model to give.
    assert.equal(singleRolePicks([listings[0]], { provider: 'anthropic', id: 'x' }), undefined)
    assert.deepEqual(effectivePicks(undefined, undefined), { picks: undefined, single: undefined })
  })
})

describe("the menu's models", () => {
  test('the three picks first with their roles, then the rest, capped; every one can run the agent', () => {
    const { models, more } = quickModels('google', auto, eligible, undefined)
    assert.deepEqual(
      models.slice(0, auto.distinct).flatMap((q) => q.tiers),
      ['smart', 'medium', 'cheap'],
    )
    assert.ok(models.length <= QUICK_LIMIT)
    assert.equal(models.length + more, eligible.length)
    assert.equal(new Set(models.map((q) => q.model.id)).size, models.length, 'no model twice')
    for (const q of models) assert.ok(eligible.includes(q.model), q.model.id)
    for (const q of models.slice(auto.distinct)) assert.deepEqual(q.tiers, [])
  })
  test('the chosen model is always in the list, right after the picks', () => {
    const hidden = eligible.filter(
      (m) =>
        !quickModels('google', auto, eligible, undefined).models.some((q) => q.model.id === m.id),
    )
    if (hidden.length === 0) return
    const chosen = hidden[hidden.length - 1]
    const { models } = quickModels('google', auto, eligible, { provider: 'google', id: chosen.id })
    assert.equal(models[auto.distinct].model.id, chosen.id)
    assert.ok(models.length <= QUICK_LIMIT)
    // The same id chosen on another provider is not this provider's.
    const other = quickModels('google', auto, eligible, { provider: 'anthropic', id: chosen.id })
    assert.ok(!other.models.some((q) => q.model.id === chosen.id))
  })
  test("a provider's rows show only the roles that run on IT", () => {
    const opus = eligibleModels('anthropic', claude)[0]
    const mixed: RolePicks = {
      ...auto,
      smart: { model: opus, reason: { code: 'override' }, provider: 'anthropic' },
    }
    const google = quickModels('google', mixed, eligible, undefined)
    assert.deepEqual(google.models[0].tiers, ['medium'])
    assert.ok(!google.models.some((q) => q.tiers.includes('smart')))
    // The same id under another provider (a reseller lists it too) is not THIS provider's role.
    const elsewhere: RolePicks = { ...auto, smart: { ...auto.smart, provider: 'openrouter' } }
    const own = quickModels('google', elsewhere, eligible, undefined).models
    assert.deepEqual(
      own.find((q) => q.model.id === auto.smart.model.id)?.tiers ?? [],
      [],
      'not Smart here',
    )
    const anthropic = quickModels(
      'anthropic',
      mixed,
      eligibleModels('anthropic', claude),
      undefined,
    )
    assert.equal(anthropic.models[0].model.id, opus.id)
    assert.deepEqual(anthropic.models[0].tiers, ['smart'])
  })
  test('a model with two roles is one row; newest first where the listing says when', () => {
    const [a, b, c] = eligible
    const two = { ...auto, cheap: auto.medium, distinct: 2 }
    assert.deepEqual(
      quickModels('google', two, eligible, undefined)
        .models.slice(0, 2)
        .map((q) => q.tiers),
      [['smart'], ['medium', 'cheap']],
    )
    const dated = [
      { ...a, created: 0 },
      { ...b, id: 'old', created: 100 },
      { ...c, id: 'new', created: 300 },
      { ...c, id: 'undated' },
    ]
    const pick = { model: dated[0], reason: { code: 'only' as const }, provider: 'google' as const }
    const only = { smart: pick, medium: pick, cheap: pick, distinct: 1 }
    assert.deepEqual(
      quickModels('google', only, dated, undefined, 3).models.map((q) => q.model.id),
      [a.id, 'new', 'old'],
    )
    assert.equal(quickModels('google', only, dated, undefined, 3).more, 1)
  })
  test('the order: Auto, Auto across providers (with several), each provider in its section, All models', () => {
    const providers = listings.map((l) => ({
      provider: l.provider,
      eligible: eligibleModels(l.provider, l.models),
    }))
    const rows = menuRows({ providers, picks: auto, chosen: undefined })
    assert.deepEqual(
      rows.slice(0, 2).map((r) => r.kind),
      ['auto', 'across'],
    )
    assert.equal(rows[rows.length - 1].kind, 'all')
    const models = rows.filter((r) => r.kind === 'model')
    // Each provider's rows together, in the order given: no provider comes back.
    const order = models.map((r) => r.provider)
    assert.deepEqual([...new Set(order)], ['google', 'anthropic'])
    assert.deepEqual(
      order,
      [...order].sort((x, y) => (x === y ? 0 : x === 'google' ? -1 : 1)),
    )
    for (const p of ['google', 'anthropic'])
      assert.ok(models.filter((r) => r.provider === p).length <= QUICK_LIMIT_EACH, p)
    // One provider: no "across" row, and the one-provider limit.
    const one = menuRows({ providers: providers.slice(0, 1), picks: auto, chosen: undefined })
    assert.ok(!one.some((r) => r.kind === 'across'))
    assert.ok(one.filter((r) => r.kind === 'model').length <= QUICK_LIMIT)
  })
  test('the menu\'s ids tell Auto, Auto across, a provider\'s model and "All models…" apart', () => {
    assert.equal(quickModelId(undefined), 'model:')
    assert.equal(
      quickModelId({ provider: 'google', id: 'gemini-3.8-flash' }),
      'model:google|gemini-3.8-flash',
    )
    assert.deepEqual(parseQuickId('model:'), { kind: 'auto' })
    assert.deepEqual(parseQuickId(QUICK.across), { kind: 'across' })
    assert.deepEqual(parseQuickId(QUICK.all), { kind: 'all' })
    // An OpenRouter id has its own slash and colon.
    assert.deepEqual(parseQuickId('model:openrouter|meta-llama/llama-4-scout:free'), {
      kind: 'model',
      choice: { provider: 'openrouter', id: 'meta-llama/llama-4-scout:free' },
    })
    for (const bad of ['model:evil|x', 'model:google|', 'model:|x', 'provider:google', 'x'])
      assert.equal(parseQuickId(bad), undefined, bad)
  })
})

describe("Google's section: the newest models, not the listing's order", () => {
  // Gemini's listing has no dates and names its oldest models first (2.5 Flash, 2.5 Pro, …, the
  // `-latest` aliases): the owner's menu under Auto across providers showed "3.5 Flash Lite (Fast),
  // 2.5 Flash, 2.5 Pro, Flash Latest" (2026-11-30).
  const openai = parseOpenAIModels(fixture('openai-models.json'))
  const section = (rows: ReturnType<typeof menuRows>, provider: ProviderId) =>
    rows
      .filter((r) => r.kind === 'model' && r.provider === provider)
      .map((r) => [r.model!.id, r.tiers!.join(',')])
  const providersOf = (...l: { provider: ProviderId; models: ModelInfo[] }[]) =>
    l.map((x) => ({ provider: x.provider, eligible: eligibleModels(x.provider, x.models) }))

  test("one provider: Gemini 4's three picks with their roles, then Argon, then the newest 3.x", () => {
    const rows = menuRows({
      providers: providersOf(listings[0]),
      picks: auto,
      chosen: undefined,
    })
    assert.deepEqual(section(rows, 'google'), [
      ['gemini-4-carbon', 'smart'],
      ['gemini-4-neon', 'medium'],
      ['gemini-4-hydrogen', 'cheap'],
      ['gemini-4-argon', ''],
      ['gemini-3.8-flash', ''],
      ['gemini-3.7-flash', ''],
      ['gemini-3.6-flash', ''],
      ['gemini-3.5-flash', ''],
    ])
  })
  test('Auto across providers: Google keeps one role, and its section is still Gemini 4 - no 2.5, no -latest alias', () => {
    const three = [...listings, { provider: 'openai' as const, models: openai }]
    const picks = acrossPicks(three)!
    assert.equal(picks.smart.model.id, 'gemini-4-carbon')
    assert.notEqual(picks.medium.provider, 'google')
    assert.notEqual(picks.cheap.provider, 'google')
    const rows = menuRows({ providers: providersOf(...three), picks, chosen: undefined })
    assert.deepEqual(section(rows, 'google'), [
      ['gemini-4-carbon', 'smart'],
      ['gemini-4-argon', ''],
      ['gemini-4-neon', ''],
      ['gemini-4-hydrogen', ''],
    ])
  })
  test("the owner's case - Google plays only Fast: that row, then Gemini 4's others", () => {
    const opus = eligibleModels('anthropic', claude)[0]
    const sol = eligibleModels('openai', openai).find((m) => m.id === 'gpt-6.1-sol')!
    const fast = { ...auto.cheap, provider: 'google' as const }
    const picks: RolePicks = {
      smart: { model: opus, reason: { code: 'override' }, provider: 'anthropic' },
      medium: { model: sol, reason: { code: 'override' }, provider: 'openai' },
      cheap: fast,
      distinct: 3,
    }
    const rows = menuRows({
      providers: providersOf(...listings, { provider: 'openai', models: openai }),
      picks,
      chosen: undefined,
    })
    assert.deepEqual(section(rows, 'google'), [
      ['gemini-4-hydrogen', 'cheap'],
      ['gemini-4-carbon', ''],
      ['gemini-4-argon', ''],
      ['gemini-4-neon', ''],
    ])
  })
  test('an alias or a variant never comes before a model of a family, whatever the order of the listing', () => {
    const reversed = [...eligible].reverse()
    const { models } = quickModels('google', undefined, reversed, undefined, eligible.length)
    const order = models.map((q) => q.model.id)
    const inFamily = models.map((q) => classify('google', q.model).kind !== undefined)
    // Every model of a family, then every one of none: never the other way round.
    assert.deepEqual(
      inFamily,
      [...inFamily].sort((a, b) => Number(b) - Number(a)),
    )
    for (const alias of ['gemini-flash-latest', 'gemini-flash-lite-latest', 'gemini-pro-latest'])
      assert.ok(order.indexOf(alias) >= inFamily.indexOf(false), alias)
    // Newer versions first, a stable release before a preview of its version - in either order
    // of the listing (Google's names the 3.1 Flash-Lite preview before the release).
    for (const listing of [eligible, reversed]) {
      const ids = quickModels('google', undefined, listing, undefined, eligible.length).models.map(
        (q) => q.model.id,
      )
      assert.ok(ids.indexOf('gemini-3.8-flash') < ids.indexOf('gemini-3-flash-preview'))
      assert.ok(ids.indexOf('gemini-3.1-flash-lite') < ids.indexOf('gemini-3.1-flash-lite-preview'))
      assert.ok(ids.indexOf('gemini-3.5-flash') < ids.indexOf('gemini-2.5-pro'))
    }
  })
  test("the person's own models keep the order their listing gives (a size is not a release)", () => {
    const listed = (...ids: string[]) => ids.map((id) => ({ id, label: id, tools: true }))
    for (const [provider, own] of [
      ['local:main', listed('qwen2.5:7b', 'llama3.1:70b', 'phi4:14b')],
      // On this device every model is in a size class (`onDeviceClass`): still not a release.
      [
        'webllm',
        listed(
          'Qwen2.5-0.5B-Instruct-q4f16_1-MLC',
          'Llama-3.1-8B-Instruct-q4f16_1-MLC',
          'Llama-3.2-1B-Instruct-q4f16_1-MLC',
        ),
      ],
    ] as const)
      assert.deepEqual(
        quickModels(provider, undefined, own, undefined).models.map((q) => q.model.id),
        own.map((m) => m.id),
        provider,
      )
  })
})
