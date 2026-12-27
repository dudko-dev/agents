import assert from 'node:assert/strict'
import { unfitReason } from '../src/models/fitness.ts'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { classify } from '../src/models/classify.ts'
import { TIERS } from '../src/models/families.ts'
import {
  RANK_DATA,
  acrossPicks,
  classesOf,
  providerPicks,
  rankAcross,
  type ProviderListing,
} from '../src/models/rank.ts'
import {
  acrossOn,
  autoPicks,
  legacyRoleModels,
  offeredModels,
  providerRoles,
  resolveRoles,
  runFacts,
  type RoleModels,
} from '../src/models/roles.ts'
import { eligibleModels, pickTiers } from '../src/models/tiers.ts'
import { parseAnthropicModels } from '../src/providers/list/anthropic.ts'
import { parseDeepSeekModels } from '../src/providers/list/deepseek.ts'
import { parseGatewayModels } from '../src/providers/list/cloudflare-gateway.ts'
import { parseGoogleModels } from '../src/providers/list/google.ts'
import { parseKimiModels } from '../src/providers/list/kimi.ts'
import { parseLocalModels } from '../src/providers/list/local.ts'
import { parseOpenAIModels } from '../src/providers/list/openai.ts'
import { parseOpenRouterModels } from '../src/providers/list/openrouter.ts'
import { parseQwenModels } from '../src/providers/list/qwen.ts'
import { deviceModels } from '../src/device-chat/catalogue.ts'
import { DEVICE_DOWNLOADED, DEVICE_WINDOWS } from './helpers/device-chat.ts'
import { PROVIDER_IDS, type ModelInfo, type ProviderId } from '../src/providers/types.ts'

/**
 * The roles across providers (`models/rank.ts`, `models/roles.ts`): Auto across providers on the
 * recorded listings (fields only, no key), the person's choice per role of any provider, a choice
 * that falls back to Auto (and says so), the window and the images of the models in play.
 */

const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'))

const LISTINGS: Record<ProviderId, ModelInfo[]> = {
  google: parseGoogleModels(fixture('google-models.json')),
  anthropic: fixture('anthropic-models.json').pages.flatMap((p: unknown) =>
    parseAnthropicModels(p),
  ),
  openai: parseOpenAIModels(fixture('openai-models.json')),
  openrouter: parseOpenRouterModels(fixture('openrouter-models.json')),
  deepseek: parseDeepSeekModels(fixture('deepseek-models.json')),
  qwen: parseQwenModels(fixture('qwen-models.json')),
  kimi: parseKimiModels(fixture('kimi-models.json')),
  'cloudflare-gateway': parseGatewayModels(fixture('gateway-models.json')),
  'local:main': parseLocalModels(fixture('local-models.json').ollama),
  webllm: deviceModels(DEVICE_DOWNLOADED, DEVICE_WINDOWS),
}
const listingsOf = (...ids: ProviderId[]): ProviderListing[] =>
  ids.map((provider) => ({ provider, models: LISTINGS[provider] }))
const ids = (picks: { smart: P; medium: P; cheap: P }) =>
  TIERS.map((t) => `${picks[t].provider}|${picks[t].model.id}`)
type P = { provider: ProviderId; model: { id: string } }

