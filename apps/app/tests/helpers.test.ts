import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { tool, jsonSchema } from 'ai'
import { buildKey, buildModels } from '../src/agent/build.ts'
import {
  HELPER_LIMITS,
  helpersUsedUp,
  PROVIDER_HANDLE,
  helperConfig,
  helperProfiles,
  limitPerRun,
} from '../src/agent/helpers.ts'
import { parseAnthropicModels } from '../src/providers/list/anthropic.ts'
import { parseDeepSeekModels } from '../src/providers/list/deepseek.ts'
import { parseGoogleModels } from '../src/providers/list/google.ts'
import type { Credential, ProviderId } from '../src/providers/types.ts'

/**
 * Helpers on other providers' models (`agent/helpers.ts`) and how every model of a run is built
 * (`agent/build.ts`): the profiles from what is connected, the limits, the per-answer cap, a
 * helper's config holding nothing of its own, and the guard that a key goes only to its provider.
 */

const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'))
const google = {
  provider: 'google' as const,
  models: parseGoogleModels(fixture('google-models.json')),
}
const anthropic = {
  provider: 'anthropic' as const,
  models: fixture('anthropic-models.json').pages.flatMap((p: unknown) => parseAnthropicModels(p)),
}
const deepseek = {
  provider: 'deepseek' as const,
  models: parseDeepSeekModels(fixture('deepseek-models.json')),
}
const label = (p: ProviderId) =>
  ({ google: 'Google AI', anthropic: 'Anthropic' })[p as 'google'] ?? p

describe('the profiles', () => {
  test('one provider: none - there is no other model to ask', () => {
    assert.deepEqual(helperProfiles([google], label), [])
    assert.deepEqual(helperProfiles([], label), [])
  })
  test('deep, fast, and one per provider (its smart model), each with when to use it', () => {
    const profiles = helperProfiles([google, anthropic, deepseek], label)
    assert.deepEqual(
      profiles.map((p) => p.name),
      ['deep', 'fast', 'gemini', 'claude', 'deepseek'],
    )
    const claude = profiles.find((p) => p.name === 'claude')!
    assert.equal(claude.provider, 'anthropic')
    assert.match(claude.model.id, /opus/)
    assert.match(claude.description, /Claude Opus 5\.5 \(Anthropic\)/)
    assert.match(claude.description, /ask Claude/)
    const fast = profiles.find((p) => p.name === 'fast')!
    assert.equal(fast.provider, 'deepseek', 'the cheapest capable of the three')
    for (const p of profiles) assert.ok(p.description.length > 20, p.name)
    // The names are what the core's schema enum takes: no two the same.
    assert.equal(new Set(profiles.map((p) => p.name)).size, profiles.length)
    assert.equal(new Set(Object.values(PROVIDER_HANDLE)).size, Object.keys(PROVIDER_HANDLE).length)
  })
})

describe("a helper's config: nothing of its own", () => {
  const cfg = helperConfig({} as never, 200_000)
  test('no tools, no sandbox, no media, no skills, no memory, no subagents, no questions', () => {
    assert.deepEqual(cfg.tools, {})
    for (const field of [
      'sandbox',
      'media',
      'skills',
      'memory',
      'subagents',
      'askUser',
      'egress',
      'search',
      'learning',
      'mcp',
    ])
      assert.equal(field in cfg, false, field)
  })
  test("its own gate lets through - its only tools are the run's, asked at the RUN's gate", () => {
    // Guard: autopilot is safe only because the helper has no tool of its own.
    assert.deepEqual(cfg.toolApproval, { mode: 'autopilot' })
    assert.deepEqual(cfg.tools, {})
  })
  test('the limits, conservative', () => {
    assert.equal(cfg.maxIterations, HELPER_LIMITS.maxIterations)
    assert.equal(cfg.maxToolCalls, HELPER_LIMITS.maxToolCalls)
    assert.deepEqual(cfg.limits, { maxTotalTokens: HELPER_LIMITS.maxTotalTokens })
    assert.deepEqual(cfg.compaction, { auto: true, contextWindowTokens: 200_000 })
    assert.ok(HELPER_LIMITS.perRun <= 4 && HELPER_LIMITS.maxConcurrent <= 2)
    assert.ok(HELPER_LIMITS.timeoutMs > 0 && HELPER_LIMITS.timeoutMs <= 300_000)
  })
})

