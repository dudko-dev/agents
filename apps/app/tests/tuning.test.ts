import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { BrowserAgentConfig } from '@dudko.dev/agent-web'
import type { LanguageModel } from 'ai'
import {
  BOUNDS,
  adoptServerWindow,
  checkNumber,
  helpersPerRunOf,
  modelOverridesOf,
  parseAgentPrefs,
  parseModelTuning,
  parseModelTunings,
  parseRoleTuning,
  thresholdRatioOf,
  tuneConfig,
  tuneModel,
  tunedListings,
  tuningKey,
  windowSourceOf,
  withPrefs,
  withRoleThinking,
  withTuning,
  withoutTuning,
} from '../src/agent/tuning.ts'
import {
  THRESHOLD_RATIO,
  historyFits,
  pickSummariser,
  thresholdShare,
} from '../src/agent/fit-history.ts'
import { SETTINGS_VERSION, parseSettings } from '../src/state/settings.ts'
import { HELPER_DESCRIPTION, HELPER_LIMITS, helperDescription } from '../src/agent/helpers.ts'
import type { RolePicks } from '../src/models/rank.ts'
import type { ModelInfo, ProviderId } from '../src/providers/types.ts'

/**
 * The fine settings (`agent/tuning.ts`): Auto is today's config exactly, each setting's mapping
 * into the core's config, the bounds and the clamps, and the settings' migration (added fields,
 * no version).
 */

const model = (id: string, extra: Partial<ModelInfo> = {}): ModelInfo => ({
  id,
  label: id,
  tools: true,
  ...extra,
})
const pick = (provider: ProviderId, m: ModelInfo) => ({
  provider,
  model: m,
  reason: { code: 'top' } as never,
})
const picks = (smart: ModelInfo, medium = smart, provider: ProviderId = 'anthropic'): RolePicks =>
  ({
    smart: pick(provider, smart),
    medium: pick(provider, medium),
    cheap: pick(provider, medium),
    distinct: smart.id === medium.id ? 1 : 2,
  }) as RolePicks

// A config as `use-app-agent` builds it (the parts the tuning touches).
const base = (): BrowserAgentConfig =>
  ({
    model: 'medium',
    planner: 'smart',
    synthesizer: 'smart',
    compaction: { auto: true, contextWindowTokens: 200_000 },
    askUser: true,
  }) as unknown as BrowserAgentConfig

const SMART = model('claude-opus', { contextWindow: 200_000 })
const MEDIUM = model('claude-sonnet', { contextWindow: 200_000 })

describe('Auto is today', () => {
  test('nothing set: the very config object, no note', () => {
    const cfg = base()
    for (const input of [
      { tunings: undefined, prefs: undefined },
      { tunings: {}, prefs: {} },
      // A model tuned that plays no role here changes nothing either.
      { tunings: { [tuningKey('openai', 'gpt-x')]: { outputCap: 999 } }, prefs: undefined },
    ]) {
      const out = tuneConfig(cfg, { picks: picks(SMART, MEDIUM), window: 200_000, ...input })
      assert.equal(out.config, cfg)
      assert.deepEqual(out.notes, [])
    }
  })
  test("the defaults are the app's own values (threshold, helpers)", () => {
    assert.equal(thresholdRatioOf(undefined), THRESHOLD_RATIO)
    assert.equal(BOUNDS.threshold.auto / 100, THRESHOLD_RATIO)
    assert.equal(helpersPerRunOf(undefined), HELPER_LIMITS.perRun)
    assert.equal(helperDescription(HELPER_LIMITS.perRun), HELPER_DESCRIPTION)
  })
  test('the listings untuned: the same array', () => {
    const listings = [{ provider: 'anthropic' as ProviderId, models: [SMART] }]
    assert.equal(tunedListings(listings, undefined), listings)
    assert.equal(
      tunedListings(listings, { [tuningKey('openai', 'x')]: { window: 9000 } })[0],
      listings[0],
    )
  })
})

