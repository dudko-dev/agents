// What a node's ticked tools add to its agent's config, and the human step: `deploy` is ALWAYS a
// question to the person, whatever the base config or a mode says.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { BrowserAgentConfig } from '@dudko.dev/agent-web'
import {
  agentSettingsConfig,
  checkNodeOutputs,
  configureNode,
  imageFolderOf,
  MAX_NODE_OUTPUTS,
  NODE_AGENT_DEFAULTS,
  NODE_STEP_TIMEOUT_MS,
  nodeOutputsOf,
} from '../src/node-tools.ts'
import { deployFolder } from '../src/deploy.ts'

const onApproval = async () => true
const base = { model: {} as never, toolApproval: { mode: 'autopilot' as const } }

test('guard: deploy is asked on every node - a rule or a mode of the base cannot loosen it', () => {
  const configs: BrowserAgentConfig[] = [
    base,
    { ...base, toolApproval: { mode: 'autopilot' as const, rules: { deploy: 'allow' as const } } },
    { ...base, toolApproval: { mode: 'autopilot' as const, rules: { '*': 'allow' as const } } },
    { model: {} as never },
  ]
  for (const config of configs) {
    const out = configureNode(config, { tools: ['deploy'] }, { onApproval })
    assert.equal(out.toolApproval?.rules?.deploy, 'ask')
    assert.equal(out.toolApproval?.onRequest, onApproval)
    // No timeout: the person decides in their own time.
    assert.equal(out.toolApproval?.timeoutMs, 0)
  }
})

test('images: only for a node that ticks them, only with an image model, into its folder', () => {
  const imageModel = { modelId: 'img' } as never
  const files = { namespace: 'x' } as never
  const ctx = { onApproval, imageModel, files }
  assert.equal(configureNode(base, { tools: ['files'] }, ctx).media, undefined)
  assert.equal(configureNode(base, { tools: ['images'] }, { onApproval }).media, undefined)
  const media = configureNode(
    base,
    { tools: ['images'], settings: { imageFolder: '/site/img' } },
    ctx,
  ).media!
  assert.equal(media.imageModel, imageModel)
  assert.equal(media.files, files)
  assert.equal(media.folder, '/site/img')
})

test('search: only for a node that ticks it, only with a Google key, through grounding', () => {
  const search = { credentialRef: 'provider:google', model: 'm', credentials: {} as never }
  assert.equal(configureNode(base, { tools: ['search'] }, { onApproval }).search, undefined)
  const out = configureNode(base, { tools: ['search'] }, { onApproval, search })
  assert.deepEqual(out.search, { provider: 'google', credentialRef: 'provider:google', model: 'm' })
  assert.equal(out.credentials, search.credentials)
})

test('folders stay inside the workspace', () => {
  assert.equal(imageFolderOf(undefined), '/images')
  assert.equal(imageFolderOf({ imageFolder: 'site/img/' }), '/site/img')
  for (const bad of ['../x', '/a/../../b', '', '/', 7])
    assert.equal(imageFolderOf({ imageFolder: bad }), '/images')
  assert.equal(deployFolder('/site'), '/site/')
  assert.equal(deployFolder('site/'), '/site/')
  for (const bad of ['', '/', '../site', '/site/../..']) assert.equal(deployFolder(bad), undefined)
})

