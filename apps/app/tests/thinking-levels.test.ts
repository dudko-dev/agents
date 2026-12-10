import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { MockLanguageModelV4 } from 'ai/test'
import { anthropicModelCapabilities } from '@ai-sdk/anthropic'
import { googleModelCapabilities } from '@ai-sdk/google'
import { openaiModelCapabilities } from '@ai-sdk/openai'
import { createAgent, type BrowserAgentConfig } from '@dudko.dev/agent-web'
import { createThinkingChoice, type ThinkingChoice } from '@dudko.dev/agent-web-ui'
import {
  chatThinkingLevels,
  chatThinkingOf,
  controllerThinking,
  modelLevelsAbove,
  parseChatThinking,
} from '../src/agent/thinking-levels.ts'
import { parseModelTuning, tuneConfig, tuningKey } from '../src/agent/tuning.ts'
import { GOOGLE_XHIGH } from '../src/providers/google.ts'
import { parseSettings } from '../src/state/settings.ts'
import { SettingsSchema } from '../src/backup/format.ts'
import type { RolePicks } from '../src/models/rank.ts'
import type { ModelInfo, ProviderId } from '../src/providers/types.ts'

/**
 * The chat's thinking chip and the fine settings' levels (`agent/thinking-levels.ts`): which
 * levels a run's models are offered, the fallback of a stored level they are not, and that
 * 'auto' is today's requests exactly while any other level is every call's.
 */

const model = (id: string): ModelInfo => ({ id, label: id, tools: true })
const roles = (...of: [ProviderId, string][]): RolePicks => {
  const [s, m = s, c = m] = of
  const pick = ([provider, id]: [ProviderId, string]) => ({
    provider,
    model: model(id),
    reason: { code: 'top' } as never,
  })
  return { smart: pick(s), medium: pick(m), cheap: pick(c), distinct: 3 } as RolePicks
}
const BASE: ThinkingChoice[] = ['auto', 'off', 'low', 'medium', 'high']

describe('the levels offered (one rule: the provider definitions)', () => {
  test('Anthropic and OpenAI: Extra high and Max too', () => {
    assert.deepEqual(chatThinkingLevels(roles(['anthropic', 'claude-opus-4-7'])), [
      ...BASE,
      'xhigh',
      'max',
    ])
    assert.deepEqual(chatThinkingLevels(roles(['openai', 'gpt-5.2'])), [...BASE, 'xhigh', 'max'])
  })
  test('Google: Extra high only on the models the SDK lists with it, never Max', () => {
    assert.deepEqual(chatThinkingLevels(roles(['google', 'gemini-2.5-pro'])), BASE)
    assert.deepEqual(chatThinkingLevels(roles(['google', 'gemini-4-neon'])), [...BASE, 'xhigh'])
  })
  test('every other provider, and the person’s own servers: up to High', () => {
    for (const p of ['openrouter', 'deepseek', 'qwen', 'kimi', 'local:main'] as ProviderId[])
      assert.deepEqual(chatThinkingLevels(roles([p, 'some-model'])), BASE, p)
  })
  test('a level above High when ONE role’s model takes it (mutation: the first role only fails)', () => {
    assert.deepEqual(
      chatThinkingLevels(roles(['google', 'gemini-2.5-pro'], ['anthropic', 'claude-x'])),
      [...BASE, 'xhigh', 'max'],
    )
  })
  test('no role can think (a chat on this device): nothing - no chip; one can: the chip (mutation: some → every fails)', () => {
    assert.deepEqual(chatThinkingLevels(roles(['webllm', 'Qwen3-4B'])), [])
    assert.deepEqual(chatThinkingLevels(undefined), [])
    assert.deepEqual(
      chatThinkingLevels(roles(['webllm', 'Qwen3-4B'], ['deepseek', 'deepseek-chat'])),
      BASE,
    )
  })
  test('the fine settings use the same rule per model; none on the device', () => {
    assert.deepEqual(modelLevelsAbove('anthropic', 'claude-x'), ['xhigh', 'max'])
    assert.deepEqual(modelLevelsAbove('google', 'gemini-4-hydrogen'), ['xhigh'])
    assert.deepEqual(modelLevelsAbove('google', 'gemini-3-pro-preview'), [])
    assert.deepEqual(modelLevelsAbove('local:main', 'qwen3'), [])
    assert.deepEqual(
      modelLevelsAbove('webllm', 'x', () => ['xhigh', 'max']),
      [],
    )
  })
})