describe('per model', () => {
  test('thinking per stage, by the model that runs it', () => {
    const tunings = {
      [tuningKey('anthropic', SMART.id)]: { thinking: 'high' as const },
      [tuningKey('anthropic', MEDIUM.id)]: { thinking: 'off' as const },
    }
    const { config } = tuneConfig(base(), {
      picks: picks(SMART, MEDIUM),
      tunings,
      prefs: undefined,
      window: 200_000,
    })
    // The replanner runs on the planner's model (both cores): Smart's.
    assert.deepEqual(config.stageThinking, {
      planner: 'high',
      replanner: 'high',
      synthesizer: 'high',
      executor: 'none',
    })
  })
  test('a budget: the level with the exact budget', () => {
    const tunings = { [tuningKey('anthropic', SMART.id)]: { thinking: { budget: 8000 } } }
    const { config } = tuneConfig(base(), {
      picks: picks(SMART),
      tunings,
      prefs: undefined,
      window: 200_000,
    })
    assert.deepEqual(config.stageThinking?.planner, { level: 'high', budgetTokens: 8000 })
  })
  test('the output cap goes to every stage the model runs; above the window it is the window, said', () => {
    const tunings = { [tuningKey('anthropic', SMART.id)]: { outputCap: 300_000 } }
    const { config, notes } = tuneConfig(base(), {
      picks: picks(SMART, MEDIUM),
      tunings,
      prefs: undefined,
      window: 200_000,
    })
    assert.deepEqual(config.limits?.perCall, {
      planner: 200_000,
      replanner: 200_000,
      synthesizer: 200_000,
    })
    assert.deepEqual(notes, [
      { kind: 'cap', provider: 'anthropic', id: SMART.id, asked: 300_000, used: 200_000 },
    ])
  })
  test('a budget that leaves no room under the cap: High instead, said', () => {
    const tunings = {
      [tuningKey('anthropic', SMART.id)]: { outputCap: 4000, thinking: { budget: 8000 } },
    }
    const { config, notes } = tuneConfig(base(), {
      picks: picks(SMART),
      tunings,
      prefs: undefined,
      window: 200_000,
    })
    assert.equal(config.stageThinking?.planner, 'high')
    assert.equal(notes.find((n) => n.kind === 'budget')?.asked, 8000)
  })
  test('the model on this device takes no thinking (its worker keeps it off)', () => {
    const device = model('Qwen3-4B', { contextWindow: 4096, tools: false })
    const { config } = tuneConfig(base(), {
      picks: picks(device, device, 'webllm'),
      tunings: { [tuningKey('webllm', device.id)]: { thinking: 'high' } },
      prefs: undefined,
      window: 4096,
    })
    assert.equal(config.stageThinking, undefined)
  })
  test('the window: a cloud model never above its listed one; a server as typed; assumed no more', () => {
    assert.equal(tuneModel('anthropic', SMART, { window: 500_000 }).contextWindow, 200_000)
    assert.equal(windowSourceOf('anthropic', SMART, { window: 500_000 }), 'clamped')
    assert.equal(tuneModel('anthropic', SMART, { window: 64_000 }).contextWindow, 64_000)
    assert.equal(windowSourceOf('anthropic', SMART, { window: 64_000 }), 'yours')
    const served = model('qwen3', { contextWindow: 4096, windowAssumed: true })
    const tuned = tuneModel('local:main', served, { window: 32_768 })
    assert.equal(tuned.contextWindow, 32_768)
    assert.equal(tuned.windowAssumed, undefined)
    assert.equal(windowSourceOf('local:main', served, undefined), 'assumed')
    assert.equal(windowSourceOf('anthropic', SMART, undefined), 'provider')
    // The device's window is the model's own.
    const device = model('Qwen3-4B', { contextWindow: 4096 })
    assert.equal(tuneModel('webllm', device, { window: 32_768 }), device)
    assert.equal(windowSourceOf('webllm', device, undefined), 'device')
  })
  test('tools natively or through instructions', () => {
    assert.equal(tuneModel('anthropic', SMART, { tools: 'prompted' }).tools, false)
    assert.equal(
      tuneModel('local:a', model('m', { tools: false }), { tools: 'native' }).tools,
      true,
    )
    assert.equal(tuneModel('anthropic', SMART, undefined), SMART)
  })
  test("the overrides reader: a model's fine settings, empty for Auto", () => {
    const read = modelOverridesOf({ [tuningKey('anthropic', SMART.id)]: { window: 64_000 } })
    assert.deepEqual(read('anthropic', SMART.id), { window: 64_000 })
    assert.deepEqual(read('anthropic', 'other'), {})
  })
  test('set, reset one field, reset all', () => {
    let t = withTuning(undefined, 'anthropic', 'x', { window: 9000, outputCap: 512 })
    assert.deepEqual(t, { 'anthropic|x': { window: 9000, outputCap: 512 } })
    t = withTuning(t, 'anthropic', 'x', { window: undefined })
    assert.deepEqual(t, { 'anthropic|x': { outputCap: 512 } })
    assert.equal(withTuning(t, 'anthropic', 'x', { outputCap: undefined }), undefined)
    assert.equal(withoutTuning(t, 'anthropic', 'x'), undefined)
    // A value out of bounds is not stored.
    assert.equal(withTuning(undefined, 'anthropic', 'x', { window: 12 }), undefined)
  })
})

