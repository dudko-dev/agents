// Thinking (reasoning effort): `dudkoAgent.thinking`, the Thinking chip's levels per provider, the
// gateway's check of a message's `thinking`, and what reaches the core. Guards, each with a
// mutation check (MAINTAINERS.md, "Guards"): a level the gateway does not know is refused and
// reaches no turn; `auto` sends nothing (the model calls are exactly what they were without the
// setting); the setting is not settable from a workspace; a `/review` turn and Restricted Mode keep
// exactly their tools whatever the level.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { createRemoteAgentController } from '@dudko.dev/agent-web-ui/controller'
import { createAgentRunner, type AgentRunnerOptions } from '../src/agent-runner.ts'
import { createBridgeFetch, createHostBridge } from '../src/bridge.ts'
import { createLocalGateway, type TurnInput } from '../src/gateway.ts'
import { BRIDGE_BASE_URL, hostMessageOf, webviewMessageOf } from '../src/protocol.ts'
import { REVIEW_TOOLS } from '../src/review.ts'
import { PREF_GROUPS, PROVIDERS, prefValueOf } from '../src/setup-names.ts'
import {
  THINKING_SETTING_VALUES,
  TURN_THINKING_LEVELS,
  runThinkingFor,
  thinkingLevelsFor,
  thinkingSettingOf,
  turnThinkingOf,
} from '../src/thinking.ts'
import { WRITE_TOOL_NAMES } from '../src/tools/write-tools.ts'
import { settings, until } from './helpers/chain.ts'
import { fsHost, tempDir } from './helpers/fs-host.ts'
import { planJson, scriptedModel, type ScriptedCall } from './helpers/scripted-model.ts'

const pkg = JSON.parse(
  await readFile(new URL('../package.json', import.meta.url), 'utf8'),
) as Record<string, any>
const settingSpec = () => {
  for (const group of pkg.contributes.configuration) {
    const spec = group.properties['dudkoAgent.thinking']
    if (spec) return spec as Record<string, unknown>
  }
  return undefined
}

test('the chip offers the levels the provider has: xhigh / max only where its SDK lists them', () => {
  const base = ['auto', 'off', 'low', 'medium', 'high']
  assert.deepEqual(thinkingLevelsFor('anthropic'), [...base, 'xhigh', 'max'])
  assert.deepEqual(thinkingLevelsFor('openai'), [...base, 'xhigh', 'max'])
  assert.deepEqual(thinkingLevelsFor('google'), [...base, 'xhigh'])
  assert.deepEqual(thinkingLevelsFor('xai'), [...base, 'xhigh'])
  assert.deepEqual(thinkingLevelsFor('deepseek'), [...base, 'max'])
  // A server the SDK does not know would get the level as it is - and may refuse it.
  assert.deepEqual(thinkingLevelsFor('openai-compatible'), base)
  assert.deepEqual(thinkingLevelsFor(undefined), base)
  // Every provider has a rule, and every level offered is a value of the setting.
  for (const p of PROVIDERS) {
    for (const l of thinkingLevelsFor(p)) assert.ok(THINKING_SETTING_VALUES.includes(l), l)
  }
})

test('a turn runs above high only on a provider that has that level; else as at auto', () => {
  assert.equal(runThinkingFor('max', 'anthropic'), 'max')
  assert.equal(runThinkingFor('xhigh', 'google'), 'xhigh')
  assert.equal(runThinkingFor('max', 'google'), undefined)
  assert.equal(runThinkingFor('xhigh', 'deepseek'), undefined)
  for (const l of ['xhigh', 'max'] as const) {
    assert.equal(runThinkingFor(l, 'openai-compatible'), undefined)
    assert.equal(runThinkingFor(l, ''), undefined)
    assert.equal(runThinkingFor(l, 'toString'), undefined)
  }
  for (const l of ['none', 'minimal', 'low', 'medium', 'high'] as const) {
    assert.equal(runThinkingFor(l, 'openai-compatible'), l)
  }
  assert.equal(runThinkingFor(undefined, 'anthropic'), undefined)
})

test('the setting as read: anything but one of its values is auto', () => {
  for (const v of THINKING_SETTING_VALUES) assert.equal(thinkingSettingOf(v), v)
  for (const v of [undefined, null, '', 'HIGH', 'none', 'minimal', 'ultra', 3, true, {}]) {
    assert.equal(thinkingSettingOf(v), 'auto', String(v))
  }
})