describe('the rank data', () => {
  test('dated, and every family a provider picks from has its classes', () => {
    assert.match(RANK_DATA.asOf, /^\d{4}-\d{2}-\d{2}$/)
    for (const provider of PROVIDER_IDS) {
      const picks = pickTiers(provider, LISTINGS[provider])!
      for (const tier of TIERS) {
        const c = classify(provider, picks[tier].model)
        // A model of no family is ranked by its kind and price: only those may be missing. An
        // on-device model's classes are `RANK_DATA.onDevice`, whatever its size class.
        if (c.kind && !RANK_DATA.onDevice.providers.includes(provider))
          assert.ok(RANK_DATA.families[c.key], `${provider} ${c.key}`)
      }
    }
    for (const [key, [quality, cost]] of Object.entries(RANK_DATA.families)) {
      assert.ok(quality >= 1 && quality <= 5 && cost >= 1 && cost <= 5, key)
    }
  })
  test("Gemini 4's classes are its prices from 2026-12-01, when Carbon's and Argon's introductory price ends", () => {
    const of = (key: string) => RANK_DATA.families[key]
    // $4 / $20 (not the $2 / $10 "through November 30, 2026"): GPT-6 Astra's price and class.
    assert.deepEqual(of('google:carbon'), of('openai:gpt-astra'))
    assert.deepEqual(of('google:argon'), of('google:carbon'))
    // $3 / $15: Claude Sonnet's.
    assert.deepEqual(of('google:neon'), of('anthropic:sonnet'))
    // $1.50 / $7.50: Haiku's cost class ($1 / $5), and above Flash-Lite and Haiku in quality.
    assert.equal(of('google:hydrogen')[1], of('anthropic:haiku')[1])
    assert.ok(of('google:hydrogen')[0] > of('google:flash-lite')[0])
  })
  test('a model of no family: its kind and its listed price', () => {
    const unknown: ModelInfo = {
      id: 'acme/model-x',
      label: 'X',
      tools: true,
      price: { input: 0.2, output: 0.4 },
    }
    assert.deepEqual(classesOf('openrouter', unknown), { quality: 2, cost: 1 })
    assert.deepEqual(classesOf('openrouter', { ...unknown, price: undefined }).cost, 3)
  })
})

describe('Auto across providers', () => {
  test('one provider: exactly its own picks (nothing changes with one)', () => {
    for (const provider of PROVIDER_IDS) {
      const own = providerPicks(provider, LISTINGS[provider])!
      const across = acrossPicks(listingsOf(provider))!
      assert.deepEqual(ids(across), ids(own), provider)
    }
  })
  test('Google + Anthropic: each role from the provider that ranks first for it', () => {
    const picks = acrossPicks(listingsOf('google', 'anthropic'))!
    // Smart: Gemini 4 Carbon and Opus are of one class and one cost (from 2026-12-01); Carbon's
    // listed window is the larger.
    assert.equal(picks.smart.provider, 'google')
    assert.equal(picks.smart.model.id, 'gemini-4-carbon')
    // Balanced: Neon and Sonnet - one class, one price ($3 / $15); the window again.
    assert.equal(picks.medium.model.id, 'gemini-4-neon')
    // Fast: Hydrogen and Haiku cost alike; Hydrogen is of the better class.
    assert.equal(picks.cheap.model.id, 'gemini-4-hydrogen')
    assert.equal(picks.smart.reason.code, 'across')
  })
  test("Gemini 4 against every other cloud provider's picks: Carbon is Smart, the cheaper roles go to the cheaper models", () => {
    const picks = acrossPicks(listingsOf('google', 'anthropic', 'openai', 'deepseek', 'kimi'))!
    assert.deepEqual(ids(picks), [
      'google|gemini-4-carbon',
      'openai|gpt-6.1-sol',
      'deepseek|deepseek-flash',
    ])
  })
  test('a reason never points at a role of that provider alone ("the same as Balanced")', () => {
    const others = ['google', 'anthropic', 'openai', 'kimi', 'qwen'] as const
    for (const other of others) {
      const picks = acrossPicks(listingsOf(other, 'deepseek'))!
      for (const tier of ['smart', 'medium', 'cheap'] as const) {
        const reason = picks[tier].reason
        assert.equal(reason.code, 'across')
        if (reason.code === 'across') assert.notEqual(reason.of.code, 'reused', `${other} ${tier}`)
      }
    }
  })
  test('the order of the listings does not change the picks', () => {
    const a = acrossPicks(listingsOf('google', 'anthropic', 'openai', 'deepseek', 'kimi'))!
    const b = acrossPicks(listingsOf('kimi', 'deepseek', 'openai', 'anthropic', 'google'))!
    assert.deepEqual(ids(a), ids(b))
  })
  test("a vendor's own API before a reseller of the same family (OpenRouter)", () => {
    const picks = acrossPicks(listingsOf('openrouter', 'anthropic'))!
    // Both list Claude Opus 5.5 as their smart pick: the person's Anthropic key goes first.
    assert.equal(picks.smart.provider, 'anthropic')
  })
  test('Fast: the cheapest capable model, not the best', () => {
    const picks = acrossPicks(listingsOf('anthropic', 'deepseek'))!
    // Haiku is cost 3; DeepSeek Flash cost 1 and calls tools with a 1M window.
    assert.equal(picks.cheap.provider, 'deepseek')
    assert.equal(picks.smart.provider, 'anthropic')
  })
  test('a small window is a candidate only when no other is: one small window shrinks every step', () => {
    // Flash-Lite is the cheaper of the two - but with a 32k window it would shrink every step.
    const lite = LISTINGS.google.find((m) => m.id === 'gemini-3.5-flash-lite')!
    const haiku = { id: 'claude-haiku-4-5', label: 'Haiku', tools: true, contextWindow: 200_000 }
    const candidates = (window: number) => [
      {
        provider: 'google' as const,
        pick: { model: { ...lite, contextWindow: window }, reason: { code: 'only' as const } },
      },
      { provider: 'anthropic' as const, pick: { model: haiku, reason: { code: 'only' as const } } },
    ]
    assert.equal(rankAcross('cheap', candidates(1_048_576))[0].pick.model.id, lite.id)
    assert.equal(rankAcross('cheap', candidates(32_000))[0].pick.model.id, 'claude-haiku-4-5')
  })
  test('a model known to read images goes before one known not to (Smart)', () => {
    const base = { tools: true, contextWindow: 1_000_000, label: 'x' }
    const ranked = rankAcross('smart', [
      {
        provider: 'deepseek',
        pick: {
          model: { ...base, id: 'deepseek-v4-pro', vision: false },
          reason: { code: 'only' },
        },
      },
      {
        provider: 'qwen',
        pick: { model: { ...base, id: 'qwen4-max', vision: true }, reason: { code: 'only' } },
      },
    ])
    assert.equal(ranked[0].provider, 'qwen')
  })
  test('three different models when there are three to have', () => {
    for (const set of [
      listingsOf('google', 'anthropic'),
      listingsOf('deepseek', 'kimi'),
      listingsOf('google', 'anthropic', 'openai', 'openrouter', 'deepseek', 'qwen', 'kimi'),
    ]) {
      const picks = acrossPicks(set)!
      assert.equal(picks.distinct, 3, set.map((l) => l.provider).join(','))
    }
  })
})

