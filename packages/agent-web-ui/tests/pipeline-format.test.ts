import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  canonicalPipelineDocument,
  pipelineDocumentsEqual,
  definitionToDocument,
  documentToDefinition,
  emptyPipelineDocument,
  formatPipelineIssues,
  isSecretKey,
  looksLikeSecret,
  NODE_AGENT_SETTINGS_LIMITS,
  nodeAgentSettingsOf,
  withNodeAgentSettings,
  PIPELINE_FORMAT,
  PIPELINE_SCHEMA_VERSION,
  pipelineDocumentJsonSchema,
  pipelineNameOf,
  pipelineReferences,
  secretKindOf,
  unresolvedReferences,
  validatePipelineDocument,
  type PipelineDocument,
} from '../dist/pipeline-format.js'
import { normalizePipeline, validatePipeline, type PipelineDefinition } from '@dudko.dev/agent-web'
import {
  fake,
  fullDocument,
  invalidDocuments,
  minimalDocument,
} from './fixtures/pipeline-documents.ts'

const valid = (d: unknown): PipelineDocument => {
  const v = validatePipelineDocument(d)
  assert.equal(v.ok, true, v.ok ? '' : formatPipelineIssues(v.errors))
  return (v as { document: PipelineDocument }).document
}

test('valid documents pass: the full one and the minimal one', () => {
  assert.equal(valid(fullDocument()).name, 'review-loop')
  assert.equal(valid(minimalDocument()).entry, 'a')
  assert.equal(valid(emptyPipelineDocument()).format, PIPELINE_FORMAT)
  assert.equal(PIPELINE_SCHEMA_VERSION, 1)
})

for (const [what, doc, path, code] of invalidDocuments()) {
  test(`invalid: ${what} -> ${path || '(document)'} ${code}`, () => {
    const v = validatePipelineDocument(doc)
    assert.equal(v.ok, false)
    const hit = v.errors.find((e) => e.path === path && e.code === code)
    assert.ok(hit, `expected ${path} ${code}, got:\n${formatPipelineIssues(v.errors)}`)
    assert.ok(hit.message.length > 5)
  })
}

test('guard: a secret value is never echoed in an issue', () => {
  const key = fake.openai()
  const doc = fullDocument()
  doc.nodes[0]!.instructions = `key: ${key}`
  doc.description = key
  ;(doc.nodes[1] as { settings?: unknown }).settings = { apiKey: key, nested: [{ x: key }] }
  const v = validatePipelineDocument(doc)
  assert.equal(v.ok, false)
  assert.ok(v.errors.length >= 4)
  assert.ok(
    !JSON.stringify(v.errors).includes(key.slice(3, 15)),
    'the value must not be in the issues',
  )
})

test('guard: secrets are found wherever a string is - names, keys, lists, routes', () => {
  const doc = fullDocument()
  ;(doc.nodes[1] as { settings?: unknown }).settings = { [fake.github()]: 1 }
  const v = validatePipelineDocument(doc)
  assert.equal(v.ok, false)
  assert.ok(
    v.errors.some((e) => e.code === 'secret_value' && e.path.startsWith('/nodes/1/settings')),
  )
})

test('a secret reference is accepted; a value under a secret key is not, an empty one is', () => {
  const doc = fullDocument()
  ;(doc.nodes[1] as { settings?: unknown }).settings = {
    apiKey: { $secret: 'OPENAI_KEY' },
    token: '',
  }
  valid(doc)
  ;(doc.nodes[1] as { settings?: unknown }).settings = { apiKey: { $secret: 'lower' } }
  assert.equal(validatePipelineDocument(doc).ok, false)
})

