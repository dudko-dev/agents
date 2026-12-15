import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { classify, isChatModel } from '../src/models/classify.ts'
import { FAMILY_DATA, anthropicWindow } from '../src/models/families.ts'
import {
  parseAnthropicModels,
  parseDeepSeekModels,
  parseGoogleModels,
  parseKimiModels,
  parseOpenAIModels,
  parseOpenRouterModels,
  parseQwenModels,
} from '../src/providers/listing.ts'
import type { ModelInfo, ProviderId } from '../src/providers/types.ts'

/**
 * The family tables are data with a date (`FAMILY_DATA.asOf`). When a provider's listing gains
 * a model the tables do not place - a new family, a new naming - the tiers would rank it by price
 * or not at all. Refreshing a fixture with such a model fails here: update FAMILY_DATA with it.
 */
const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'))

const version = (id: string) => (/(\d+(?:\.\d+)?)/.exec(id)?.[1] ?? '0').split('.').map(Number)
const newer = (a: number[], b: number[]) => (a[0] ?? 0) - (b[0] ?? 0) || (a[1] ?? 0) - (b[1] ?? 0)

/**
 * The newest chat models of a listing: by publication date, else by the version in the id - ALL
 * of them when several are equally new (Gemini 4's four code names share version 4: each one
 * dropped from the tables fails here, not only the first in the listing's order).
 */
const newest = (provider: ProviderId, models: ModelInfo[], only?: (m: ModelInfo) => boolean) => {
  const outside: readonly string[] =
    (FAMILY_DATA as unknown as Record<string, { reviewedOutside?: string[] }>)[provider]
      ?.reviewedOutside ?? []
  const chat = models.filter(
    (m) => isChatModel(provider, m) && (!only || only(m)) && !outside.includes(m.id),
  )
  const order = (a: ModelInfo, b: ModelInfo) =>
    a.created && b.created ? b.created - a.created : newer(version(b.id), version(a.id))
  const sorted = [...chat].sort(order)
  return sorted.filter((m) => sorted[0] && order(sorted[0], m) === 0)
}

test('the tables carry the day they were checked', () => {
  assert.match(FAMILY_DATA.asOf, /^\d{4}-\d{2}-\d{2}$/)
})

test("Anthropic's windows: every family from version 5 on has 1M, Haiku 5.5 too", () => {
  assert.equal(anthropicWindow('claude-haiku-5-5'), 1_000_000)
  assert.equal(anthropicWindow('claude-fable-5-2'), 1_000_000)
  assert.equal(anthropicWindow('claude-haiku-4-5'), 200_000)
})

for (const [provider, models, only] of [
  [
    'google',
    parseGoogleModels(fixture('google-models.json')),
    (m: ModelInfo) => m.id.startsWith('gemini-'),
  ],
  [
    'anthropic',
    fixture('anthropic-models.json').pages.flatMap((p: unknown) => parseAnthropicModels(p)),
    undefined,
  ],
  [
    'openai',
    parseOpenAIModels(fixture('openai-models.json')),
    (m: ModelInfo) => /^(gpt-|o\d)/.test(m.id),
  ],
  [
    'openrouter',
    parseOpenRouterModels(fixture('openrouter-models.json')),
    // The vendors the tables know; others are ranked by price on purpose.
    (m: ModelInfo) => /^(anthropic|google|openai|x-ai|deepseek|meta-llama|mistralai)\//.test(m.id),
  ],
  ['deepseek', parseDeepSeekModels(fixture('deepseek-models.json')), undefined],
  [
    'qwen',
    parseQwenModels(fixture('qwen-models.json')),
    // Qwen's own models; the other vendors' models Model Studio serves are a person's choice.
    (m: ModelInfo) => m.id.startsWith('qwen'),
  ],
  ['kimi', parseKimiModels(fixture('kimi-models.json')), undefined],
] as const) {
  test(`${provider}: the newest models of the fixture are in a family`, () => {
    const latest = newest(provider, models as ModelInfo[], only)
    assert.ok(latest.length, 'a chat model')
    for (const model of latest) {
      const c = classify(provider, model)
      assert.ok(c.kind, `${model.id} is in no family of FAMILY_DATA (as of ${FAMILY_DATA.asOf})`)
    }
  })
}

test("google: today's newest are Gemini 4's four code names, each in its own family", () => {
  const latest = newest('google', parseGoogleModels(fixture('google-models.json')), (m) =>
    m.id.startsWith('gemini-'),
  )
  assert.deepEqual(latest.map((m) => m.id).sort(), [
    'gemini-4-argon',
    'gemini-4-carbon',
    'gemini-4-hydrogen',
    'gemini-4-neon',
  ])
})
