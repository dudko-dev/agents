// Pipeline documents for the format's tests - valid ones and invalid ones with the issue each must
// raise. Shared: examples/pipelines' tests import this file by relative path to hold its zod schema
// to the same verdicts. Plain TypeScript (type stripping), no imports.
//
// Secret-looking values are BUILT here (never a literal key in the repo): obvious fakes that have
// the shape the checks look for.

export const fake = {
  openai: () => `sk-${'FAKE'.repeat(6)}`,
  google: () => `AIza${'F'.repeat(35)}`,
  github: () => `ghp_${'f'.repeat(36)}`,
  aws: () => `AKIA${'F'.repeat(16)}`,
  jwt: () => `eyJ${'a'.repeat(12)}.eyJ${'b'.repeat(12)}.${'c'.repeat(12)}`,
  privateKey: () => `-----BEGIN ${'RSA PRIVATE'} KEY-----`,
  bearer: () => `Bearer ${'f'.repeat(24)}`,
  random: () => 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8',
}

// A doc with everything the format has.
export const fullDocument = () => ({
  $schema: 'urn:dudko-dev:agent-pipeline:1',
  format: 'agent-pipeline',
  schemaVersion: 1,
  name: 'review-loop',
  title: 'Review loop',
  description: 'A writer and a reviewer, until the reviewer approves.',
  entry: 'writer',
  limits: { maxNodeVisits: 3, maxRuns: 10 },
  nodes: [
    {
      id: 'writer',
      name: 'Writer',
      instructions: 'Write a short draft on the request.',
      model: 'gpt-5-mini',
      tools: ['word_count'],
      position: { x: 0, y: 0 },
    },
    {
      id: 'reviewer',
      name: 'Reviewer',
      instructions: 'Review the draft. Approve it, or ask for changes.',
      routes: [
        { label: 'approve', description: 'The draft is good.' },
        { label: 'revise', description: 'The draft needs changes.' },
      ],
      secrets: ['GITHUB_TOKEN'],
      settings: { temperature: 0.2, auth: { $secret: 'GITHUB_TOKEN' }, tags: ['a', 'b'] },
      position: { x: 280, y: 0 },
    },
    {
      id: 'publish',
      name: 'Publish',
      join: 'any',
      mcpServers: ['docs'],
      position: { x: 560, y: 0 },
    },
  ],
  edges: [
    { id: 'e0', from: 'writer', to: 'reviewer' },
    { id: 'approve', from: 'reviewer', to: 'publish', when: { kind: 'route', label: 'approve' } },
    { id: 'revise', from: 'reviewer', to: 'writer', when: { kind: 'route', label: 'revise' } },
    {
      id: 'urgent',
      from: 'writer',
      to: 'publish',
      when: { kind: 'contains', text: 'URGENT', caseSensitive: true },
    },
    {
      id: 'm',
      from: 'publish',
      to: 'reviewer',
      when: { kind: 'matches', pattern: '^re', flags: 'i' },
    },
  ],
})

export const minimalDocument = () => ({
  format: 'agent-pipeline',
  schemaVersion: 1,
  name: 'one',
  entry: 'a',
  nodes: [{ id: 'a' }],
  edges: [],
})

type Doc = Record<string, unknown> & {
  nodes: Record<string, unknown>[]
  edges: Record<string, unknown>[]
}
const with_ = (change: (d: Doc) => void): unknown => {
  const d = fullDocument() as unknown as Doc
  change(d)
  return d
}