describe('a role’s thinking', () => {
  const tune = (input: Partial<Parameters<typeof tuneConfig>[1]>) =>
    tuneConfig(base(), {
      picks: picks(SMART, MEDIUM),
      tunings: undefined,
      prefs: undefined,
      window: 200_000,
      ...input,
    })
  const own = {
    [tuningKey('anthropic', SMART.id)]: { thinking: 'low' as const },
    [tuningKey('anthropic', MEDIUM.id)]: { thinking: 'medium' as const },
  }

  test('each role’s level goes to the stages of that role only', () => {
    const smart = tune({ roleTuning: { smart: { thinking: 'high' } } }).config
    assert.deepEqual(smart.stageThinking, {
      planner: 'high',
      replanner: 'high',
      synthesizer: 'high',
    })
    const medium = tune({ roleTuning: { medium: { thinking: 'off' } } }).config
    assert.deepEqual(medium.stageThinking, { executor: 'none' })
    // Nothing else of the config moves: the prompts and the models are the same objects.
    assert.deepEqual(
      { ...medium, stageThinking: undefined },
      { ...base(), stageThinking: undefined },
    )
  })
  test('the role’s level over the model’s own, a role without one keeps the model’s', () => {
    const { config } = tune({ tunings: own, roleTuning: { smart: { thinking: 'high' } } })
    assert.deepEqual(config.stageThinking, {
      planner: 'high',
      replanner: 'high',
      synthesizer: 'high',
      executor: 'medium',
    })
  })
  test('the chat’s chip over both', () => {
    const roleTuning = {
      smart: { thinking: 'high' as const },
      medium: { thinking: 'off' as const },
    }
    const cfg = base()
    const input = { picks: picks(SMART, MEDIUM), prefs: undefined, window: 200_000 }
    const chip = tuneConfig(cfg, { ...input, tunings: own, roleTuning, chatThinking: true })
    assert.equal(chip.config, cfg)
  })
  test('nothing set for a role: the very config', () => {
    const cfg = base()
    const input = { picks: picks(SMART, MEDIUM), tunings: undefined, prefs: undefined }
    assert.equal(tuneConfig(cfg, { ...input, window: 200_000, roleTuning: {} }).config, cfg)
    assert.equal(tuneConfig(cfg, { ...input, window: 200_000 }).config, cfg)
  })
  test('a level the model does not take is High; on another model of the role it is as stored', () => {
    const roleTuning = { smart: { thinking: 'max' as const } }
    const none = tune({ roleTuning, levelsAbove: () => [] }).config
    assert.equal(none.stageThinking?.planner, 'high')
    const takes = tune({ roleTuning, levelsAbove: () => ['xhigh', 'max'] }).config
    assert.equal(takes.stageThinking?.planner, 'max')
  })
  test('a model that cannot think takes none', () => {
    const device = model('Qwen3-4B', { contextWindow: 4096, tools: false })
    const { config } = tune({
      picks: picks(device, device, 'webllm'),
      roleTuning: { smart: { thinking: 'high' }, medium: { thinking: 'low' } },
      window: 4096,
    })
    assert.equal(config.stageThinking, undefined)
  })
  test('over a model’s budget: the level, and nothing said of the budget', () => {
    const { config, notes } = tune({
      tunings: {
        [tuningKey('anthropic', SMART.id)]: { outputCap: 4000, thinking: { budget: 8000 } },
      },
      roleTuning: { smart: { thinking: 'low' } },
    })
    assert.equal(config.stageThinking?.planner, 'low')
    assert.deepEqual(notes, [])
  })
  test('stored: levels only, the two roles only', () => {
    assert.deepEqual(
      parseRoleTuning({
        smart: { thinking: 'xhigh', budget: 9 },
        medium: { thinking: { budget: 4000 } },
        cheap: { thinking: 'low' },
      }),
      { smart: { thinking: 'xhigh' } },
    )
    for (const bad of [undefined, null, [], 'high', {}, { smart: 'high' }, { smart: {} }])
      assert.equal(parseRoleTuning(bad), undefined, JSON.stringify(bad))
    assert.equal(parseRoleTuning({ smart: { thinking: 'auto' } }), undefined)
  })
  test('changes: a level for one role, back to Auto, none left', () => {
    const one = withRoleThinking(undefined, 'smart', 'high')
    assert.deepEqual(one, { smart: { thinking: 'high' } })
    const two = withRoleThinking(one, 'medium', 'off')
    assert.deepEqual(two, { smart: { thinking: 'high' }, medium: { thinking: 'off' } })
    assert.deepEqual(withRoleThinking(two, 'smart', undefined), { medium: { thinking: 'off' } })
    assert.equal(withRoleThinking(one, 'smart', ''), undefined)
  })
  test('round-trips through the stored text; a record from before has none', () => {
    const roleTuning = { smart: { thinking: 'high' }, medium: { thinking: 'off' } }
    const read = parseSettings(JSON.stringify({ v: 5, roles: {}, roleTuning }))
    assert.deepEqual(read.roleTuning, roleTuning)
    assert.deepEqual(parseSettings(JSON.stringify(read)).roleTuning, roleTuning)
    assert.equal(parseSettings(JSON.stringify({ v: 5, roles: {} })).roleTuning, undefined)
  })
})

