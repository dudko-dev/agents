import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { jsonSchema, tool } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'
import {
  createAgent,
  resolveDynamicSubagents,
  SPAWN_SUBAGENT_TOOL,
  SUBAGENT_DEFAULTS,
} from '@dudko.dev/agent-web'
import {
  DYNAMIC_HELPER_LIMITS,
  dynamicSubagents,
  helperConfig,
  limitPerRun,
  NO_HELPER_IN_HELPER,
} from '../src/agent/helpers.ts'
import { CONSENT_RULES } from '../src/agent/consent.ts'
import { COMPACT_WINDOW } from '../src/agent/instructions.ts'
import { DEFAULT_SETTINGS, parseSettings } from '../src/state/settings.ts'
import { SettingsSchema } from '../src/backup/format.ts'

/**
 * Helpers the model starts itself (the core's `subagents.dynamic`, `spawn_subagent`) in the
 * app's run: on with the setting (on by default), with the app's conservative limits; never in a
 * run whose window is compact; never for `ask_model`'s helpers; `ask_model` refused inside one;
 * the tool not in CONSENT_RULES. Each guard has a mutation check (the PR lists them).
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('the config: subagents.dynamic with the app limits', () => {
  test('on, with a window larger than the compact one: the limits, nothing else', () => {
    for (const window of [undefined, COMPACT_WINDOW + 1, 200_000]) {
      const out = dynamicSubagents(true, window)
      assert.deepEqual(out, { subagents: { dynamic: { ...DYNAMIC_HELPER_LIMITS } } }, `${window}`)
    }
  })

  test('the limits: conservative for a tab, the rest the core defaults (mutation: maxDepth 2 → fails)', () => {
    assert.equal(DYNAMIC_HELPER_LIMITS.maxDepth, 1, 'a helper never starts one of its own')
    assert.ok(DYNAMIC_HELPER_LIMITS.maxChildren >= 1 && DYNAMIC_HELPER_LIMITS.maxChildren <= 6)
    assert.ok(DYNAMIC_HELPER_LIMITS.maxConcurrent <= 2)
    assert.equal(DYNAMIC_HELPER_LIMITS.defaultTools, 'read-only')
    // The core takes them; what is not set is its default.
    const resolved = resolveDynamicSubagents(dynamicSubagents(true, 200_000).subagents)
    assert.deepEqual(resolved, { ...SUBAGENT_DEFAULTS, ...DYNAMIC_HELPER_LIMITS })
  })

  test('off: nothing - no subagents key at all (mutation: ignore the switch → fails)', () => {
    assert.deepEqual(dynamicSubagents(false, 200_000), {})
    assert.deepEqual(dynamicSubagents(false, undefined), {})
  })

  test('a compact window (a model on this device): nothing, at the bound too (mutation: < for <= → fails)', () => {
    for (const window of [COMPACT_WINDOW, 8_192, 4_096])
      assert.deepEqual(dynamicSubagents(true, window), {}, `${window}`)
  })

  test("ask_model's helpers never get it: helperConfig has no subagents", () => {
    for (const prompted of [false, true]) {
      const cfg = helperConfig({} as never, 200_000, prompted)
      assert.equal('subagents' in cfg, false)
    }
  })

  test('the run is built with it: use-app-agent spreads it with the setting and the window', () => {
    const src = read('../src/agent/use-app-agent.ts')
    assert.match(src, /\.\.\.dynamicSubagents\(Boolean\(options\.subagents\), facts\?\.window\),/)
    // The agent is rebuilt when the switch moves.
    assert.match(src, /options\.subagents \? 'spawn' : ''/)
    // The setting reaches it: App → ChatRoute → useAppAgent.
    assert.match(read('../src/ui/ChatRoute.tsx'), /subagents: props\.subagents,/)
    assert.match(read('../src/App.tsx'), /subagents=\{settings\.subagents\}/)
  })
})

describe('a real agent: spawn_subagent offered only with it', () => {
  const usage = {
    inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: 1, text: 1, reasoning: 0 },
  }
  /** The system prompts and tool names of every call the agent made (its first stages). */
  const promptsOf = async (subagents: ReturnType<typeof dynamicSubagents>) => {
    const seen: string[] = []
    const answer = JSON.stringify({ thought: 'x', steps: [] })
    const model = new MockLanguageModelV4({
      doGenerate: async (options) => {
        seen.push(JSON.stringify(options.prompt), ...(options.tools ?? []).map((t) => t.name))
        return {
          content: [{ type: 'text', text: answer }],
          finishReason: { unified: 'stop', raw: 'stop' },
          usage,
          warnings: [],
        }
      },
    })
    const agent = await createAgent({
      model,
      toolMode: 'native',
      tools: {
        fs_read: tool({
          description: 'read a file',
          inputSchema: jsonSchema<{ path: string }>({ type: 'object', properties: {} }),
          execute: async () => '',
        }),
      },
      ...subagents,
    })
    await agent.run('Compare two things in depth.').catch(() => undefined)
    return seen.join('\n')
  }

  test('on: the tool and the HELPERS section; off or compact: neither', async () => {
    const on = await promptsOf(dynamicSubagents(true, 200_000))
    assert.ok(on.includes(SPAWN_SUBAGENT_TOOL), 'spawn_subagent offered')
    assert.ok(on.includes('HELPERS:'), 'the HELPERS section')
    for (const off of [dynamicSubagents(false, 200_000), dynamicSubagents(true, COMPACT_WINDOW)]) {
      const text = await promptsOf(off)
      assert.ok(text.length > 0, 'the agent was asked')
      assert.equal(text.includes(SPAWN_SUBAGENT_TOOL), false)
      assert.equal(text.includes('HELPERS:'), false)
    }
  })
})