describe('held to the AI SDK', () => {
  // Every model `@ai-sdk/google` 4.0.133 lists, and the names its own rule reads.
  const GOOGLE = [
    'gemini-2.0-flash',
    'gemini-2.5-flash',
    'gemini-2.5-pro',
    'gemini-3-flash-preview',
    'gemini-3-pro-preview',
    'gemini-3.1-pro-preview',
    'gemini-3.5-flash',
    'gemini-3.5-flash-lite',
    'gemini-3.6-flash',
    'gemini-3.7-flash',
    'gemini-3.8-flash',
    'gemini-4-argon',
    'gemini-4-carbon',
    'gemini-4-hydrogen',
    'gemini-4-neon',
    'gemini-flash-latest',
    'gemini-pro-latest',
    'gemma-3-27b-it',
  ]
  const efforts = (caps: unknown): string[] => {
    const endpoints = (caps as { endpoints: Record<string, { capabilities?: unknown }> }).endpoints
    const c = Object.values(endpoints)[0]?.capabilities as { reasoning?: { efforts?: string[] } }
    return c?.reasoning?.efforts ?? []
  }
  test('Google: Extra high exactly where `googleModelCapabilities` says so', () => {
    for (const id of GOOGLE)
      assert.equal(
        GOOGLE_XHIGH.test(id),
        efforts(googleModelCapabilities(id)).includes('xhigh'),
        id,
      )
  })
  test('Anthropic and OpenAI do take the levels on their newest models', () => {
    assert.ok(efforts(anthropicModelCapabilities('claude-opus-4-7')).includes('max'))
    assert.ok(efforts(anthropicModelCapabilities('claude-opus-4-7')).includes('xhigh'))
    assert.ok(efforts(openaiModelCapabilities('gpt-5.2')).includes('xhigh'))
  })
})

describe('a stored level', () => {
  test('absent or auto: auto', () => {
    assert.deepEqual(chatThinkingOf(roles(['anthropic', 'c']), undefined), {
      offered: [...BASE, 'xhigh', 'max'],
      level: 'auto',
    })
    assert.equal(chatThinkingOf(roles(['anthropic', 'c']), 'auto').fellBack, undefined)
  })
  test('offered: the run’s', () => {
    assert.equal(chatThinkingOf(roles(['anthropic', 'c']), 'max').level, 'max')
    assert.equal(chatThinkingOf(roles(['google', 'gemini-2.5-pro']), 'off').level, 'off')
  })
  test('not offered: auto for the run, and said - never the level (mutation: drop the check fails)', () => {
    assert.deepEqual(chatThinkingOf(roles(['google', 'gemini-2.5-pro']), 'max'), {
      offered: BASE,
      level: 'auto',
      fellBack: 'max',
    })
    assert.deepEqual(chatThinkingOf(roles(['local:main', 'qwen3']), 'xhigh').level, 'auto')
    // No chip at all: nothing is sent either.
    assert.deepEqual(chatThinkingOf(roles(['webllm', 'Qwen3-4B']), 'high'), {
      offered: [],
      level: 'auto',
      fellBack: 'high',
    })
  })
  test('settings: added without a version, absent = auto, an unknown level dropped', () => {
    assert.equal(parseSettings(JSON.stringify({ v: 4 })).thinking, undefined)
    assert.equal(parseSettings(JSON.stringify({ v: 4, thinking: 'max' })).thinking, 'max')
    assert.equal(parseSettings(JSON.stringify({ v: 4, thinking: 'auto' })).thinking, undefined)
    assert.equal(parseSettings(JSON.stringify({ v: 4, thinking: 'ultra' })).thinking, undefined)
    assert.equal(parseChatThinking(7), undefined)
  })
  test('a backup carries it', () => {
    assert.equal(SettingsSchema.safeParse({ thinking: 'high' }).success, true)
    assert.equal(SettingsSchema.safeParse({ thinking: 42 }).success, false)
  })
  test('the fine settings store Extra high and Max', () => {
    assert.deepEqual(parseModelTuning({ thinking: 'max' }), { thinking: 'max' })
    assert.deepEqual(parseModelTuning({ thinking: 'xhigh' }), { thinking: 'xhigh' })
  })
})