test('guard: the setting is user-only - application scope AND restricted in an untrusted workspace', () => {
  const spec = settingSpec()
  assert.ok(spec, 'dudkoAgent.thinking is contributed')
  assert.equal(spec.default, 'auto')
  assert.deepEqual(spec.enum, [...THINKING_SETTING_VALUES])
  // A workspace's value would let a cloned repository raise what every message costs.
  assert.equal(spec.scope, 'application')
  assert.ok(
    pkg.capabilities.untrustedWorkspaces.restrictedConfigurations.includes('dudkoAgent.thinking'),
  )
})

test("guard: the chat writes only the setting's own values (the chip and the panel: set-pref)", () => {
  const spec = PREF_GROUPS.flatMap((g) => g.prefs).find((p) => p.key === 'thinking')
  assert.deepEqual(spec?.values, [...THINKING_SETTING_VALUES])
  for (const v of THINKING_SETTING_VALUES) {
    assert.equal(prefValueOf('thinking', v), v)
    assert.deepEqual(webviewMessageOf({ type: 'set-pref', key: 'thinking', value: v }), {
      type: 'set-pref',
      key: 'thinking',
      value: v,
    })
  }
  for (const v of ['none', 'minimal', 'ultra', '', true, 5, null, ['high']]) {
    assert.equal(prefValueOf('thinking', v), undefined, String(v))
    assert.equal(webviewMessageOf({ type: 'set-pref', key: 'thinking', value: v }), undefined)
  }
})

test("turnThinkingOf: absent = nothing; the protocol's levels; anything else refused", () => {
  assert.deepEqual(turnThinkingOf({}), {})
  for (const l of TURN_THINKING_LEVELS)
    assert.deepEqual(turnThinkingOf({ thinking: l }), { thinking: l })
  for (const bad of ['auto', 'off', 'HIGH', 'ultra', '', ' high', null, 3, true, {}, ['high']]) {
    assert.equal(turnThinkingOf({ thinking: bad }), undefined, JSON.stringify(bad))
  }
})

const call = async (
  handle: (r: Request) => Promise<Response>,
  method: string,
  p: string,
  body?: unknown,
) => {
  const res = await handle(
    new Request(`${BRIDGE_BASE_URL}${p}`, {
      method,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    }),
  )
  return { status: res.status, body: (await res.json()) as Record<string, any> }
}

test('guard: the gateway refuses a level it does not know (400 invalid_thinking) - no turn runs', async () => {
  const seen: TurnInput[] = []
  let release: () => void = () => {}
  const gw = createLocalGateway({
    runTurn: async (turn) => {
      seen.push(turn)
      turn.setSteer?.(() => true)
      await new Promise<void>((r) => (release = r))
      return { text: 'ok' }
    },
    newId: () => 's1',
  })
  for (const bad of ['ultra', 'auto', 'off', 'HIGH', '', null, 7, {}, ['high'], true]) {
    const r = await call(gw.handle, 'POST', '/sessions', { message: 'a', thinking: bad })
    assert.equal(r.status, 400, JSON.stringify(bad))
    assert.equal(r.body.error.code, 'invalid_thinking')
  }
  assert.deepEqual(gw.sessionIds(), [], 'no session kept')
  // A good one starts the session; then the messages route, plain and steered.
  assert.equal((await call(gw.handle, 'POST', '/sessions', { message: 'a' })).status, 201)
  await until(() => seen.length === 1, 'the turn')
  for (const steer of [undefined, true]) {
    const r = await call(gw.handle, 'POST', '/sessions/s1/messages', {
      text: 'b',
      thinking: 'turbo',
      ...(steer ? { steer } : {}),
    })
    assert.equal(r.status, 400)
    assert.equal(r.body.error.code, 'invalid_thinking')
  }
  release()
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(seen.length, 1, 'nothing refused became a turn')
  gw.close()
})

