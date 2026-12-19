// A small, fake backup of everything a backup holds: the base of the new-format fixtures and of the
// damaged archives (src/backup-cases.ts). Fixed ids, times, salt and IV, so that the archives made
// from it do not change from run to run.
import type { IBackupContent, IBackupFile, IKeysPlain, JsonObject } from '../reference/backup.ts'

export const SAMPLE_ID = '5b0b6f1e-4f0e-4a4c-9a31-2f3c8e1d7a10'
export const SAMPLE_CREATED = '2026-12-01T10:00:00.000Z'
export const SAMPLE_PASSPHRASE = 'fake passphrase for tests only'
// The salt and the IV of the fixtures (a person's backup draws its own: `sealKeys` never takes them).
export const SAMPLE_SEAL = {
  salt: Uint8Array.from({ length: 16 }, (_, i) => i + 1),
  iv: Uint8Array.from({ length: 12 }, (_, i) => 101 + i),
}
export const SAMPLE_APP_VERSION = 'fixture'

const bytes = (s: string): Uint8Array => new TextEncoder().encode(s)

export const SAMPLE_KEYS: IKeysPlain = {
  providers: { anthropic: { apiKey: 'FAKE-anthropic-key-not-real-0001' } },
  mcpHeaders: { maps: { 'X-Api-Key': 'FAKE-maps-key-not-real-0002' } },
}

// What the app's own settings and model choice look like is the app's business: here, small
// documents of the two apps' kinds.
const settingsOf = (app: string): { app: string; data: JsonObject } => ({
  app,
  data:
    app === 'web'
      ? { v: 5, language: 'de', approvalMode: 'ask-all', skillsOff: ['notes-helper'] }
      : { v: 2, set: { lang: 'de', approvalMode: 'ask-all', thinking: 'high' } },
})
const modelsOf = (app: string): { app: string; data: JsonObject[] } => ({
  app,
  data:
    app === 'web'
      ? [{ provider: 'anthropic', overrides: { smart: 'model-fake-1' } }]
      : [{ id: 'own-server', ownServerUrl: 'https://llm.example.test/v1' }],
})

export const sampleFiles = (): Omit<IBackupFile, 'n' | 'size'>[] => [
  {
    path: '/notes/lisbon.md',
    mimeType: 'text/markdown',
    text: true,
    updatedAt: 1796119190000,
    bytes: bytes('# Lisbon\n\nAlfama, Belém.\n'),
  },
  {
    path: '/media/dot.png',
    mimeType: 'image/png',
    text: false,
    updatedAt: 1796119191000,
    bytes: Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff]),
  },
  {
    path: '/notes/café.md',
    mimeType: 'text/markdown',
    text: true,
    updatedAt: 1796119192000,
    bytes: bytes('Un café, s’il vous plaît.\n'),
  },
]

export const sampleContent = (app: 'web' | 'flutter', withKeys = false): IBackupContent => ({
  chats: [
    {
      id: 'chat-0001',
      title: 'Trip to Lisbon',
      createdAt: 1796032800000,
      contentAt: 1796115600000,
      usage: { inputTokens: 120, outputTokens: 30, totalTokens: 150 },
      messages: [
        { id: 'm1', role: 'user', content: 'Plan two days in Lisbon.', startedAt: 1796115500000 },
        {
          id: 'm2',
          role: 'assistant',
          content: 'Day one: Alfama. Day two: Belém.',
          usage: { inputTokens: 120, outputTokens: 30, totalTokens: 150 },
          durationMs: 4200,
          skills: ['trip-planner'],
        },
      ],
    },
    {
      id: 'chat-0002',
      title: 'A picture',
      createdAt: 1796112000000,
      contentAt: 1796112200000,
      source: 'https://agent.example.test',
      messages: [
        {
          id: 'm1',
          role: 'user',
          content: 'What is in this picture?',
          attachments: [
            {
              name: 'dot.png',
              mediaType: 'image/png',
              dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
              size: 8,
            },
          ],
        },
        { id: 'm2', role: 'assistant', content: 'One dot.' },
      ],
    },
  ],
  settings: settingsOf(app),
  models: modelsOf(app),
  skills: [
    {
      name: 'trip-planner',
      description: 'Plans a trip day by day.',
      content: 'Ask for the dates first, then plan each day.',
      files: [{ path: 'notes/cities.md', content: '# Cities\n\nLisbon, Porto.' }],
    },
    { name: 'precise-answers', description: 'Mine.', content: 'Be precise.', files: [] },
  ],
  mcp: [
    {
      name: 'maps',
      url: 'https://maps.example.test/mcp',
      auth: 'headers',
      headerNames: ['X-Api-Key'],
      enabled: true,
      skills: true,
      apps: true,
      toolPermissions: { maps__show: 'allow', maps__delete_all: 'deny' },
    },
    {
      name: 'docs',
      url: 'https://docs.example.test/mcp',
      auth: 'oauth',
      headerNames: [],
      enabled: false,
      toolPermissions: {},
    },
  ],
  facts: [
    { id: 'f0001', text: 'Prefers trains to planes.', at: 1796119150000, by: 'assistant' },
    {
      id: 'f0002',
      text: 'Works on a travel blog.',
      at: 1796119160000,
      edited: 1796119170000,
      by: 'person',
    },
  ],
  lessons: [
    {
      name: 'csv-dates',
      description: 'When a CSV has dates in two formats.',
      content: 'Read the dates as text first, then parse each format apart before comparing them.',
      origin: { kind: 'learned', at: 1796119180000, revision: 2, runId: 'run-fake-1' },
    },
  ],
  files: sampleFiles(),
  ...(withKeys
    ? {
        keys: {
          plain: SAMPLE_KEYS,
          passphrase: SAMPLE_PASSPHRASE,
        },
      }
    : {}),
})
