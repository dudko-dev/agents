import assert from 'node:assert/strict'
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
import { providerPicks, type RolePicks } from '../src/models/rank.ts'
import { singleRolePicks } from '../src/models/roles.ts'
import { eligibleModels, runWindow } from '../src/models/tiers.ts'
import { parseGoogleModels } from '../src/providers/list/google.ts'
import { parseAnthropicModels } from '../src/providers/list/anthropic.ts'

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
    const notChat = listing.find((m) => !eligible.includes(m))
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