describe('ask_model inside a helper the model started: refused', () => {
  test('a call with a dynamic helper in its context throws before anything starts, and is not counted (mutation: no check → fails)', async () => {
    let calls = 0
    const t = limitPerRun(
      tool({
        description: 'x',
        inputSchema: jsonSchema<{ task: string }>({ type: 'object', properties: {} }),
        execute: async () => `done ${++calls}`,
      }),
      1,
    )
    const run = (ctx: object) =>
      (t as unknown as { execute: (i: unknown, o: unknown) => Promise<string> }).execute(
        { task: 'x' },
        { agentRun: ctx },
      )
    await assert.rejects(run({ runId: 'r1', subagent: { id: 'h1', depth: 1 } }), {
      message: NO_HELPER_IN_HELPER,
    })
    assert.equal(calls, 0)
    // The run's own call still has its one.
    assert.equal(await run({ runId: 'r1' }), 'done 1')
  })
})

describe('consent and the setting', () => {
  test('spawn_subagent is not in CONSENT_RULES: the core gate decides (starting one is not a write)', () => {
    assert.equal(SPAWN_SUBAGENT_TOOL in CONSENT_RULES, false)
  })

  test('settings.subagents: absent = on, only false is off; a backup keeps it (no version bump)', () => {
    assert.equal(DEFAULT_SETTINGS.subagents, true)
    assert.equal(parseSettings(JSON.stringify({ v: DEFAULT_SETTINGS.v })).subagents, true)
    assert.equal(
      parseSettings(JSON.stringify({ v: DEFAULT_SETTINGS.v, subagents: false })).subagents,
      false,
    )
    assert.equal(
      parseSettings(JSON.stringify({ v: DEFAULT_SETTINGS.v, subagents: 'no' })).subagents,
      true,
    )
    assert.equal(SettingsSchema.safeParse({ subagents: false }).success, true)
    assert.equal(SettingsSchema.safeParse({ subagents: 'off' }).success, false)
  })

  test('Settings → Models has the switch, its words from the catalog', () => {
    const src = read('../src/ui/Settings.tsx')
    assert.match(src, /data-testid="subagents-setting"/)
    assert.match(src, /<Switch checked=\{subagents\} label=\{t\('set\.subagents'\)\}/)
    assert.match(src, /t\('set\.subagentsLead'\)/)
  })
})