describe('the roles: Auto with the choices on top', () => {
  const connected: ProviderId[] = ['google', 'anthropic']
  const listings = listingsOf('google', 'anthropic')
  const opus = eligibleModels('anthropic', LISTINGS.anthropic).find((m) => m.id.includes('opus'))!

  test('a role of another provider than the chat provider; the rest stay Auto', () => {
    const { picks, fallbacks } = resolveRoles({
      operator: 'google',
      connected,
      listings,
      choices: { smart: { provider: 'anthropic', id: opus.id } },
      across: false,
    })
    assert.equal(picks!.smart.provider, 'anthropic')
    assert.equal(picks!.smart.model.id, opus.id)
    assert.equal(picks!.smart.reason.code, 'override')
    assert.equal(picks!.medium.provider, 'google')
    assert.equal(picks!.distinct, 3)
    assert.deepEqual(fallbacks, [])
  })
  test('a provider disconnected: its role falls back to Auto, and says why', () => {
    const { picks, fallbacks } = resolveRoles({
      operator: 'google',
      connected: ['google'],
      listings, // its listing may still be in memory: not used without its key
      choices: { smart: { provider: 'anthropic', id: opus.id } },
      across: false,
    })
    assert.equal(picks!.smart.provider, 'google')
    assert.deepEqual(fallbacks, [
      { tier: 'smart', choice: { provider: 'anthropic', id: opus.id }, why: 'disconnected' },
    ])
  })
  test('a model that left the listing: Auto for that role, said; the others keep their choice', () => {
    const flash = { provider: 'google' as const, id: 'gemini-3.8-flash' }
    const { picks, fallbacks } = resolveRoles({
      operator: 'google',
      connected,
      listings,
      choices: { smart: { provider: 'anthropic', id: 'claude-retired-1' }, cheap: flash },
      across: false,
    })
    assert.equal(picks!.smart.model.id, 'gemini-4-carbon')
    assert.equal(picks!.cheap.model.id, 'gemini-3.8-flash')
    assert.deepEqual(
      fallbacks.map((f) => [f.tier, f.why]),
      [['smart', 'gone']],
    )
  })
  test('a model the listing has but that cannot drive the agent is not a choice', () => {
    const notChat = LISTINGS.google.find(
      (m) =>
        !eligibleModels('google', LISTINGS.google).includes(m) &&
        unfitReason('google', m) !== 'too-small',
    )!
    const { fallbacks } = resolveRoles({
      operator: 'google',
      connected,
      listings,
      choices: { medium: { provider: 'google', id: notChat.id } },
      across: false,
    })
    assert.equal(fallbacks[0]?.why, 'gone')
  })
  test('the same id under another provider is not that model', () => {
    const { fallbacks } = resolveRoles({
      operator: 'google',
      connected,
      listings,
      choices: { smart: { provider: 'google', id: opus.id } },
      across: false,
    })
    assert.equal(fallbacks[0]?.why, 'gone')
  })
  test('Auto across providers under the choices; off with one provider', () => {
    const across = resolveRoles({
      operator: 'anthropic',
      connected,
      listings,
      choices: {},
      across: true,
    })
    assert.equal(across.picks!.smart.provider, 'google')
    const plain = resolveRoles({
      operator: 'anthropic',
      connected,
      listings,
      choices: {},
      across: false,
    })
    assert.deepEqual(
      TIERS.map((t) => plain.picks![t].provider),
      ['anthropic', 'anthropic', 'anthropic'],
    )
    assert.equal(acrossOn(undefined, 1), false, 'one provider: nothing changes')
    assert.equal(acrossOn(true, 1), false)
    assert.equal(acrossOn(undefined, 2), true, 'on by default with more than one')
    assert.equal(acrossOn(false, 2), false)
    assert.equal(
      autoPicks({ operator: 'google', listings: listingsOf('google'), across: true })!.smart
        .provider,
      'google',
    )
  })
  test('Auto across providers uses only what is connected (a listing left of a provider whose key is gone is not)', () => {
    const { picks } = resolveRoles({
      operator: 'google',
      connected: ['google', 'deepseek'],
      listings: listingsOf('google', 'anthropic', 'deepseek'),
      choices: {},
      across: true,
    })
    for (const tier of TIERS) assert.notEqual(picks![tier].provider, 'anthropic', tier)
    // Anthropic's Opus would be the strongest - but its key is gone.
    const one = resolveRoles({
      operator: 'deepseek',
      connected: ['deepseek'],
      listings: listingsOf('anthropic', 'deepseek'),
      choices: {},
      across: true,
    })
    for (const tier of TIERS) assert.equal(one.picks![tier].provider, 'deepseek', tier)
  })
  test('no listing yet for the chat provider and no choice: no picks', () => {
    assert.equal(
      resolveRoles({ operator: 'google', connected, listings: [], choices: {}, across: false })
        .picks,
      undefined,
    )
  })
  test("before settings version 4 a role's choice was the chat provider's id", () => {
    assert.deepEqual(legacyRoleModels('google', { smart: 'gemini-x', cheap: '' }), {
      smart: { provider: 'google', id: 'gemini-x' },
    })
    assert.deepEqual(legacyRoleModels(undefined, { smart: 'x' }), {})
    assert.deepEqual(legacyRoleModels('google', undefined), {})
  })
})