describe('what the requests carry', () => {
  const usage = {
    inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: 1, text: 1, reasoning: 0 },
  }
  /**
   * Every call's portable `reasoning` in one run of a REAL core: the config through `tuneConfig`
   * as `use-app-agent` builds it, the run's option as the controller gives it for the app's
   * options (`controllerThinking` → the ui package's choice).
   */
  const reasoningOf = async (level: ThinkingChoice, fine?: 'low' | 'max') => {
    const seen: (string | undefined)[] = []
    const mock = new MockLanguageModelV4({
      doGenerate: async (options) => {
        const system = JSON.stringify(options.prompt)
        seen.push((options as { reasoning?: string }).reasoning)
        const text = system.includes('PLANNER')
          ? JSON.stringify({ thought: 'x', steps: [{ description: 'Say it' }] })
          : system.includes('REPLANNER')
            ? JSON.stringify({ decision: 'finish', reason: 'done' })
            : 'ok'
        return {
          content: [{ type: 'text', text }],
          finishReason: { unified: 'stop', raw: 'stop' },
          usage,
          warnings: [],
        }
      },
    })
    const picks = roles(['google', 'gemini-2.5-pro'])
    const base = { model: mock, toolMode: 'native' } as unknown as BrowserAgentConfig
    const { config } = tuneConfig(base, {
      picks,
      tunings: fine ? { [tuningKey('google', 'gemini-2.5-pro')]: { thinking: fine } } : undefined,
      prefs: undefined,
      window: 200_000,
      chatThinking: level !== 'auto',
      levelsAbove: modelLevelsAbove,
    })
    const choice = createThinkingChoice(controllerThinking(level), () => {})
    const agent = await createAgent(config)
    const runLevel = choice.runLevel()
    await agent.run('Say ok.', runLevel ? { thinking: runLevel } : {}).catch(() => undefined)
    return { seen, config, base }
  }

  test('auto: the config as it was (the same object) and no call asks for any thinking', async () => {
    const { seen, config, base } = await reasoningOf('auto')
    assert.equal(config, base)
    assert.ok(seen.length > 0)
    assert.ok(
      seen.every((r) => r === undefined),
      `nothing asked: ${seen}`,
    )
  })
  test('auto: a model’s fine setting is what it always was', async () => {
    const { seen } = await reasoningOf('auto', 'low')
    assert.ok(seen.length > 0 && seen.every((r) => r === 'low'), `${seen}`)
  })
  test('a level: every call asks for it, over the fine setting (mutation: keep stageThinking fails)', async () => {
    const { seen, config } = await reasoningOf('high', 'low')
    assert.equal(config.stageThinking, undefined)
    assert.ok(seen.length > 0 && seen.every((r) => r === 'high'), `${seen}`)
    const off = await reasoningOf('off', 'low')
    assert.ok(
      off.seen.every((r) => r === 'none'),
      `${off.seen}`,
    )
  })
  test('a fine setting above what the model takes is sent as High (mutation: no clamp fails)', async () => {
    const { seen } = await reasoningOf('auto', 'max')
    assert.ok(seen.length > 0 && seen.every((r) => r === 'high'), `${seen}`)
  })
})