test('secret detection: the shapes, and ordinary text passes', () => {
  for (const make of Object.values(fake)) assert.ok(looksLikeSecret(make()), make())
  assert.equal(secretKindOf(fake.privateKey()), 'private-key')
  for (const text of [
    'Summarize the request in three bullet points.',
    'Use maxTokens 400 and a temperature of 0.2.',
    'chapter_12_section_3_paragraph_4_line_5_word_6',
    'https://example.com/docs/getting-started/installation-guide',
    'The token budget is small; keep answers short.',
    'pipeline-v2-stage1-review-loop-with-many-words-in-it',
  ]) {
    assert.equal(looksLikeSecret(text), false, text)
  }
  assert.ok(isSecretKey('apiKey') && isSecretKey('github_token') && isSecretKey('Authorization'))
  assert.ok(!isSecretKey('maxTokens') && !isSecretKey('temperature') && !isSecretKey('tokenizer'))
})

test('guard: the secret scan is linear (a long hostile string is quick)', () => {
  const t0 = performance.now()
  for (const s of [
    'a1'.repeat(50_000),
    'password'.repeat(10_000),
    'sk-'.repeat(30_000),
    '='.repeat(100_000),
  ])
    secretKindOf(s)
  assert.ok(performance.now() - t0 < 5000)
})

test('every issue is collected at once, in document order, with JSON Pointers', () => {
  const doc = fullDocument() as Record<string, unknown> & { nodes: Record<string, unknown>[] }
  doc.nodes[0]!.id = 'bad id'
  doc.nodes[2]!.join = 'x'
  doc.extra = true
  const v = validatePipelineDocument(doc)
  assert.equal(v.ok, false)
  const paths = v.errors.map((e) => e.path)
  assert.ok(
    paths.includes('/extra') && paths.includes('/nodes/0/id') && paths.includes('/nodes/2/join'),
  )
  assert.match(formatPipelineIssues(v.errors), /\/nodes\/0\/id: must match/)
})

test('a newer schema version is refused with a clear message, and nothing else is said', () => {
  const v = validatePipelineDocument({ ...fullDocument(), schemaVersion: 2, nonsense: 1 })
  assert.equal(v.ok, false)
  assert.equal(v.errors.length, 1)
  assert.match(v.errors[0]!.message, /newer than this reader knows/)
})

test('references: every name, with where; unresolved ones are issues', () => {
  const doc = valid(fullDocument())
  const refs = pipelineReferences(doc)
  assert.deepEqual(
    refs.map((r) => `${r.kind}:${r.name}@${r.path}`),
    [
      'model:gpt-5-mini@/nodes/0/model',
      'tool:word_count@/nodes/0/tools/0',
      'secret:GITHUB_TOKEN@/nodes/1/secrets/0',
      'secret:GITHUB_TOKEN@/nodes/1/settings/auth',
      'mcpServer:docs@/nodes/2/mcpServers/0',
    ],
  )
  const all = unresolvedReferences(doc, {
    tools: ['word_count'],
    models: () => true,
    mcpServers: ['docs'],
    secrets: ['GITHUB_TOKEN'],
  })
  assert.deepEqual(all, [])
  // No secrets store: every secret reference is unresolved (stage 1 of the executor).
  const noSecrets = unresolvedReferences(doc, {
    tools: ['word_count'],
    models: () => true,
    mcpServers: ['docs'],
  })
  assert.deepEqual(
    noSecrets.map((i) => [i.path, i.code]),
    [
      ['/nodes/1/secrets/0', 'unresolved_reference'],
      ['/nodes/1/settings/auth', 'unresolved_reference'],
    ],
  )
  assert.match(noSecrets[0]!.message, /node "reviewer": secret "GITHUB_TOKEN" is not available/)
  // A missing kind resolves nothing (mutation: treating absent as "anything" fails here).
  assert.equal(unresolvedReferences(doc, {}).length, 5)
})

test('round trip: document -> engine -> document is the same document', () => {
  for (const make of [fullDocument, minimalDocument]) {
    const doc = valid(make())
    const def = documentToDefinition(doc)
    assert.deepEqual(definitionToDocument(def, { base: doc }), doc)
  }
})

