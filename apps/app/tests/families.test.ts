import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { classify, isChatModel } from '../src/models/classify.ts'
import { FAMILY_DATA } from '../src/models/families.ts'
import { CLOUDFLARE_MODELS } from '../src/providers/cloudflare-models.ts'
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

/** The newest chat model of a listing: by its publication date, else by the version in its id. */
const newest = (provider: ProviderId, models: ModelInfo[], only?: (m: ModelInfo) => boolean) => {
  const outside: readonly string[] =
    (FAMILY_DATA as unknown as Record<string, { reviewedOutside?: string[] }>)[provider]
      ?.reviewedOutside ?? []
  const chat = models.filter(
    (m) => isChatModel(provider, m) && (!only || only(m)) && !outside.includes(m.id),
  )
  return [...chat].sort((a, b) =>
    a.created && b.created ? b.created - a.created : newer(version(b.id), version(a.id)),
  )[0]
}

test('the tables carry the day they were checked', () => {
  assert.match(FAMILY_DATA.asOf, /^\d{4}-\d{2}-\d{2}$/)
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
  ['cloudflare', CLOUDFLARE_MODELS, undefined],
  ['deepseek', parseDeepSeekModels(fixture('deepseek-models.json')), undefined],
  [
    'qwen',
    parseQwenModels(fixture('qwen-models.json')),
    // Qwen's own models; the other vendors' models Model Studio serves are a person's choice.
    (m: ModelInfo) => m.id.startsWith('qwen'),
  ],
  ['kimi', parseKimiModels(fixture('kimi-models.json')), undefined],
] as const) {
  test(`${provider}: the newest model of the fixture is in a family`, () => {
    const model = newest(provider, models as ModelInfo[], only)
    assert.ok(model, 'a chat model')
    const c = classify(provider, model)
    assert.ok(c.kind, `${model.id} is in no family of FAMILY_DATA (as of ${FAMILY_DATA.asOf})`)
  })
}