test('the gateway: a message’s level reaches its turn; none = no `thinking` at all; the latest of a turn’s messages wins; a steer does not change the running turn', async () => {
  const seen: TurnInput[] = []
  const releases: (() => void)[] = []
  let take = true
  const gw = createLocalGateway({
    runTurn: async (turn) => {
      seen.push(turn)
      turn.setSteer?.(() => take)
      await new Promise<void>((r) => releases.push(r))
      return { text: 'ok' }
    },
    newId: () => 's1',
  })
  await call(gw.handle, 'POST', '/sessions', { message: 'a' })
  await until(() => seen.length === 1, 'turn 1')
  assert.equal('thinking' in seen[0]!, false, 'auto: the key is not there')
  // Steered into the running turn: taken, the turn keeps its level.
  const steered = await call(gw.handle, 'POST', '/sessions/s1/messages', {
    text: 'into it',
    steer: true,
    thinking: 'max',
  })
  assert.equal(steered.body.steer, true)
  assert.equal('thinking' in seen[0]!, false)
  // Two queued messages become one turn: the latest level wins.
  await call(gw.handle, 'POST', '/sessions/s1/messages', { text: 'b', thinking: 'high' })
  await call(gw.handle, 'POST', '/sessions/s1/messages', { text: 'c', thinking: 'none' })
  releases.shift()!()
  await until(() => seen.length === 2, 'turn 2')
  assert.equal(seen[1]!.thinking, 'none')
  // A steer the run does not take becomes a turn of its own, at its level.
  take = false
  await call(gw.handle, 'POST', '/sessions/s1/messages', {
    text: 'later',
    steer: true,
    thinking: 'low',
  })
  releases.shift()!()
  await until(() => seen.length === 3, 'turn 3')
  assert.equal(seen[2]!.input, 'later')
  assert.equal(seen[2]!.thinking, 'low')
  releases.shift()!()
  gw.close()
})

// The whole chain on the real core: the chat (the ui package's controller) → the bridge → the
// gateway (its POST bodies recorded) → the runner → the core → a scripted model (its call options
// recorded).
const project = async () => {
  const root = path.join(await tempDir(), 'project')
  await mkdir(path.join(root, 'src'), { recursive: true })
  await writeFile(path.join(root, 'src', 'main.ts'), 'export const a = 1\n')
  return fsHost([{ name: 'project', path: root }])
}
const scriptFor =
  (tools: string[]) =>
  (c: ScriptedCall): { text: string } | { toolCalls: { name: string; input: any }[] } => {
    if (c.stage === 'planner') {
      return { text: planJson([{ id: 's1', description: 'Read it', tools }]) }
    }
    if (c.stage === 'replanner') return { text: JSON.stringify({ mode: 'finish', reason: '.' }) }
    if (c.stage === 'synthesizer') return { text: 'done' }
    return c.toolResults.length === 0
      ? { toolCalls: [{ name: 'read_file', input: { path: 'src/main.ts' } }] }
      : { text: 'finished' }
  }

const chainOf = (options: Omit<AgentRunnerOptions, 'modelOverride'>, calls: ScriptedCall[]) => {
  const { model, calls: made } = scriptedModel(scriptFor(['read_file']))
  const runner = createAgentRunner({ ...options, modelOverride: () => model })
  const gateway = createLocalGateway({ runTurn: runner.runTurn })
  const bodies: Record<string, unknown>[] = []
  const handle = async (request: Request) => {
    if (request.method === 'POST') {
      const text = await request.clone().text()
      if (text) bodies.push(JSON.parse(text) as Record<string, unknown>)
    }
    return gateway.handle(request)
  }
  let webview: ReturnType<typeof createBridgeFetch>
  const host = createHostBridge(handle, (m) => {
    const c = hostMessageOf(structuredClone(m))
    if (c) queueMicrotask(() => webview.receive(c))
  })
  webview = createBridgeFetch((m) => {
    const c = webviewMessageOf(structuredClone(m))
    if (c && (c.type === 'fetch' || c.type === 'abort')) queueMicrotask(() => host.receive(c))
  })
  const chat = createRemoteAgentController({ baseUrl: BRIDGE_BASE_URL, fetch: webview.fetch })
  return {
    chat,
    bodies,
    /** The model calls since the last take. */
    take: () => {
      const out = made.splice(0)
      calls.push(...out)
      return out
    },
    runner,
    close: async () => {
      chat.dispose()
      gateway.close()
      host.dispose()
      await runner.dispose()
    },
  }
}
/** A provider option that would make a model think (the core's `resolveThinking`). */
const THINKING_KEYS = /reasoning|thinking|includeThoughts|budgetTokens/i
/** What a model call is asked, but the prompt (the history grows turn by turn). */
const shape = (c: ScriptedCall) => ({
  stage: c.stage,
  tools: [...c.tools].sort(),
  reasoning: c.reasoning,
  providerOptions: c.providerOptions,
})