describe('at most so many helpers per answer', () => {
  const runCtx = (runId: string) => ({ agentRun: { runId } })
  const make = () => {
    let calls = 0
    const t = limitPerRun(
      tool({
        description: 'x',
        inputSchema: jsonSchema<{ task: string }>({ type: 'object', properties: {} }),
        execute: async () => `done ${++calls}`,
      }),
      2,
    )
    return { t, calls: () => calls }
  }
  test('the third call of a run is refused before anything starts; another run counts anew', async () => {
    const { t, calls } = make()
    const run = (id: string) =>
      (t.execute as (i: unknown, o: unknown) => Promise<unknown>)({ task: 'a' }, runCtx(id))
    assert.equal(await run('r1'), 'done 1')
    assert.equal(await run('r1'), 'done 2')
    await assert.rejects(run('r1'), (err: Error) => err.message === helpersUsedUp(2))
    assert.equal(calls(), 2, 'the refused call started nothing')
    assert.equal(await run('r2'), 'done 3')
  })
  test('the tool is otherwise as given (its marks kept)', () => {
    const marked = Object.assign(
      tool({
        description: 'd',
        inputSchema: jsonSchema({ type: 'object' }),
        execute: async () => 'x',
      }),
      { readOnly: true, promptHint: '{ task: string }' },
    )
    const limited = limitPerRun(marked, 1) as typeof marked
    assert.equal(limited.readOnly, true)
    assert.equal(limited.promptHint, '{ task: string }')
    assert.equal(limited.description, 'd')
  })
})

describe('a key goes only to its own provider', () => {
  const KEYS: Record<string, Credential> = {
    google: { apiKey: 'key-of-google' },
    anthropic: { apiKey: 'key-of-anthropic' },
    deepseek: { apiKey: 'key-of-deepseek' },
  }
  test('every model is built with the credential of ITS provider; each decrypted once', async () => {
    const built: { provider: string; id: string; key: string }[] = []
    const asked: string[] = []
    const models = await buildModels(
      [
        { provider: 'google', id: 'gemini-3.1-pro-preview' },
        { provider: 'deepseek', id: 'deepseek-flash' },
        { provider: 'google', id: 'gemini-3.8-flash' },
        { provider: 'anthropic', id: 'claude-opus-5-5' },
        { provider: 'google', id: 'gemini-3.1-pro-preview' },
      ],
      {
        credential: async (p) => {
          asked.push(p)
          return KEYS[p]
        },
        build: async (provider, id, credential) => {
          built.push({ provider, id, key: credential.apiKey })
          return `${provider}:${id}`
        },
      },
    )
    for (const b of built) assert.equal(b.key, `key-of-${b.provider}`, `${b.provider} ${b.id}`)
    assert.equal(built.length, 4, 'one model per distinct provider and id')
    assert.deepEqual(asked.sort(), ['anthropic', 'deepseek', 'google'])
    assert.equal(models.get('deepseek|deepseek-flash'), 'deepseek:deepseek-flash')
  })
  test('a provider with no credential fails the build: nothing is built with another key', async () => {
    const built: string[] = []
    await assert.rejects(
      buildModels(
        [
          { provider: 'google', id: 'a' },
          { provider: 'kimi', id: 'b' },
        ],
        {
          credential: async (p) => KEYS[p],
          build: async (p) => {
            built.push(p)
            return p
          },
        },
      ),
      /no credential for kimi/,
    )
    assert.deepEqual(built, [])
  })
  test('the agent is keyed on the version of every credential in use - never on a secret', () => {
    const slots = [
      { provider: 'google' as const, id: 'a' },
      { provider: 'anthropic' as const, id: 'b' },
    ]
    const before = buildKey(slots, { google: 1, anthropic: 1 })
    assert.notEqual(buildKey(slots, { google: 1, anthropic: 2 }), before)
    assert.equal(buildKey(slots, { google: 1, anthropic: 1, deepseek: 9 }), before)
    assert.doesNotMatch(before, /key-of/)
  })
})