// Documents as people and tools write them: keys in any order, a title equal to the name, routes
// and conditions with their keys swapped (the Studio's e2e and renders save these).
const samples = (): PipelineDocument[] => [
  valid(fullDocument()),
  valid(minimalDocument()),
  valid({
    format: PIPELINE_FORMAT,
    schemaVersion: PIPELINE_SCHEMA_VERSION,
    name: 'research-brief',
    title: 'Research brief',
    description: 'Plan, research two angles, write and review.',
    entry: 'plan',
    nodes: [
      { id: 'plan', name: 'Plan', instructions: 'NODE=plan', position: { x: 0, y: 120 } },
      {
        id: 'writer',
        name: 'Writer',
        instructions: 'NODE=writer',
        position: { x: 600, y: 120 },
        join: 'all',
      },
      {
        position: { y: 120, x: 900 },
        routes: [{ description: 'good', label: 'approve' }, { label: 'revise' }],
        instructions: 'NODE=reviewer',
        id: 'reviewer',
      },
    ],
    edges: [
      { from: 'plan', to: 'writer', id: 'e1' },
      { id: 'e2', from: 'writer', to: 'reviewer' },
      { when: { label: 'revise', kind: 'route' }, to: 'writer', from: 'reviewer', id: 'e3' },
    ],
  }),
  valid({
    schemaVersion: PIPELINE_SCHEMA_VERSION,
    format: PIPELINE_FORMAT,
    name: 'review',
    title: 'review',
    entry: 'a',
    limits: { maxRuns: 9, maxNodeVisits: 2, onLimit: 'stop' },
    nodes: [{ instructions: 'NODE=a', id: 'a', tools: ['word_count'] }, { id: 'b' }],
    edges: [
      { id: 'ab', from: 'a', to: 'b', when: { caseSensitive: true, text: 'ok', kind: 'contains' } },
    ],
  }),
]

test('guard: every sample opens unchanged - what the editor gives back equals what was stored', () => {
  for (const doc of samples()) {
    // What an editor does: open the definition, save it back with the stored document as base.
    const def = documentToDefinition(doc)
    const back = definitionToDocument(def, { name: doc.name, base: doc })
    assert.ok(pipelineDocumentsEqual(back, doc), doc.name)
    assert.deepEqual(documentToDefinition(back), def, `${doc.name}: definition round trip`)
    // Canonical is a fixed point, byte for byte.
    const c = canonicalPipelineDocument(doc)
    assert.equal(JSON.stringify(canonicalPipelineDocument(c)), JSON.stringify(c))
  }
})

test('guard: a real change is still a change', () => {
  const doc = samples()[2]!
  const edit = (f: (d: any) => void) => {
    const d = JSON.parse(JSON.stringify(doc))
    f(d)
    return valid(d)
  }
  for (const [what, changed] of [
    ['a moved node', edit((d) => (d.nodes[0].position.x += 20))],
    ['new instructions', edit((d) => (d.nodes[0].instructions = 'NODE=plan!'))],
    ['a route label', edit((d) => (d.nodes[2].routes[0].label = 'accept'))],
    ['a description', edit((d) => (d.description = 'other'))],
    ['the title', edit((d) => (d.title = 'Another'))],
    ['nodes reordered', edit((d) => d.nodes.reverse())],
    ['an edge removed', edit((d) => d.edges.pop())],
  ] as const) {
    assert.equal(pipelineDocumentsEqual(changed, doc), false, what)
  }
})

test('round trip: the engine accepts the definition, and nothing of the document leaks into it', () => {
  const doc = valid(fullDocument())
  const def = documentToDefinition(doc) as PipelineDefinition
  const check = validatePipeline(def)
  assert.equal(check.ok, true, JSON.stringify(check.errors))
  assert.equal(def.version, 1)
  assert.equal(def.name, 'Review loop')
  const text = JSON.stringify(def)
  for (const leak of ['"secrets"', '"format"', '"schemaVersion"', '"description":"A writer'])
    assert.ok(!text.includes(leak), leak)
  // The settings and their secret references go through untouched (the executor resolves them).
  assert.deepEqual(def.nodes[1]!.settings?.auth, { $secret: 'GITHUB_TOKEN' })
})