describe('for the agent', () => {
  test('compaction off, the threshold, the summariser, the loop, the budget', () => {
    const summariser = { modelId: 'cheap' } as unknown as LanguageModel
    const prefs = {
      compaction: false as const,
      threshold: 60,
      maxPlanSteps: 5,
      maxToolCalls: 40,
      maxRevisions: 1,
      maxIterations: 6,
      stepTimeoutSec: 300,
      maxTotalTokens: 500_000,
    }
    const { config } = tuneConfig(base(), {
      picks: picks(SMART),
      tunings: undefined,
      prefs,
      window: 200_000,
      summariser,
    })
    assert.deepEqual(config.compaction, {
      auto: false,
      contextWindowTokens: 200_000,
      thresholdRatio: 0.6,
      model: summariser,
    })
    assert.equal(config.maxPlanSteps, 5)
    assert.equal(config.maxToolCalls, 40)
    assert.equal(config.maxRevisions, 1)
    assert.equal(config.maxIterations, 6)
    assert.equal(config.chatTimeoutMs, 300_000)
    assert.deepEqual(config.limits, { maxTotalTokens: 500_000 })
    assert.equal(thresholdRatioOf(prefs), 0.6)
  })
  test('the threshold moves what the fit-to-window logic counts as fitting', () => {
    // 6,000 tokens of history, 1,500 fixed: fits 10,000 at 85%, not at 60%.
    assert.equal(historyFits(6000, 10_000, 1500), true)
    assert.equal(historyFits(6000, 10_000, 1500, 0.6), false)
  })
  test('a chosen summariser writes the fitting summary when its window is larger', () => {
    const chosen = { label: 'cheap', window: 1_000_000, model: async () => ({}) as never }
    const big = { label: 'big', window: 2_000_000, model: async () => ({}) as never }
    assert.equal(pickSummariser(50_000, 32_000, big, [], 0.85, chosen), chosen)
    const small = { ...chosen, window: 16_000 }
    assert.equal(pickSummariser(10_000, 32_000, big, [], 0.85, small), big)
  })
  test('helpers per answer: Auto 4, 0 none', () => {
    assert.equal(helpersPerRunOf({ helpersPerRun: 0 }), 0)
    assert.match(helperDescription(2), /At most 2 per answer/)
  })
  test('changes: one field back to Auto, all back', () => {
    const p = withPrefs(undefined, { threshold: 70, maxPlanSteps: 4 })
    assert.deepEqual(p, { threshold: 70, maxPlanSteps: 4 })
    assert.deepEqual(withPrefs(p, { threshold: undefined }), { maxPlanSteps: 4 })
    assert.equal(withPrefs(p, { threshold: undefined, maxPlanSteps: undefined }), undefined)
  })
})

