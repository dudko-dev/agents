// Writes backups of the WEB app (apps/app) for the Flutter app's restore tests
// (test/web_backup_test.dart): made by the web app's OWN writer (`src/backup/write.ts`'
// `makeBackup`, its ZIP writer and its key encryption `keys.ts`), on a fake world - every key, header
// value and note here is obviously fake. The web app's random (the backup's id, the key's salt and
// IV) is seeded, so a run writes the same entries.
//
// - test/fixtures/web_backup/v3.zip       - every part, no passphrase;
// - test/fixtures/web_backup/v3_keys.zip  - every part and the keys under PASSPHRASE;
// - test/fixtures/web_backup/v2.zip       - a version-2 file (no lessons; settings of version 4);
// - test/fixtures/web_backup/v1.zip       - a version-1 file (no notes; settings of version 3,
//   the roles in models.json);
// - test/fixtures/web_backup/damaged.zip  - a manifest that says three chats over two;
// - test/fixtures/web_backup/newer.zip    - a version-4 manifest over a version-3 file (newer than
//   the app of its time: version 4 is read now);
// - test/fixtures/web_backup/v3_choice.zip - v3_keys with a choice of which of one server's models
//   are used (the web app's `ServerEntry.models`);
// - test/fixtures/web_backup/v3_all.zip    - v3_keys with EVERY setting of the web app changed
//   (`apps/app/tests/helpers/every-setting.ts`), for the guard of what comes back here;
// - test/fixtures/web_backup/v4_sites.zip  - v3_keys with a site that has a header of its own, its
//   value under the passphrase: what makes the web app write version 4;
// - test/fixtures/web_backup/newer5.zip    - a version-5 manifest.
//
// The protocol package (`packages/agent-protocol/storage/fixtures/backup/old/`) holds these files
// (all but v3_choice.zip) byte for byte, as what the web app of their time wrote: what it writes
// more now goes into a NEW file here, made after the others (the seeded random is one sequence).
//
// The older files are the v3 file with its manifest, settings and entries as the web app's older
// writers made them (the web app writes only its newest version). Every file but the damaged and
// the newer one is read back by the WEB app's own reader (`openBackup`) here, every part whole -
// a fixture the web app would not read is never written.
//
// `--check` fails when a file's ENTRIES differ from what this writes (the ZIP's compressed bytes
// may differ between zlib builds; the entries may not).
//
//   node --experimental-strip-types apps/app-flutter/tool/gen_web_backups.mjs [--check]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const CHECK = process.argv.includes('--check')
const here = dirname(fileURLToPath(import.meta.url))
const app = join(here, '..', '..', 'app', 'src')
const out = join(here, '..', 'test', 'fixtures', 'web_backup')
const load = (p) => import(pathToFileURL(join(app, p)).href)

export const PASSPHRASE = 'fake passphrase for tests only'