test('round trip: editor definition -> document -> engine is the normalized definition', () => {
  const editor: PipelineDefinition = {
    version: 1,
    name: 'Triage Bot',
    entry: 'in',
    nodes: [
      {
        id: 'in',
        name: 'Intake',
        routes: [{ label: 'bug' }, { label: 'other' }],
        position: { x: 1, y: 2 },
      },
      { id: 'bug', instructions: 'File it.' },
      { id: 'other', tools: ['word_count'] },
    ],
    edges: [
      { from: 'in', to: 'bug', when: { kind: 'route', label: 'bug' } },
      { from: 'in', to: 'other', when: { kind: 'otherwise' } },
    ],
  }
  const doc = definitionToDocument(editor)
  valid(doc)
  assert.equal(doc.name, 'triage-bot')
  assert.equal(doc.title, 'Triage Bot')
  assert.deepEqual(
    doc.edges.map((e) => e.id),
    ['e0', 'e1'],
  )
  assert.deepEqual(documentToDefinition(doc), normalizePipeline(editor))
})

test('an editor save keeps the secrets of the nodes that still exist, and drops the rest', () => {
  const base = valid(fullDocument())
  const def = documentToDefinition(base)
  def.nodes = def.nodes.filter((n) => n.id !== 'publish')
  def.edges = def.edges.filter((e) => e.from !== 'publish' && e.to !== 'publish')
  const next = definitionToDocument(def, { base })
  assert.deepEqual(next.nodes.find((n) => n.id === 'reviewer')?.secrets, ['GITHUB_TOKEN'])
  assert.equal(next.description, base.description)
  valid(next)
})

test('the converters copy only what they know', () => {
  const def = {
    ...documentToDefinition(valid(minimalDocument())),
    evil: 1,
    nodes: [{ id: 'a', extra: 'x' }],
  } as unknown as PipelineDefinition
  const doc = definitionToDocument(def, { name: 'one' })
  assert.ok(!('evil' in doc))
  assert.ok(!('extra' in doc.nodes[0]!))
})

test('pipelineNameOf makes a valid name of any text', () => {
  assert.equal(pipelineNameOf('Research & Review!'), 'research-review')
  assert.equal(pipelineNameOf('123 go'), 'go')
  assert.equal(pipelineNameOf('***'), 'pipeline')
  assert.match(pipelineNameOf('x'.repeat(200)), /^[a-z][a-z0-9_-]{0,63}$/)
})

test('the JSON Schema: its patterns are the validator’s, its keys the format’s', () => {
  const s = pipelineDocumentJsonSchema
  assert.equal(s.$id, 'urn:dudko-dev:agent-pipeline:1')
  assert.deepEqual([...s.required].sort(), [
    'edges',
    'entry',
    'format',
    'name',
    'nodes',
    'schemaVersion',
  ])
  for (const [, pattern] of JSON.stringify(s).matchAll(/"pattern":"((?:[^"\\]|\\.)*)"/g)) {
    assert.doesNotThrow(() => new RegExp(JSON.parse(`"${pattern}"`) as string, 'u'))
  }
  // Every top-level and node key of the full document is in the schema.
  const full = fullDocument()
  for (const k of Object.keys(full)) assert.ok(k in s.properties, k)
  for (const n of full.nodes)
    for (const k of Object.keys(n)) assert.ok(k in s.$defs.node.properties, k)
  // It is plain JSON.
  assert.deepEqual(JSON.parse(JSON.stringify(s)), s)
})