describe("a provider's own models screen: what THIS provider gives each role", () => {
  const connected: ProviderId[] = ['google', 'anthropic']
  const listings = listingsOf('google', 'anthropic')
  const google = pickTiers('google', LISTINGS.google)!
  const anthropic = pickTiers('anthropic', LISTINGS.anthropic)!
  const opus = { provider: 'anthropic' as const, id: 'claude-opus-5-5' }
  const sonnet = { provider: 'anthropic' as const, id: 'claude-sonnet-5-5' }
  const rolesOf = (
    provider: ProviderId,
    choices: RoleModels,
    across = true,
    on: ProviderId[] = connected,
  ) => {
    const { picks } = resolveRoles({ operator: 'google', connected: on, listings, choices, across })
    return providerRoles({
      provider,
      picks: picks!,
      choices,
      own: pickTiers(provider, LISTINGS[provider]),
    })
  }

  test("only this provider's models that can run the agent are offered, none of another's", () => {
    const offered = offeredModels('google', listings)
    assert.deepEqual(offered, eligibleModels('google', LISTINGS.google))
    assert.ok(offered.length > 0)
    const anthropicIds = new Set(LISTINGS.anthropic.map((m) => m.id))
    for (const m of offered) assert.ok(!anthropicIds.has(m.id), m.id)
    // A model of its listing that cannot drive the agent is not offered either.
    assert.ok(offered.length < LISTINGS.google.length)
    assert.deepEqual(
      offeredModels('anthropic', listings).map((m) => m.id),
      eligibleModels('anthropic', LISTINGS.anthropic).map((m) => m.id),
    )
    // No listing for it (yet): nothing to offer - not another provider's list.
    assert.deepEqual(offeredModels('deepseek', listings), [])
  })
  test("a role chosen on another provider: this provider's own pick is shown, the role's model is said, nothing here is in use", () => {
    const rows = rolesOf('google', { smart: opus, medium: sonnet })
    assert.deepEqual(
      rows.map((r) => r.model?.model.id),
      TIERS.map((t) => google[t].model.id),
      "Google's own three",
    )
    const [smart, medium, cheap] = rows
    assert.equal(smart.elsewhere?.provider, 'anthropic')
    assert.equal(smart.elsewhere?.model.id, 'claude-opus-5-5')
    assert.equal(smart.elsewhere?.reason.code, 'override')
    assert.deepEqual(smart.select, { kind: 'elsewhere' })
    assert.equal(medium.elsewhere?.model.id, 'claude-sonnet-5-5')
    assert.deepEqual(medium.select, { kind: 'elsewhere' })
    // Fast is Auto across providers, and that is Google's: in use here, Automatic.
    assert.equal(cheap.elsewhere, undefined)
    assert.deepEqual(cheap.select, { kind: 'auto' })
    assert.equal(cheap.model?.reason.code, 'across')
  })
  test('a role that Auto across providers gives another provider is said too (no choice involved)', () => {
    const rows = rolesOf('anthropic', {})
    // Across both, every role is Google's (Gemini ranks first for each).
    for (const r of rows) {
      assert.equal(r.elsewhere?.provider, 'google', r.tier)
      assert.equal(r.elsewhere?.reason.code, 'across', r.tier)
      assert.deepEqual(r.select, { kind: 'elsewhere' }, r.tier)
      assert.equal(r.model?.model.id, anthropic[r.tier].model.id, r.tier)
    }
    // Plain Auto with Google the chat provider: the same - Anthropic's three are not in use.
    for (const r of rolesOf('anthropic', {}, false)) assert.equal(r.elsewhere?.provider, 'google')
  })
  test("this provider's model chosen for a role: in use here, and selected", () => {
    const rows = rolesOf('google', { smart: { provider: 'google', id: 'gemini-2.5-pro' } })
    assert.equal(rows[0].model?.model.id, 'gemini-2.5-pro')
    assert.equal(rows[0].model?.reason.code, 'override')
    assert.deepEqual(rows[0].select, { kind: 'model', id: 'gemini-2.5-pro' })
    assert.equal(rows[0].elsewhere, undefined)
    // The same choice on Anthropic's screen: the role runs elsewhere.
    const other = rolesOf('anthropic', { smart: { provider: 'google', id: 'gemini-2.5-pro' } })
    assert.equal(other[0].elsewhere?.model.id, 'gemini-2.5-pro')
    assert.deepEqual(other[0].select, { kind: 'elsewhere' })
  })
  test("a choice that fell back is not selected: the role is on Auto, and Auto's model is what is in use", () => {
    // Anthropic disconnected: its choice for Smart falls back to Auto, which is Google's.
    const resolved = resolveRoles({
      operator: 'google',
      connected: ['google'],
      listings,
      choices: { smart: opus },
      across: false,
    })
    assert.deepEqual(
      resolved.fallbacks.map((f) => f.why),
      ['disconnected'],
    )
    const rows = rolesOf('google', { smart: opus }, false, ['google'])
    assert.equal(rows[0].elsewhere, undefined)
    assert.deepEqual(rows[0].select, { kind: 'auto' })
    assert.equal(rows[0].model?.model.id, google.smart.model.id)
    // A Google model that left the listing: Auto, not the gone id.
    const gone = rolesOf('google', { medium: { provider: 'google', id: 'gemini-0-gone' } })
    assert.deepEqual(gone[1].select, { kind: 'auto' })
    assert.equal(gone[1].model?.model.id, google.medium.model.id)
    // Another provider's choice under an id this provider has: not this provider's model chosen.
    const same = rolesOf('google', { smart: { provider: 'anthropic', id: google.smart.model.id } })
    assert.equal(same[0].model?.model.id, google.smart.model.id)
    assert.deepEqual(same[0].select, { kind: 'auto' })
  })
  test('"Automatic" is the role without a choice: the select follows the roles as resolved', () => {
    const chosen = rolesOf('google', { medium: { provider: 'google', id: 'gemini-2.5-flash' } })
    assert.deepEqual(chosen[1].select, { kind: 'model', id: 'gemini-2.5-flash' })
    const cleared = rolesOf('google', {})
    assert.deepEqual(cleared[1].select, { kind: 'auto' })
    assert.equal(cleared[1].model?.model.id, 'gemini-4-neon')
  })
})