// The web app's random, seeded (xorshift32): the same id, salt and IV every run.
let seed = 0x2545f491
const next = () => {
  seed ^= seed << 13
  seed >>>= 0
  seed ^= seed >>> 17
  seed ^= seed << 5
  seed >>>= 0
  return seed
}
const crypto = globalThis.crypto
crypto.getRandomValues = (array) => {
  const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength)
  for (let i = 0; i < bytes.length; i++) bytes[i] = next() & 0xff
  return array
}
crypto.randomUUID = () => {
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

const { makeBackup } = await load('backup/write.ts')
const { openBackup, checkKeys } = await load('backup/read.ts')
const { decryptKeys } = await load('backup/keys.ts')
const { createZip } = await load('files/zip.ts')
const { readZip } = await load('files/unzip.ts')

const NOW = new Date(Date.UTC(2026, 11, 1, 10, 0, 0))
const T = NOW.getTime()
const usage = { inputTokens: 120, outputTokens: 30, totalTokens: 150 }
const enc = (s) => new TextEncoder().encode(s)

const chats = [
  {
    id: 'chat-web-0001',
    title: 'Trip to Lisbon',
    createdAt: T - 86_400_000,
    updatedAt: T - 3_600_000,
    totalUsage: usage,
    messages: [
      { id: 'm1', role: 'user', content: 'Plan two days in Lisbon.', pending: false, startedAt: T - 3_700_000 },
      {
        id: 'm2',
        role: 'assistant',
        content: 'Day one: Alfama. Day two: Belém.',
        pending: false,
        reasoning: 'Short trip, two areas.',
        usage,
        durationMs: 4200,
        skills: ['trip-planner'],
        // What this app does not draw: the web's MCP App views, its media list and transcripts.
        apps: [
          {
            id: 'app-1',
            server: 'mcp-rec-0001',
            tool: 'maps',
            toolName: 'maps__show',
            resourceUri: 'ui://maps/view',
            input: { city: 'Lisbon' },
          },
        ],
        media: [{ kind: 'image', path: '/media/lisbon.png', mediaType: 'image/png', bytes: 10, model: 'fake' }],
        transcripts: [{ source: 'attachment', name: 'a.wav', text: 'hello', model: 'fake' }],
      },
    ],
  },
  {
    id: '6f1c2b0e-0000-4000-8000-000000000002',
    title: 'A picture',
    createdAt: T - 7_200_000,
    updatedAt: T - 7_000_000,
    messages: [
      {
        id: 'm1',
        role: 'user',
        content: 'What is in this picture?',
        pending: false,
        attachments: [
          {
            name: 'dot.png',
            mediaType: 'image/png',
            dataUrl:
              'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
            size: 70,
          },
        ],
      },
      { id: 'm2', role: 'assistant', content: 'One dot.', pending: false },
    ],
  },
]

const settingsV5 = {
  v: 5,
  language: 'de',
  roles: {
    chat: 'anthropic',
    image: 'openai',
    search: 'google',
    transcription: 'openai',
    speech: 'google',
    embeddings: 'openai',
  },
  approvalMode: 'ask-all',
  imageGeneration: true,
  imageEngine: 'provider',
  chatModel: { provider: 'anthropic', id: 'claude-sonnet-fake-1' },
  pinnedModels: [{ provider: 'openai', id: 'gpt-fake-1' }],
  recentModels: [],
  roleModels: {
    smart: { provider: 'anthropic', id: 'claude-opus-fake-1' },
    medium: { provider: 'google', id: 'gemini-flash-fake-1' },
    cheap: { provider: 'local:srv00001', id: 'llama-fake-8b' },
  },
  autoAcross: true,
  servers: [
    { id: 'srv00001', name: 'Home' },
    { id: 'srv00002', name: 'Office' },
  ],
  skillsOff: ['notes-helper'],
  pictures: 'generate',
  webSearch: true,
  searchModel: { provider: 'google', id: 'gemini-search-fake-1' },
  dictation: true,
  dictationEngine: 'browser',
  voiceMessages: false,
  transcriptionModel: { provider: 'openai', id: 'whisper-fake-1' },
  sttEngine: 'provider',
  readAloud: true,
  readAloudEngine: 'provider',
  speechModel: { provider: 'google', id: 'tts-fake-1' },
  speechVoice: 'Kore',
  memory: true,
  subagents: false,
  localSearch: true,
  runJs: false,
  runSql: true,
  workspace: true,
  semanticSearch: true,
  semanticEngine: 'provider',
  embeddingModel: { provider: 'openai', id: 'embed-fake-1' },
  appearance: 'paper',
  thinking: 'high',
  agentPrefs: { maxIterations: 9, maxToolCalls: 40 },
  modelTuning: {},
}

const models = [
  { provider: 'anthropic', overrides: { smart: 'claude-opus-fake-1' } },
  { provider: 'openai', overrides: {}, imageModel: 'gpt-image-fake-1' },
]

const skills = [
  {
    name: 'trip-planner',
    description: 'Plans a trip\n  day by day.',
    content: 'Ask for the dates first, then plan each day.',
    files: [{ path: 'notes/cities.md', content: '# Cities\n\nLisbon, Porto.' }],
  },
  {
    name: 'notes-helper',
    description: 'Keeps notes tidy.',
    content: 'Write short notes.',
    files: [],
  },
  // A name that is a built-in skill of the Flutter app: left out there.
  { name: 'precise-answers', description: 'Mine.', content: 'Be precise.', files: [] },
]

const mcp = [
  {
    id: 'mcp-rec-0001',
    name: 'maps',
    url: 'https://maps.example.test/mcp',
    auth: 'headers',
    headerNames: ['X-Api-Key'],
    enabled: true,
    skills: true,
    apps: true,
    toolPermissions: { show: 'allow', delete_all: 'deny' },
  },
  {
    id: 'mcp-rec-0002',
    name: 'docs',
    url: 'https://docs.example.test/mcp',
    auth: 'oauth',
    headerNames: [],
    enabled: false,
    skills: false,
    apps: false,
    toolPermissions: {},
  },
]

const facts = [
  { id: 'fweb00001', text: 'Prefers trains to planes.', at: T - 50_000, by: 'assistant' },
  { id: 'fweb00002', text: 'Works on a travel blog.', at: T - 40_000, edited: T - 30_000, by: 'person' },
]

const lessons = [
  {
    name: 'csv-dates',
    description: 'When a CSV has dates in two formats.',
    content: 'Read the dates as text first, then parse each format apart before comparing them.',
    origin: { kind: 'learned', at: T - 20_000, revision: 2, runId: 'run-fake-1' },
  },
]

const files = [
  { path: '/notes/lisbon.md', mimeType: 'text/markdown', updatedAt: T - 10_000, text: '# Lisbon\n\nTrams.' },
  { path: '/media/dot.png', mimeType: 'image/png', updatedAt: T - 9_000, bin: [0x89, 0x50, 0x4e, 0x47, 1, 2, 3] },
]

const keys = {
  providers: {
    anthropic: { apiKey: 'FAKE-anthropic-key-not-real-0001' },
    openrouter: { apiKey: 'FAKE-openrouter-key-not-real-0002' },
    qwen: { apiKey: 'FAKE-qwen-key-not-real-0003', region: 'cn' },
    'local:srv00001': {
      baseUrl: 'https://llm.example.test/v1',
      apiKey: 'FAKE-server-key-not-real-0004',
      tools: 'native',
      images: 'no',
      imageEdits: 'no',
    },
    'local:srv00002': { baseUrl: 'http://localhost:11434/v1', tools: 'prompted', images: 'no', imageEdits: 'no' },
    webllm: {},
  },
  mcpHeaders: { 'mcp-rec-0001': { 'X-Api-Key': 'FAKE-header-value-not-real-0005' } },
}

const source = (over = {}) => ({
  chats: async () => chats,
  settings: () => settingsV5,
  models: async () => models,
  skills: async () => skills,
  mcp: () => mcp,
  facts: async () => facts,
  lessons: async () => lessons,
  files: {
    list: async () =>
      files.map((f) => ({
        path: f.path,
        size: f.text ? enc(f.text).length : f.bin.length,
        mimeType: f.mimeType,
        updatedAt: f.updatedAt,
      })),
    read: async (path) => {
      const f = files.find((x) => x.path === path)
      return f.text ? { bytes: enc(f.text), text: true } : { bytes: new Uint8Array(f.bin), text: false }
    },
  },
  keys: async () => keys,
  ...over,
})

const bytesOf = async (parts) => new Uint8Array(await new Blob(parts).arrayBuffer())
const made = async (passphrase, over) =>
  bytesOf(
    (
      await makeBackup(source(over), {
        includeFiles: true,
        appVersion: 'fixture',
        now: NOW,
        ...(passphrase ? { passphrase } : {}),
      })
    ).parts,
  )

const LOOSE = {
  maxArchiveBytes: 1e9,
  maxEntries: 70_000,
  maxFileBytes: 1e9,
  maxTotalBytes: 1e9,
  maxRatio: 1e9,
  ratioFloorBytes: 1e9,
}
const entriesOf = async (archive) =>
  new Map((await readZip(archive, { limits: LOOSE })).map((f) => [f.name, f.bytes]))
const json = (bytes) => JSON.parse(new TextDecoder().decode(bytes))
const jsonBytes = (v) => enc(JSON.stringify(v))

/** The archive's entries, edited, written again by the web app's ZIP writer. */
const alter = async (archive, edit) => {
  const entries = await entriesOf(archive)
  edit(entries)
  const zip = await createZip(
    [...entries].map(([path, bytes]) => ({ path, bytes, modified: NOW })),
    {},
  )
  return bytesOf(zip.parts)
}
const manifestEdit = (entries, edit) => {
  const m = json(entries.get('manifest.json'))
  edit(m)
  entries.set('manifest.json', jsonBytes(m))
}

const v3 = await made()
const v3keys = await made(PASSPHRASE)

// Version 2: no lessons; settings of version 4 (`local` was the one server).
const v2 = await alter(v3, (e) => {
  e.delete('lessons.json')
  const { servers: _s, ...rest } = settingsV5
  e.set(
    'settings.json',
    jsonBytes({
      ...rest,
      v: 4,
      roles: { ...settingsV5.roles, chat: 'local' },
      roleModels: { smart: { provider: 'openai', id: 'gpt-fake-1' }, cheap: { provider: 'local', id: 'llama-fake-8b' } },
    }),
  )
  manifestEdit(e, (m) => {
    m.version = 2
    m.app.settings = 4
    delete m.contents.lessons
  })
})

// Version 1: no notes; settings of version 3 (one model per provider, the roles in models.json).
const v1 = await alter(v3, (e) => {
  e.delete('lessons.json')
  e.delete('memory.json')
  e.set(
    'settings.json',
    jsonBytes({
      v: 3,
      language: 'fr',
      roles: { chat: 'openai' },
      approvalMode: 'ask-writes',
      imageGeneration: false,
      chatModel: { openai: 'gpt-fake-1', google: 'gemini-fake-1' },
      skillsOff: [],
    }),
  )
  e.set(
    'models.json',
    jsonBytes([{ provider: 'openai', overrides: { smart: 'gpt-fake-1', medium: 'gpt-fake-mini' } }]),
  )
  manifestEdit(e, (m) => {
    m.version = 1
    m.app.settings = 3
    m.contents.models = 1
    delete m.contents.facts
    delete m.contents.lessons
  })
})

const damaged = await alter(v3, (e) => manifestEdit(e, (m) => (m.contents.chats = 3)))
const newer = await alter(v3, (e) => manifestEdit(e, (m) => (m.version = 4)))

// Last, so that the random the files above take stays theirs.
const choice = { use: 'selected', groups: ['openai'], models: ['together/model-7'], except: [] }
const v3choice = await made(PASSPHRASE, {
  settings: () => ({
    ...settingsV5,
    servers: settingsV5.servers.map((s) => (s.id === 'srv00001' ? { ...s, models: choice } : s)),
  }),
})

const { EVERY_SETTING } = await load('../tests/helpers/every-setting.ts')
const v3all = await made(PASSPHRASE, { settings: () => EVERY_SETTING })

const siteKeys = [
  { host: 'api.example.test', headers: ['Authorization'], bearer: true, write: true },
]
const siteHeaders = {
  'api.example.test': { Authorization: 'Bearer FAKE-site-token-not-real-0006' },
}
const v4sites = await made(PASSPHRASE, {
  settings: () => ({ ...settingsV5, siteKeys }),
  keys: async () => ({ ...keys, siteHeaders }),
})
const newer5 = await alter(v3, (e) => manifestEdit(e, (m) => (m.version = 5)))

const fixtures = {
  'v3.zip': v3,
  'v3_keys.zip': v3keys,
  'v2.zip': v2,
  'v1.zip': v1,
  'damaged.zip': damaged,
  'newer.zip': newer,
  'v3_choice.zip': v3choice,
  'v3_all.zip': v3all,
  'v4_sites.zip': v4sites,
  'newer5.zip': newer5,
}

// The web app reads its own: every part whole (the damaged and the newer files it refuses).
const BUILTIN = ['run-js', 'sql', 'files']
const READ = ['v3.zip', 'v3_keys.zip', 'v2.zip', 'v1.zip', 'newer.zip']
for (const name of [...READ, 'v3_choice.zip', 'v3_all.zip', 'v4_sites.zip']) {
  const opened = await openBackup(fixtures[name], { builtinSkills: BUILTIN })
  for (const part of ['chats', 'settings', 'models', 'skills', 'mcp', 'facts', 'lessons', 'files', 'keys']) {
    if (opened[part] && !opened[part].ok) throw new Error(`${name}: the web app refuses its ${part}`)
  }
}
// And the keys, with the passphrase, by its own rules.
for (const name of ['v3_keys.zip', 'v3_choice.zip', 'v3_all.zip', 'v4_sites.zip']) {
  const opened = await openBackup(fixtures[name], { builtinSkills: BUILTIN })
  const plain = await decryptKeys(opened.keys.value, PASSPHRASE, opened.manifest.id)
  checkKeys(plain, opened.mcp.value, opened.settings.value.siteKeys)
  const version = name === 'v4_sites.zip' ? 4 : 3
  if (opened.manifest.version !== version) throw new Error(`${name}: version ${opened.manifest.version}`)
}
for (const [name, code] of [['damaged.zip', 'damaged'], ['newer5.zip', 'newer']]) {
  const refused = await openBackup(fixtures[name], { builtinSkills: BUILTIN }).then(
    () => undefined,
    (err) => err.code,
  )
  if (refused !== code) throw new Error(`${name}: the web app says ${refused}, not ${code}`)
}

const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i])
let stale = 0
if (!CHECK) mkdirSync(out, { recursive: true })
for (const [name, bytes] of Object.entries(fixtures)) {
  const path = join(out, name)
  if (!CHECK) {
    writeFileSync(path, bytes)
    continue
  }
  if (!existsSync(path)) {
    console.error(`missing: ${path}`)
    stale++
    continue
  }
  const want = await entriesOf(bytes)
  const have = await entriesOf(new Uint8Array(readFileSync(path)))
  const ok =
    want.size === have.size && [...want].every(([k, v]) => have.has(k) && same([...v], [...have.get(k)]))
  if (!ok) {
    console.error(`stale: ${path}`)
    stale++
  }
}
if (stale) {
  console.error('run: node --experimental-strip-types apps/app-flutter/tool/gen_web_backups.mjs')
  process.exit(1)
}
console.log(CHECK ? 'web backups: up to date' : `web backups: written to ${out}`)