describe('bounds', () => {
  test('a typed number: whole, within the bounds, refused in words otherwise', () => {
    assert.deepEqual(checkNumber('window', '32 768'), { value: 32_768 })
    assert.deepEqual(checkNumber('window', '32,768'), { value: 32_768 })
    assert.deepEqual(checkNumber('window', '1,000,000'), { value: 1_000_000 })
    // Not 25: a separator only between groups of three digits.
    assert.ok('error' in checkNumber('maxRevisions', '2.5'))
    assert.deepEqual(checkNumber('window', '1000'), { error: 'range', min: 2048, max: 10_000_000 })
    assert.deepEqual(checkNumber('threshold', '99'), { error: 'range', min: 50, max: 95 })
    assert.deepEqual(checkNumber('outputCap', '1.5k'), {
      error: 'number',
      min: 256,
      max: 1_000_000,
    })
    assert.deepEqual(checkNumber('maxRevisions', '0'), { value: 0 })
    assert.deepEqual(checkNumber('stepTimeoutSec', '5'), { error: 'range', min: 30, max: 1800 })
  })
  test('stored values out of bounds read as Auto', () => {
    assert.equal(parseModelTuning({ window: 100, outputCap: 1e12, tools: 'telepathy' }), undefined)
    assert.deepEqual(parseModelTuning({ window: 8192, thinking: { budget: 5 } }), { window: 8192 })
    assert.deepEqual(parseModelTuning({ thinking: 'medium' }), { thinking: 'medium' })
    assert.deepEqual(
      parseModelTunings({
        'anthropic|ok': { window: 9000 },
        'nobody|x': { window: 9000 },
        noBar: { window: 9000 },
        'anthropic|': { window: 9000 },
      }),
      { 'anthropic|ok': { window: 9000 } },
    )
    assert.equal(
      parseAgentPrefs({ threshold: 20, maxIterations: 'many', compaction: true }),
      undefined,
    )
    assert.deepEqual(
      parseAgentPrefs({ summariser: { provider: 'anthropic', id: 'x' }, helpersPerRun: 0 }),
      { summariser: { provider: 'anthropic', id: 'x' }, helpersPerRun: 0 },
    )
  })
})

describe('migration (added fields, no version)', () => {
  test('a record from before reads as Auto; the version stays', () => {
    const before = parseSettings(JSON.stringify({ v: 5, language: 'en', roles: {} }))
    assert.equal(before.v, SETTINGS_VERSION)
    assert.equal(SETTINGS_VERSION, 5)
    assert.equal(before.modelTuning, undefined)
    assert.equal(before.agentPrefs, undefined)
  })
  test('the fields round-trip through the stored text (a backup and another tab read the same)', () => {
    const stored = {
      v: 5,
      roles: {},
      modelTuning: { 'local:main|qwen3': { window: 32_768, tools: 'native' } },
      agentPrefs: { threshold: 70, compaction: false },
    }
    const read = parseSettings(JSON.stringify(stored))
    assert.deepEqual(read.modelTuning, stored.modelTuning)
    assert.deepEqual(read.agentPrefs, stored.agentPrefs)
    assert.deepEqual(parseSettings(JSON.stringify(read)).modelTuning, stored.modelTuning)
  })
  test("a version 4 record's local server: the tuning is not touched by the server move", () => {
    const read = parseSettings(JSON.stringify({ v: 4, roles: {}, agentPrefs: { threshold: 90 } }))
    assert.deepEqual(read.agentPrefs, { threshold: 90 })
  })
  test("a server's window from its form becomes each listed model's, a set one kept", () => {
    const set = { [tuningKey('local:main', 'b')]: { window: 8192 } }
    assert.deepEqual(adoptServerWindow(set, 'local:main', '32 768', ['a', 'b']), {
      'local:main|b': { window: 8192 },
      'local:main|a': { window: 32_768 },
    })
    assert.equal(adoptServerWindow(undefined, 'local:main', '12', ['a']), undefined)
    assert.equal(adoptServerWindow(undefined, 'local:main', undefined, ['a']), undefined)
  })
})

test('fitting follows the threshold of the core: less where the next answer needs the room', () => {
  const config = { compaction: { auto: true } } as Parameters<typeof thresholdShare>[0]
  assert.equal(thresholdShare(config, 128_000, 'auto'), THRESHOLD_RATIO)
  assert.equal(thresholdShare(config, 8_192, 'high'), 0.5)
  assert.equal(thresholdShare(config, 128_000, 'max', 0.95), 92_232 / 128_000)
  assert.equal(thresholdShare(config, undefined, 'high', 0.7), 0.7)
  // The chip's 'off' is the core's 'none': no room is kept for thoughts.
  const thinks = { ...config, thinking: 'high' } as Parameters<typeof thresholdShare>[0]
  assert.equal(thresholdShare(thinks, 8_192, 'off'), 6_963 / 8_192)
  // Instructions that leave no room under the reserve: the person's share decides, as before.
  assert.equal(thresholdShare(config, 8_192, 'high', 0.85, 3_696), 0.5)
  assert.equal(thresholdShare(config, 8_192, 'high', 0.85, 3_697), 0.85)
})