test('the entry imports nothing (a Worker, Node and a page load it alike)', () => {
  for (const file of ['pipeline-format.js', 'pipeline-format.cjs']) {
    const text = readFileSync(new URL(`../dist/${file}`, import.meta.url), 'utf8').replace(
      /\/\/.*$/gm,
      '',
    )
    assert.doesNotMatch(text, /\bimport\s*[\s{*"'(]|require\(/, file)
  }
})

// ── a node's agent settings (`settings.agent`) ────────────────────────────────

test('settings.agent: valid fields pass and round-trip; the other settings are untouched', () => {
  const doc = fullDocument()
  const agent = {
    maxOutputTokens: 16000,
    maxSteps: 8,
    thinking: 'low',
    temperature: 0.2,
    planning: false,
    synthesize: false,
  }
  ;(doc.nodes[1] as { settings?: unknown }).settings = { imageFolder: '/media', agent }
  const back = documentToDefinition(valid(doc))
  assert.deepEqual(nodeAgentSettingsOf(back.nodes[1]!.settings), agent)
  assert.equal(nodeAgentSettingsOf({ agent: { maxOutputTokens: 0 } }).maxOutputTokens, 0)
})

test('guard: settings.agent out of range, of the wrong kind or unknown is refused by the validator', () => {
  const cases: [unknown, string, string][] = [
    [{ maxOutputTokens: -1 }, '/maxOutputTokens', 'range'],
    [{ maxOutputTokens: 1.5 }, '/maxOutputTokens', 'range'],
    [
      { maxOutputTokens: NODE_AGENT_SETTINGS_LIMITS.maxOutputTokens + 1 },
      '/maxOutputTokens',
      'range',
    ],
    [{ maxSteps: 0 }, '/maxSteps', 'range'],
    [{ maxSteps: '8' }, '/maxSteps', 'range'],
    [{ thinking: 'extreme' }, '/thinking', 'enum'],
    [{ temperature: 3 }, '/temperature', 'range'],
    [{ planning: 'off' }, '/planning', 'type'],
    [{ planning: 0 }, '/planning', 'type'],
    [{ synthesize: 'no' }, '/synthesize', 'type'],
    [{ budget: 5 }, '/budget', 'unknown_property'],
    ['fast', '', 'type'],
  ]
  for (const [agent, at, code] of cases) {
    const doc = fullDocument()
    ;(doc.nodes[1] as { settings?: unknown }).settings = { agent }
    const v = validatePipelineDocument(doc)
    assert.equal(v.ok, false, JSON.stringify(agent))
    const path = `/nodes/1/settings/agent${at}`
    assert.ok(
      v.errors.some((e) => e.path === path && e.code === code),
      `${JSON.stringify(agent)}: expected ${path} ${code}, got ${formatPipelineIssues(v.errors)}`,
    )
  }
})

test('nodeAgentSettingsOf keeps only the valid fields; withNodeAgentSettings replaces agent only', () => {
  assert.deepEqual(nodeAgentSettingsOf({ agent: { maxSteps: 0, thinking: 'high' } }), {
    thinking: 'high',
  })
  assert.deepEqual(nodeAgentSettingsOf(undefined), {})
  assert.deepEqual(nodeAgentSettingsOf({ agent: { thinking: 'xhigh' } }), { thinking: 'xhigh' })
  assert.deepEqual(nodeAgentSettingsOf({ agent: { thinking: 'max' } }), { thinking: 'max' })
  assert.deepEqual(nodeAgentSettingsOf({ agent: { planning: 'no' } }), {})
  assert.deepEqual(nodeAgentSettingsOf({ agent: { planning: true } }), { planning: true })
  assert.deepEqual(nodeAgentSettingsOf({ agent: { synthesize: 1 } }), {})
  assert.deepEqual(nodeAgentSettingsOf({ agent: { synthesize: false } }), { synthesize: false })
  assert.deepEqual(withNodeAgentSettings(undefined, { planning: false }), {
    agent: { planning: false },
  })
  assert.deepEqual(nodeAgentSettingsOf({ agent: 'x' }), {})
  assert.deepEqual(withNodeAgentSettings({ imageFolder: '/m', agent: { maxSteps: 2 } }, {}), {
    imageFolder: '/m',
  })
  assert.equal(withNodeAgentSettings({ agent: { maxSteps: 2 } }, {}), undefined)
  assert.deepEqual(withNodeAgentSettings(undefined, { maxSteps: 3, thinking: undefined }), {
    agent: { maxSteps: 3 },
  })
})

test('the JSON Schema describes settings.agent', () => {
  const schema = pipelineDocumentJsonSchema as unknown as {
    $defs: Record<string, { properties: Record<string, { properties?: Record<string, unknown> }> }>
  }
  const node = Object.values(schema.$defs).find((d) => d.properties?.settings)
  assert.ok(node?.properties.settings.properties?.agent)
})