describe('what a run of these roles can do', () => {
  const pick = (provider: ProviderId, model: Partial<ModelInfo> & { id: string }) => ({
    provider,
    model: { label: model.id, tools: true, ...model },
    reason: { code: 'override' as const },
  })
  test('every step fits the SMALLEST window of the three', () => {
    const facts = runFacts({
      smart: pick('anthropic', { id: 'a', contextWindow: 1_000_000 }),
      medium: pick('google', { id: 'b', contextWindow: 1_048_576 }),
      cheap: pick('anthropic', { id: 'c', contextWindow: 200_000 }),
      distinct: 3,
    })
    assert.equal(facts.window, 200_000)
  })
  test('a picture is read only when ALL three read it: one that does not refuses it for all', () => {
    const roles = (a?: boolean, b?: boolean, c?: boolean) => ({
      smart: pick('qwen', { id: 'a', vision: a }),
      medium: pick('deepseek', { id: 'b', vision: b }),
      cheap: pick('kimi', { id: 'c', vision: c }),
      distinct: 3,
    })
    assert.equal(runFacts(roles(true, true, true)).images, true)
    assert.equal(runFacts(roles(true, false, true)).images, false)
    assert.equal(
      runFacts(roles(true, undefined, true)).images,
      undefined,
      'unknown: the core decides',
    )
    assert.equal(runFacts(roles(undefined, false, undefined)).images, false)
  })
  test('on the recorded listings: DeepSeek Pro does not read images, so a mix with it says false', () => {
    const { picks } = resolveRoles({
      operator: 'qwen',
      connected: ['qwen', 'deepseek'],
      listings: listingsOf('qwen', 'deepseek'),
      choices: { smart: { provider: 'deepseek', id: 'deepseek-v4-pro' } },
      across: false,
    })
    assert.equal(runFacts(picks!).images, false)
    const qwenOnly = resolveRoles({
      operator: 'qwen',
      connected: ['qwen'],
      listings: listingsOf('qwen'),
      choices: {},
      across: false,
    })
    assert.equal(runFacts(qwenOnly.picks!).images, true)
  })
})
