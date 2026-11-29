import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import {
  QUICK,
  QUICK_LIMIT,
  effectivePicks,
  quickModelId,
  quickModels,
  singleModelPicks,
} from '../src/models/quick.ts'
import { eligibleModels, pickTiers, runWindow } from '../src/models/tiers.ts'
import { parseGoogleModels } from '../src/providers/list/google.ts'

const listing = parseGoogleModels(
  JSON.parse(readFileSync(new URL('./fixtures/google-models.json', import.meta.url), 'utf8')),
)
const eligible = eligibleModels('google', listing)
const auto = pickTiers('google', listing)!

describe('one model for everything', () => {
  test('a chosen model plays all three roles: no tiers, no escalation', () => {
    const picks = singleModelPicks(eligible, auto.cheap.model.id)!
    assert.deepEqual(
      [picks.smart.model.id, picks.medium.model.id, picks.cheap.model.id],
      Array(3).fill(auto.cheap.model.id),
    )
    assert.equal(picks.distinct, 1, 'use-app-agent mounts executor tiers only when distinct > 1')
    assert.equal(runWindow(picks), auto.cheap.model.contextWindow ?? runWindow(picks))
  })
  test('Auto is the tiers; a model that cannot run the agent (or is gone) falls back to Auto', () => {
    assert.equal(effectivePicks(auto, eligible, undefined).picks, auto)
    assert.equal(effectivePicks(auto, eligible, undefined).single, undefined)
    const one = effectivePicks(auto, eligible, auto.medium.model.id)
    assert.equal(one.single?.id, auto.medium.model.id)
    assert.equal(one.picks?.distinct, 1)
    const notChat = listing.find((m) => !eligible.includes(m))
    for (const gone of ['no-such-model', notChat?.id ?? 'x', '']) {
      const back = effectivePicks(auto, eligible, gone)
      assert.equal(back.picks, auto, gone)
      assert.equal(back.single, undefined)
    }
    assert.deepEqual(effectivePicks(undefined, [], 'x'), { picks: undefined, single: undefined })
  })
})

describe("the menu's models", () => {
  test('the three picks first with their roles, then the rest, capped; every one can run the agent', () => {
    const { models, more } = quickModels(auto, eligible, undefined)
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
      (m) => !quickModels(auto, eligible, undefined).models.some((q) => q.model.id === m.id),
    )
    if (hidden.length === 0) return
    const chosen = hidden[hidden.length - 1]
    const { models } = quickModels(auto, eligible, chosen.id)
    assert.equal(models[auto.distinct].model.id, chosen.id)
    assert.ok(models.length <= QUICK_LIMIT)
  })
  test('a model with two roles is one row; newest first where the listing says when', () => {
    const [a, b, c] = eligible
    const two = { ...auto, cheap: auto.medium, distinct: 2 }
    assert.deepEqual(
      quickModels(two, eligible, undefined)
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
    const pick = { model: dated[0], reason: { code: 'only' as const } }
    const only = { smart: pick, medium: pick, cheap: pick, distinct: 1 }
    assert.deepEqual(
      quickModels(only, dated, undefined, 3).models.map((q) => q.model.id),
      [a.id, 'new', 'old'],
    )
    assert.equal(quickModels(only, dated, undefined, 3).more, 1)
  })
  test('the menu\'s ids tell a model, Auto, a provider and "All models…" apart', () => {
    assert.equal(quickModelId(undefined), 'model:')
    assert.equal(quickModelId('gemini-3.8-flash'), 'model:gemini-3.8-flash')
    assert.notEqual(QUICK.provider, QUICK.model)
    assert.ok(!QUICK.all.startsWith(QUICK.model) && !QUICK.all.startsWith(QUICK.provider))
  })
})
