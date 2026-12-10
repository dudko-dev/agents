// What a node's ticked tools add to its agent's config, and the human step: `deploy` is ALWAYS a
// question to the person, whatever the base config or a mode says.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  createFileTools,
  fileToolBindingOf,
  VirtualFileSystem,
  type BrowserAgentConfig,
} from '@dudko.dev/agent-web'
import {
  agentSettingsConfig,
  checkNodeOutputs,
  concurrentOutputsOf,
  configureNode,
  guardConcurrentWrites,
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
  // The node's thinking is every call of it: a base config's per-stage entries do not override
  // it; a node that names none keeps them.
  const staged = { ...base, thinking: 'medium', stageThinking: { planner: false } }
  const named = configureNode(
    staged as never,
    { settings: { agent: { thinking: 'low' } } },
    { onApproval },
  )
  assert.equal(named.thinking, 'low')
  assert.equal('stageThinking' in named, false)
  const unnamed = configureNode(staged as never, {}, { onApproval })
  assert.equal(unnamed.thinking, 'medium')
  assert.deepEqual(unnamed.stageThinking, { planner: false })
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

// A real run of the localization example: the Russian translator, sent back with a finding about
// the German and Spanish files, rewrote them while their own translators wrote them, and the German
// checker judged the Russian translator's German. A node may not write a file another node that
// runs at the same time declares.
test('a node cannot write the files of a node that runs at the same time as it', async () => {
  const { EXAMPLES } = await import('../src/examples.ts')
  const def = (id: string) => EXAMPLES.find((e) => e.id === id)!.definition
  const loc = concurrentOutputsOf(def('localize'))
  assert.equal(loc.get('translate-ru')?.get('/localized/de.md'), 'Translate: German')
  assert.equal(loc.get('translate-ru')?.has('/localized/ru.md'), false, 'its own file')
  assert.equal(loc.get('check-de')?.get('/localized/ru.md'), 'Translate: Russian')
  assert.equal(
    loc.get('check-de')?.has('/localized/de.md'),
    false,
    'its own translator runs before',
  )
  assert.equal(loc.has('handoff'), false, 'after the join, nothing runs beside it')
  // The desks share the replies file they each declare; the bug desk's bug file is its own.
  const desks = concurrentOutputsOf(def('support'))
  assert.equal(desks.get('billing')?.has('/support/replies.md'), false)
  assert.equal(desks.get('billing')?.get('/support/bugs.md'), 'Bug desk')
  // The launch editor runs after the writers: it may rewrite their files.
  assert.equal(concurrentOutputsOf(def('launch')).has('editor'), false)
  // A chain with a loop has nothing concurrent.
  assert.equal(concurrentOutputsOf(def('website')).size, 0)

  const vfs = new VirtualFileSystem({ memory: true })
  const tools = createFileTools(vfs) as Record<
    string,
    { execute: (i: unknown, o: unknown) => Promise<unknown> }
  >
  const guarded = guardConcurrentWrites(tools, loc.get('translate-ru'))
  const opts = { toolCallId: 't', messages: [] }
  await assert.rejects(
    guarded.fs_write.execute({ path: 'localized//de.md', content: 'x' }, opts),
    /"\/localized\/de.md" is the work of "Translate: German"/,
  )
  await assert.rejects(guarded.fs_delete.execute({ path: '/localized/es.md' }, opts), /Spanish/)
  assert.equal(await vfs.read('/localized/de.md'), undefined)
  await guarded.fs_write.execute({ path: '/localized/ru.md', content: 'ru' }, opts)
  assert.equal((await vfs.read('/localized/ru.md'))?.content, 'ru')
  // Reading is as before, and the tools keep the binding the runner reads.
  assert.equal(guarded.fs_read, tools.fs_read)
  assert.deepEqual(fileToolBindingOf(guarded.fs_write), fileToolBindingOf(tools.fs_write))
  assert.ok(fileToolBindingOf(guarded.fs_write))
  // configureNode applies it to the node's tools; no foreign files, the tools are untouched.
  const config = configureNode(
    { ...base, tools: tools as never },
    { tools: ['files'] },
    { onApproval, foreignOutputs: loc.get('translate-ru') },
  )
  await assert.rejects(
    (config.tools as typeof tools).fs_write.execute(
      { path: '/localized/de.md', content: 'x' },
      opts,
    ),
    /Translate: German/,
  )
  assert.equal(guardConcurrentWrites(tools, undefined), tools)
})