// [what, the document, the path and code of an issue it must raise]
export const invalidDocuments = (): [string, unknown, string, string][] => [
  ['not an object', [], '', 'not_an_object'],
  ['wrong format', with_((d) => (d.format = 'other')), '/format', 'format'],
  ['newer schema version', with_((d) => (d.schemaVersion = 2)), '/schemaVersion', 'schema_version'],
  ['no name', with_((d) => delete d.name), '/name', 'required'],
  ['a bad name', with_((d) => (d.name = 'Review Loop')), '/name', 'pattern'],
  ['an unknown property', with_((d) => (d.extra = 1)), '/extra', 'unknown_property'],
  ['no nodes', with_((d) => (d.nodes = [])), '/nodes', 'required'],
  ['a bad node id', with_((d) => (d.nodes[0]!.id = 'a/b')), '/nodes/0/id', 'pattern'],
  ['a duplicate node id', with_((d) => (d.nodes[1]!.id = 'writer')), '/nodes/1/id', 'duplicate'],
  ['an unknown entry', with_((d) => (d.entry = 'nobody')), '/entry', 'unknown_node'],
  ['an edge to nowhere', with_((d) => (d.edges[0]!.to = 'nobody')), '/edges/0/to', 'unknown_node'],
  ['an edge without id', with_((d) => delete d.edges[0]!.id), '/edges/0/id', 'required'],
  ['a duplicate edge id', with_((d) => (d.edges[1]!.id = 'e0')), '/edges/1/id', 'duplicate'],
  [
    'a route the source lacks',
    with_((d) => (d.edges[1]!.when = { kind: 'route', label: 'nope' })),
    '/edges/1/when/label',
    'unknown_route',
  ],
  [
    'an unknown condition',
    with_((d) => (d.edges[0]!.when = { kind: 'llm' })),
    '/edges/0/when/kind',
    'enum',
  ],
  [
    'bad flags',
    with_((d) => (d.edges[4]!.when = { kind: 'matches', pattern: 'x', flags: 'gg' })),
    '/edges/4/when/flags',
    'pattern',
  ],
  ['a bad join', with_((d) => (d.nodes[2]!.join = 'some')), '/nodes/2/join', 'enum'],
  ['limits out of range', with_((d) => (d.limits = { maxRuns: 0 })), '/limits/maxRuns', 'range'],
  [
    'onLimit not an action',
    with_((d) => (d.limits = { onLimit: 'halt' as never })),
    '/limits/onLimit',
    'enum',
  ],
  ['tools not a list', with_((d) => (d.nodes[0]!.tools = 'word_count')), '/nodes/0/tools', 'type'],
  [
    'a bad secret name',
    with_((d) => (d.nodes[1]!.secrets = ['github token'])),
    '/nodes/1/secrets/0',
    'pattern',
  ],
  [
    'an OpenAI key in instructions',
    with_((d) => (d.nodes[0]!.instructions = `Use the key ${fake.openai()} to call it.`)),
    '/nodes/0/instructions',
    'secret_value',
  ],
  [
    'a Google key in the description',
    with_((d) => (d.description = fake.google())),
    '/description',
    'secret_value',
  ],
  [
    'a GitHub token in a setting',
    with_((d) => (d.nodes[1]!.settings = { header: fake.github() })),
    '/nodes/1/settings/header',
    'secret_value',
  ],
  [
    'a value under a secret-sounding key',
    with_((d) => (d.nodes[1]!.settings = { apiKey: 'hunter2' })),
    '/nodes/1/settings/apiKey',
    'secret_value',
  ],
  [
    'a nested password',
    with_((d) => (d.nodes[1]!.settings = { db: { password: 'correct horse' } })),
    '/nodes/1/settings/db/password',
    'secret_value',
  ],
  [
    'an AWS key id in a condition',
    with_((d) => (d.edges[3]!.when = { kind: 'contains', text: fake.aws() })),
    '/edges/3/when/text',
    'secret_value',
  ],
  [
    'a JWT in a route description',
    with_((d) => ((d.nodes[1]!.routes as { description?: string }[])[0]!.description = fake.jwt())),
    '/nodes/1/routes/0/description',
    'secret_value',
  ],
  [
    'a private key',
    with_((d) => (d.nodes[0]!.instructions = fake.privateKey())),
    '/nodes/0/instructions',
    'secret_value',
  ],
  [
    'a bearer credential',
    with_((d) => (d.nodes[0]!.instructions = `send ${fake.bearer()}`)),
    '/nodes/0/instructions',
    'secret_value',
  ],
  ['a random token', with_((d) => (d.title = fake.random())), '/title', 'secret_value'],
  [
    'an assignment',
    with_((d) => (d.nodes[0]!.instructions = 'password=letmein-please')),
    '/nodes/0/instructions',
    'secret_value',
  ],
  [
    'a malformed secret reference',
    with_((d) => (d.nodes[1]!.settings = { auth: { $secret: 'X', more: 1 } })),
    '/nodes/1/settings/auth',
    'type',
  ],
]