test("agent settings: a node's settings.agent wins, the defaults fit a page, a model on the device keeps the core's", () => {
  const base = { toolApproval: { mode: 'autopilot' as const }, limits: { maxTotalTokens: 9 } }
  // Nothing set: room for a page in one call, and steps for a write, a check and a fix.
  const plain = configureNode(base as never, {}, { onApproval })
  assert.deepEqual(plain.limits, {
    maxTotalTokens: 9,
    perCall: {
      executor: NODE_AGENT_DEFAULTS.maxOutputTokens,
      synthesizer: NODE_AGENT_DEFAULTS.maxOutputTokens,
    },
  })
  assert.equal(plain.maxStepsPerTask, NODE_AGENT_DEFAULTS.maxSteps)
  assert.equal(plain.thinking, undefined)
  // The node's own.
  const own = configureNode(
    base as never,
    { settings: { agent: { maxOutputTokens: 0, maxSteps: 3, thinking: 'off', temperature: 0.3 } } },
    { onApproval },
  )
  assert.deepEqual(own.limits?.perCall, { executor: 0, synthesizer: 0 })
  assert.equal(own.maxStepsPerTask, 3)
  assert.equal(own.thinking, 'none', "off is the core's explicit none, not the provider default")
  assert.equal(own.temperature, 0.3)
  assert.equal('planning' in own, false, 'unset: the core decides')
  assert.equal('synthesize' in own, false, 'unset: the core decides')
  assert.equal(
    configureNode(base as never, { settings: { agent: { synthesize: false } } }, { onApproval })
      .synthesize,
    false,
  )
  assert.equal(
    configureNode(base as never, { settings: { agent: { planning: false } } }, { onApproval })
      .planning,
    false,
  )
  assert.equal(
    'planning' in
      configureNode(base as never, { settings: { agent: { planning: 'off' } } }, { onApproval }),
    false,
  )
  assert.equal(
    configureNode(base as never, { settings: { agent: { thinking: 'high' } } }, { onApproval })
      .thinking,
    'high',
  )
  // A value the format refuses is not applied: the default instead.
  const bad = configureNode(
    base as never,
    { settings: { agent: { maxSteps: -4 } } },
    { onApproval },
  )
  assert.equal(bad.maxStepsPerTask, NODE_AGENT_DEFAULTS.maxSteps)
  // On the device: the core's derived caps (no perCall), unless the node sets its own.
  const device = configureNode(base as never, {}, { onApproval, onDevice: true })
  assert.deepEqual(device.limits, { maxTotalTokens: 9 })
  assert.equal(device.maxStepsPerTask, undefined)
  assert.deepEqual(agentSettingsConfig({ agent: { maxOutputTokens: 900 } }, true).limits?.perCall, {
    executor: 900,
    synthesizer: 900,
  })
  // The deploy rule is still last.
  assert.equal(own.toolApproval?.rules?.deploy, 'ask')
})

test("a node's step has minutes, not the core's 120 s: a page written in one call took longer", () => {
  assert.ok(NODE_STEP_TIMEOUT_MS >= 300_000)
  assert.equal(configureNode(base, {}, { onApproval }).chatTimeoutMs, NODE_STEP_TIMEOUT_MS)
  // On the device too: a small model writes slower still.
  assert.equal(
    configureNode(base, {}, { onApproval, onDevice: true }).chatTimeoutMs,
    NODE_STEP_TIMEOUT_MS,
  )
})

test("a node's declared files: absolute, inside the workspace, each once, a few", () => {
  assert.deepEqual(nodeOutputsOf(undefined), [])
  assert.deepEqual(nodeOutputsOf({ outputs: '/site/index.html' }), [])
  assert.deepEqual(
    nodeOutputsOf({
      outputs: [
        'site/index.html',
        '/site//styles.css',
        '/site/index.html',
        '../x',
        '/a/./b',
        7,
        '',
      ],
    }),
    ['/site/index.html', '/site/styles.css'],
  )
  assert.deepEqual(nodeOutputsOf({ outputs: ['C:\\site\\a.md'] }), ['/C:/site/a.md'])
  const many = Array.from({ length: 50 }, (_, i) => `/f${i}.md`)
  assert.equal(nodeOutputsOf({ outputs: many }).length, MAX_NODE_OUTPUTS)
})

test('the check: a declared file that is missing or empty is a problem, with how to write it', async () => {
  const files = new Map<string, { content: string; size: number }>([
    ['/site/styles.css', { content: 'body{}', size: 6 }],
    ['/site/empty.md', { content: '', size: 0 }],
  ])
  const source = { read: async (p: string) => files.get(p) }
  const node = { settings: { outputs: ['/site/index.html', '/site/styles.css', '/site/empty.md'] } }
  const problems = await checkNodeOutputs(source, node)
  assert.equal(problems.length, 2)
  assert.match(problems[0], /^"\/site\/index\.html" is not in the workspace/)
  assert.match(problems[0], /append: true/)
  assert.match(problems[1], /^"\/site\/empty\.md" is empty/)
  assert.deepEqual(await checkNodeOutputs(source, {}), [])
  // A read that throws is a missing file, not a failed node.
  const broken = { read: async () => Promise.reject(new Error('gone')) }
  assert.equal((await checkNodeOutputs(broken, node)).length, 3)
})