test('guard: auto sends nothing - no `thinking` in the request, the model calls exactly as without the setting', async () => {
  const host = await project()
  const all: ScriptedCall[] = []
  const options = {
    settings,
    key: async () => undefined,
    host,
    trusted: () => true,
    approvalMode: () => 'ask-writes' as const,
  }
  // Today's request: the runner's turn with no level at all.
  const before = chainOf(options, all)
  const baseline = scriptedModel(scriptFor(['read_file']))
  const direct = createAgentRunner({ ...options, modelOverride: () => baseline.model })
  await direct.runTurn({
    sessionId: 'x',
    turn: 1,
    input: 'What is a?',
    history: [],
    signal: new AbortController().signal,
    emit: () => {},
    waitForAnswer: () => Promise.reject(new Error('no')),
  })
  await direct.dispose()
  await before.close()

  const c = chainOf(options, all)
  try {
    assert.equal(c.chat.getSnapshot().thinking, 'auto')
    await c.chat.run('What is a?')
    assert.equal(c.bodies.length, 1)
    assert.equal('thinking' in c.bodies[0]!, false, 'the message carries no level')
    const calls = c.take()
    assert.ok(calls.length >= 3)
    for (const m of calls) {
      assert.equal(m.reasoning, undefined, `${m.stage}: no reasoning asked`)
      assert.doesNotMatch(JSON.stringify(m.providerOptions ?? {}), THINKING_KEYS, m.stage)
    }
    assert.deepEqual(calls.map(shape), baseline.calls.map(shape))

    // A level picked in the chip: every call of THAT turn asks for it; `off` is the core's none.
    assert.equal(c.chat.setThinking('high'), true)
    await c.chat.run('Again?')
    assert.equal(c.bodies[1]!.thinking, 'high')
    for (const m of c.take()) assert.equal(m.reasoning, 'high', m.stage)
    c.chat.setThinking('off')
    await c.chat.run('Once more?')
    assert.equal(c.bodies[2]!.thinking, 'none')
    for (const m of c.take()) assert.equal(m.reasoning, 'none', m.stage)
    // Back to auto: nothing again.
    c.chat.setThinking('auto')
    await c.chat.run('Last?')
    assert.equal('thinking' in c.bodies[3]!, false)
    for (const m of c.take()) {
      assert.equal(m.reasoning, undefined, m.stage)
      assert.doesNotMatch(JSON.stringify(m.providerOptions ?? {}), THINKING_KEYS, m.stage)
    }
  } finally {
    await c.close()
  }
})

test('guard: a level grants nothing - a `/review` turn and Restricted Mode keep exactly their tools', async () => {
  const host = await project()
  const all: ScriptedCall[] = []
  const toolsAt = async (
    o: Partial<AgentRunnerOptions>,
    text: string,
    level: 'auto' | 'max',
  ): Promise<{ tools: string[]; reasoning: unknown[] }> => {
    const c = chainOf({ settings, key: async () => undefined, host, ...o }, all)
    try {
      c.chat.setThinking(level)
      await c.chat.run(text)
      const executor = c.take().filter((m) => m.stage === 'executor')
      assert.ok(executor.length > 0)
      return {
        tools: [...new Set(executor.flatMap((m) => m.tools))].sort(),
        reasoning: executor.map((m) => m.reasoning),
      }
    } finally {
      await c.close()
    }
  }
  const trusted: Partial<AgentRunnerOptions> = {
    trusted: () => true,
    approvalMode: () => 'ask-writes',
    reviewComments: { add: async () => {} },
    write: { readText: async () => '', apply: async () => {} },
    review: async () => ({ finalText: () => undefined, close: async () => {} }),
  }
  // `/review` at max: the review's tools only, nothing that writes - the same as at auto.
  const review = await toolsAt(trusted, '/review the changes', 'max')
  assert.deepEqual(
    review.reasoning.filter((r) => r !== 'max'),
    [],
    'the level reached the review',
  )
  for (const t of review.tools) assert.ok(REVIEW_TOOLS.has(t), `offered in a review: ${t}`)
  for (const t of WRITE_TOOL_NAMES) assert.ok(!review.tools.includes(t), t)
  assert.deepEqual(review.tools, (await toolsAt(trusted, '/review the changes', 'auto')).tools)
  // The chat in a trusted workspace offers the writes (so the review's set is the review's doing).
  assert.ok((await toolsAt(trusted, 'Read it', 'max')).tools.includes('edit_file'))

  // Restricted Mode at max (the same hosts: only the trust differs): reading only, as at auto.
  const restricted = { ...trusted, trusted: () => false }
  const r = await toolsAt(restricted, 'Read it', 'max')
  for (const t of WRITE_TOOL_NAMES) assert.ok(!r.tools.includes(t), t)
  assert.deepEqual(r.tools, (await toolsAt(restricted, 'Read it', 'auto')).tools)
})
