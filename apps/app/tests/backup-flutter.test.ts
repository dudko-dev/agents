import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import {
  FLUTTER_BACKUP_FORMAT,
  checkFlutterKeys,
  checkFlutterManifest,
  flutterNotes,
  flutterSettings,
  type FlutterNotes,
} from '../src/backup/flutter.ts'
import { ENTRY } from '../src/backup/format.ts'
import { KeysError, decryptKeys, encryptKeys, parseKeysEnvelope } from '../src/backup/keys.ts'
import { backupFiles, checkSettings, openBackup, type OpenedBackup } from '../src/backup/read.ts'
import { restoreBackup, type RestoreChoice } from '../src/backup/restore.ts'
import type { McpServerRecord } from '../src/mcp/servers.ts'
import { BackupError } from '../src/backup/write.ts'
import { World, alter, asJson, jsonBytes } from './helpers/backup.ts'

/**
 * A backup made by the FLUTTER app (`apps/app-flutter`), restored here. The fixtures are real
 * Flutter backups, written by the Flutter app's own writer with fake values
 * (`apps/app-flutter/test/flutter_backup_fixtures_test.dart`; `FLUTTER_BACKUP_FIXTURES=write`
 * makes them again, and that test fails when they are stale). Every key in them is a fake
 * (`FAKE-…-not-real-0001`).
 */
const FIXTURES = new URL('./fixtures/flutter-backup/', import.meta.url)
const fixture = (name: string) => new Uint8Array(readFileSync(new URL(name, FIXTURES)))
/** The Flutter fixture test's passphrase (a fake, for tests only). */
const PASS = 'fake passphrase for tests only'
/** This app's built-in skills, by the names their SKILL.md files give. */
const BUILTIN = ['computing-with-run-js', 'computing-with-sql', 'working-with-files-and-documents']
const open = (archive: Uint8Array) => openBackup(archive, { builtinSkills: BUILTIN })

const ALL: RestoreChoice = {
  chats: true,
  settings: true,
  models: true,
  skills: true,
  mcp: true,
  facts: true,
  lessons: true,
  files: true,
  replaceSkills: false,
}

/** The fixture with one entry changed (its JSON edited), or removed with `undefined`. */
const edited = async (name: string, entry: string, edit: (value: any) => unknown) =>
  alter(fixture(name), (entries) => {
    const next = edit(asJson(entries.get(entry)))
    if (next === undefined) entries.delete(entry)
    else entries.set(entry, jsonBytes(next))
  })

const refused = async (archive: Uint8Array, code: BackupError['code']) =>
  assert.rejects(open(archive), (err: unknown) => err instanceof BackupError && err.code === code)

const servers = (opened: OpenedBackup): McpServerRecord[] =>
  opened.mcp?.ok ? opened.mcp.value : []

/** A notes record as `flutterSettings` / `flutterMcp` leave it for the fixture. */
const fixtureNotes = (): FlutterNotes => ({
  ...flutterNotes(),
  leftOut: {},
  ownServerUrl: 'https://llm.example.test/v1',
  serverIds: { maps: 'flutter-mcp-1', docs: 'flutter-mcp-2' },
  sseServers: new Set(),
})
/** The same, for a backup whose model choice is a cloud provider (no server of the person's). */
const cloudNotes = (): FlutterNotes => ({ ...fixtureNotes(), ownServerUrl: undefined })
const MAPS: McpServerRecord = {
  id: 'flutter-mcp-1',
  name: 'maps',
  url: 'https://maps.example.test/mcp',
  auth: 'headers',
  headerNames: ['X-Api-Key'],
  enabled: true,
  skills: true,
  apps: true,
  toolPermissions: {},
}
const DOCS: McpServerRecord = {
  ...MAPS,
  id: 'flutter-mcp-2',
  name: 'docs',
  url: 'https://docs.example.test/mcp',
  auth: 'oauth',
  headerNames: [],
}
const KEY = (n: string) => `FAKE-${n}-key-not-real-0001`
const provider = (ref: string, provider: string, origin: string, key = KEY(ref)) => ({
  [ref]: { provider, origin, key },
})
const keysOf = (providers: Record<string, Record<string, string>>, mcpHeaders = {}) => ({
  providers,
  mcpHeaders,
})
const damaged = (fn: () => unknown) =>
  assert.throws(fn, (err: unknown) => err instanceof KeysError && err.code === 'damaged')

describe('a backup of the Flutter app', () => {
  test('the built-in skills named here are this app’s', () => {
    for (const dir of ['run-js', 'sql', 'files']) {
      const text = readFileSync(new URL(`../src/skills/${dir}/SKILL.md`, import.meta.url), 'utf8')
      const name = /^name:\s*(.+)$/m.exec(text)?.[1]?.trim()
      assert.ok(name && BUILTIN.includes(name), `${dir}: ${name}`)
    }
  })

  test('opens: every part mapped to this app’s shape and checked by this app’s checks', async () => {
    const opened = await open(fixture('v1.zip'))
    assert.equal(opened.manifest.format, 'agent.dudko.dev/app-backup')
    assert.equal(opened.manifest.app.version, 'flutter')
    for (const part of [
      'chats',
      'settings',
      'models',
      'skills',
      'mcp',
      'facts',
      'lessons',
      'files',
    ])
      assert.equal(opened[part as 'chats']?.ok, true, part)
    assert.equal(opened.keys, undefined, 'no keys without a passphrase')
    assert.deepEqual(opened.flutter?.leftOut, {
      chatSource: 1,
      skillBuiltin: 1,
      server: 1,
      settings: 1,
      sse: 1,
    })
  })

  test('chats: this app’s fields kept, the agent server’s session dropped', async () => {
    const opened = await open(fixture('v1.zip'))
    assert.ok(opened.chats?.ok)
    const [trip, remote] = opened.chats.value
    assert.equal(trip.title, 'Trip to Lisbon')
    assert.equal((trip.messages as unknown[]).length, 2)
    assert.equal(remote.id, 'chat-flutter-0002')
    assert.equal('source' in remote, false)
  })

  test('settings: the reverse of the Flutter app’s mapping of this app’s', async () => {
    const opened = await open(fixture('v1.zip'))
    assert.ok(opened.settings?.ok)
    const s = opened.settings.value
    assert.equal(s.language, 'de')
    assert.equal(s.approvalMode, 'ask-all')
    assert.equal(s.thinking, 'high')
    assert.equal(s.subagents, false, 'helpers')
    assert.equal(s.memory, true, 'learning')
    assert.equal(s.runSql, false)
    assert.equal(s.pictures, 'generate')
    assert.equal(s.webSearch, true)
    assert.deepEqual(s.searchModel, { provider: 'anthropic', id: 'claude-search-fake-1' })
    assert.deepEqual(s.transcriptionModel, { provider: 'openai', id: 'whisper-fake-1' })
    assert.deepEqual(s.speechModel, { provider: 'openai', id: 'tts-fake-1' })
    assert.equal(s.speechVoice, 'alloy')
    assert.equal(s.dictationEngine, 'browser', 'the platform’s recognition is the browser’s here')
    assert.equal(s.readAloudEngine, 'device')
    assert.equal(s.semanticSearch, true)
    assert.deepEqual(s.embeddingModel, { provider: 'google', id: 'embedding-fake-1' })
    assert.deepEqual(s.roles, {
      chat: 'local:flutter',
      search: 'anthropic',
      transcription: 'openai',
      speech: 'openai',
      image: 'openai',
      embeddings: 'google',
    })
    assert.deepEqual(s.servers, [{ id: 'flutter', name: 'llm.example.test' }])
    assert.equal(s.appearance, 'paper')
    assert.deepEqual(s.agentPrefs, { maxIterations: 9, maxToolCalls: 40 })
    // `computing-with-sql` is left out (a built-in's name): off there, never off here.
    assert.deepEqual(s.skillsOff, ['notes-helper'])
    assert.ok(opened.models?.ok)
    assert.deepEqual(opened.models.value, [
      { provider: 'openai', overrides: {}, imageModel: 'gpt-image-fake-1' },
    ])
  })

  test('thinking: the Flutter `off` is the provider’s default, its `none` is off here', () => {
    const at = (thinking?: string) =>
      flutterSettings({ v: 2, set: thinking ? { thinking } : {} }, [], [], flutterNotes())?.thinking
    assert.equal(at(), undefined)
    assert.equal(at('off'), undefined)
    assert.equal(at('none'), 'off')
    assert.equal(at('low'), 'low')
  })

  test('the look: each of the Flutter app’s four is this app’s, another is said', () => {
    const look = (preset: string, skin: string, theme: string) => {
      const notes = flutterNotes()
      const out = flutterSettings({ v: 2, set: { preset, skin, theme } }, [], [], notes)
      return [out?.appearance, notes.leftOut.look]
    }
    assert.deepEqual(look('default', 'default', 'dark'), ['standard', undefined])
    assert.deepEqual(look('default', 'glass', 'dark'), ['glass', undefined])
    assert.deepEqual(look('paper', 'default', 'light'), ['paper', undefined])
    assert.deepEqual(look('contrast', 'default', 'light'), ['contrast', undefined])
    assert.deepEqual(look('paper', 'glass', 'dark'), [undefined, 1])
  })

  test('the model choice: a cloud provider is the chat’s, the device and the agent server are said', () => {
    const chat = (id: string, extra: Record<string, string> = {}) => {
      const notes = flutterNotes()
      const out = flutterSettings({ v: 2, set: {} }, [{ id, ...extra }], [], notes)
      return [(out?.roles as Record<string, string>).chat, notes.leftOut]
    }
    assert.deepEqual(chat('anthropic'), ['anthropic', { settings: 1 }])
    assert.deepEqual(chat('device'), [undefined, { deviceChat: 1, settings: 1 }])
    assert.deepEqual(chat('backend', { backend: 'https://agent.example.test' }), [
      undefined,
      { backend: 1, settings: 1 },
    ])
  })

  test('the role choices: those of a provider that is here', () => {
    const modelRoles = {
      roles: {
        smart: { provider: 'anthropic', id: 'a-large-one' },
        medium: { provider: 'local:gone', id: 'x' },
        cheap: { provider: 'google', id: 5 },
      },
      across: false,
      chat: { provider: 'google', id: 'a-small-one' },
    }
    const out = flutterSettings({ v: 2, set: { modelRoles } }, [], [], flutterNotes())
    assert.deepEqual(out?.roleModels, { smart: { provider: 'anthropic', id: 'a-large-one' } })
    assert.equal(out?.autoAcross, false)
    assert.deepEqual(out?.chatModel, { provider: 'google', id: 'a-small-one' })
    assert.ok(checkSettings(out).ok)
    // An earlier version's backup has none, and a record of another shape is none.
    for (const set of [{}, { modelRoles: 'x' }, { modelRoles: { chat: [] } }]) {
      const none = flutterSettings({ v: 2, set }, [], [], flutterNotes())
      assert.equal(none?.roleModels, undefined)
      assert.equal(none?.chatModel, undefined)
    }
  })

  test('skills: one named as a built-in skill here is left out, the rest kept', async () => {
    const opened = await open(fixture('v1.zip'))
    assert.ok(opened.skills?.ok)
    assert.deepEqual(
      opened.skills.value.map((s) => s.name),
      ['trip-planner', 'notes-helper'],
    )
    assert.equal(opened.manifest.contents.skills, 2)
  })

  test('MCP: a tool’s rule by its own name, an SSE server left out, ids made here', async () => {
    const opened = await open(fixture('v1.zip'))
    assert.ok(opened.mcp?.ok)
    assert.deepEqual(opened.mcp.value, [
      { ...MAPS, toolPermissions: { show: 'allow', delete_all: 'deny' } },
      { ...DOCS, enabled: false, skills: false, apps: false },
    ])
    assert.deepEqual(opened.flutter?.serverIds, { maps: 'flutter-mcp-1', docs: 'flutter-mcp-2' })
  })

  test('notes, lessons and files as they are; each file checked as it is unpacked', async () => {
    const opened = await open(fixture('v1.zip'))
    assert.ok(opened.facts?.ok && opened.lessons?.ok && opened.files?.ok)
    assert.deepEqual(
      opened.facts.value.map((f) => f.text),
      ['Prefers trains to planes.', 'Works in Lisbon.'],
    )
    assert.equal(opened.lessons.value[0].name, 'csv-dates')
    const files: string[] = []
    for await (const { info, bytes } of backupFiles(opened))
      files.push(`${info.path}:${bytes.length}`)
    assert.deepEqual(files, ['/notes/lisbon.md:19', '/media/dot.png:8'])
  })

  test('the keys: the passphrase opens them, bound to the Flutter format and the backup', async () => {
    const opened = await open(fixture('v1_keys.zip'))
    assert.ok(opened.keys?.ok && opened.flutter)
    const { value } = opened.keys
    const plain = await decryptKeys(value, PASS, opened.manifest.id, FLUTTER_BACKUP_FORMAT)
    const { keys, leftOut } = checkFlutterKeys(plain, servers(opened), opened.flutter)
    assert.deepEqual(keys.providers, {
      google: { apiKey: KEY('google') },
      openrouter: { apiKey: KEY('openrouter') },
      qwen: { apiKey: KEY('qwen'), region: 'cn' },
      'local:flutter': {
        baseUrl: 'https://llm.example.test/v1',
        apiKey: 'FAKE-server-key-not-real-0001',
        tools: 'prompted',
        images: 'no',
        imageEdits: 'no',
      },
    })
    assert.deepEqual(keys.mcpHeaders, {
      'flutter-mcp-1': { 'X-Api-Key': 'FAKE-maps-header-not-real-0001' },
    })
    assert.equal(leftOut, 1, 'the agent server’s key: no provider here')
  })

  test('restored into an empty app: everything mapped, with the keys', async () => {
    const opened = await open(fixture('v1_keys.zip'))
    assert.ok(opened.keys?.ok && opened.flutter)
    const plain = await decryptKeys(
      opened.keys.value,
      PASS,
      opened.manifest.id,
      FLUTTER_BACKUP_FORMAT,
    )
    const { keys } = checkFlutterKeys(plain, servers(opened), opened.flutter)
    const world = new World()
    const result = await restoreBackup(opened, { ...ALL, keys }, world.target())
    assert.equal(result.keys?.ok, true)
    assert.deepEqual([...world.chats.keys()].sort(), ['chat-flutter-0001', 'chat-flutter-0002'])
    assert.deepEqual([...world.skills.keys()].sort(), ['notes-helper', 'trip-planner'])
    assert.deepEqual(
      world.mcp.map((r) => r.name),
      ['maps', 'docs'],
    )
    assert.deepEqual(world.headers.get('flutter-mcp-1'), {
      'X-Api-Key': 'FAKE-maps-header-not-real-0001',
    })
    assert.equal(world.credentials.get('qwen')?.region, 'cn')
    assert.equal(
      world.credentials.get('local:flutter' as 'qwen')?.baseUrl,
      'https://llm.example.test/v1',
    )
    assert.equal(world.settings.language, 'de')
    assert.deepEqual(world.settings.servers, [{ id: 'flutter', name: 'llm.example.test' }])
    assert.deepEqual([...world.files.keys()].sort(), ['/media/dot.png', '/notes/lisbon.md'])
  })

  test('its sites with keys come back, the values from under the passphrase', async () => {
    const opened = await open(fixture('v1_sites.zip'))
    assert.ok(opened.keys?.ok && opened.flutter && opened.settings?.ok)
    const sites = opened.settings.value.siteKeys ?? []
    assert.deepEqual(sites, [
      { host: 'api.example.test', headers: ['Authorization'], bearer: true, write: true },
      { host: 'hooks.example.test', headers: ['X-Api-Key'] },
    ])
    const plain = await decryptKeys(
      opened.keys.value,
      PASS,
      opened.manifest.id,
      FLUTTER_BACKUP_FORMAT,
    )
    const { keys } = checkFlutterKeys(plain, servers(opened), opened.flutter, sites)
    const world = new World()
    const result = await restoreBackup(opened, { ...ALL, keys }, world.target())
    assert.equal(result.keys?.ok, true)
    assert.deepEqual(world.settings.siteKeys, sites)
    assert.deepEqual(world.sites.get('api.example.test'), {
      Authorization: 'Bearer FAKE-site-token-not-real-0001',
    })
    assert.deepEqual(world.sites.get('hooks.example.test'), {
      'X-Api-Key': 'FAKE-hooks-key-not-real-0001',
    })
  })

  test("guard: a site's values that do not fit the backup's own sites are refused", async () => {
    const opened = await open(fixture('v1_sites.zip'))
    assert.ok(opened.keys?.ok && opened.flutter && opened.settings?.ok)
    const flutter = opened.flutter
    const plain = await decryptKeys(
      opened.keys.value,
      PASS,
      opened.manifest.id,
      FLUTTER_BACKUP_FORMAT,
    )
    const [first] = opened.settings.value.siteKeys ?? []
    for (const sites of [[first!], [first!, { host: 'hooks.example.test', headers: ['X-Other'] }]])
      assert.throws(
        () => checkFlutterKeys(plain, servers(opened), flutter, sites),
        (err: unknown) => err instanceof KeysError && err.code === 'damaged',
      )
  })

  test('its own servers come back as servers here: their forms, keys and extra headers', async () => {
    const opened = await open(fixture('v1_servers.zip'))
    assert.ok(opened.keys?.ok && opened.flutter && opened.settings?.ok)
    // The one at a plain-http address of another computer is left out with its key, said.
    assert.equal(opened.flutter.leftOut.server, 2)
    assert.equal(opened.flutter.leftOut.serverInsecure, 1)
    const plain = await decryptKeys(
      opened.keys.value,
      PASS,
      opened.manifest.id,
      FLUTTER_BACKUP_FORMAT,
    )
    const { keys, leftOut } = checkFlutterKeys(plain, servers(opened), opened.flutter)
    assert.equal(leftOut, 1)
    assert.deepEqual(keys.providers, {
      'local:main': {
        baseUrl: 'http://localhost:11434/v1',
        tools: 'prompted',
        images: 'no',
        imageEdits: 'no',
      },
      'local:gw1': {
        baseUrl: 'https://gateway.example.test/compat',
        tools: 'native',
        images: 'yes',
        imageEdits: 'yes',
        window: '32000',
        imageModel: 'image-fake-1',
        speechModel: 'speech-fake-1',
        apiKey: 'FAKE-gateway-key-not-real-0001',
        headers: '{"X-Access-Id":"FAKE-id-not-real","X-Access-Secret":"FAKE-secret-not-real"}',
      },
    })
    const world = new World()
    const result = await restoreBackup(opened, { ...ALL, keys }, world.target())
    assert.equal(result.keys?.ok, true)
    // The choice of a server's models comes with it.
    assert.deepEqual(world.settings.servers, [
      { id: 'main', name: 'Home' },
      {
        id: 'gw1',
        name: 'Gateway',
        models: {
          use: 'selected',
          groups: ['openai'],
          models: ['together/model-7'],
          except: ['openai/o1'],
        },
      },
    ])
    assert.equal(world.settings.roles.chat, 'local:gw1')
    assert.equal(
      world.credentials.get('local:gw1' as 'qwen')?.baseUrl,
      'https://gateway.example.test/compat',
    )
  })

  test('its Cloudflare AI Gateway comes back with the keys: address, secrets and choice', async () => {
    const opened = await open(fixture('v1_gateway.zip'))
    assert.ok(opened.keys?.ok && opened.flutter && opened.settings?.ok)
    assert.equal(opened.flutter.leftOut.gateway, 1)
    const plain = await decryptKeys(
      opened.keys.value,
      PASS,
      opened.manifest.id,
      FLUTTER_BACKUP_FORMAT,
    )
    const { keys, leftOut } = checkFlutterKeys(plain, servers(opened), opened.flutter)
    assert.equal(leftOut, 0)
    assert.deepEqual(keys.providers, {
      'cloudflare-gateway': {
        baseUrl: 'https://ai.example.test',
        imageModel: '@cf/black-forest-labs/flux-1-schnell',
        apiKey: 'FAKE-gateway-token-not-real-0001',
        accessClientId: 'FAKE-id-not-real.access',
        accessClientSecret: 'FAKE-secret-not-real-0001',
      },
    })
    const world = new World()
    const result = await restoreBackup(opened, { ...ALL, keys }, world.target())
    assert.equal(result.keys?.ok, true)
    assert.equal(world.settings.roles.chat, 'cloudflare-gateway')
    assert.deepEqual(world.settings.modelUse, {
      'cloudflare-gateway': {
        use: 'selected',
        groups: ['openai'],
        models: [],
        except: ['openai/o1'],
      },
    })
    assert.equal(world.credentials.get('cloudflare-gateway')?.baseUrl, 'https://ai.example.test')
  })

  test('a damaged Flutter backup and a newer one are said as such', async () => {
    await refused(fixture('damaged.zip'), 'damaged')
    await refused(fixture('newer.zip'), 'newer')
  })
})

describe('guard: a Flutter backup is somebody else’s bytes', () => {
  test('guard: the manifest is exactly the Flutter app’s fields', async () => {
    await refused(await edited('v1.zip', ENTRY.manifest, (m) => ({ ...m, extra: 1 })), 'damaged')
    await refused(
      await edited('v1.zip', ENTRY.manifest, (m) => ({
        ...m,
        contents: { ...m.contents, more: 0 },
      })),
      'damaged',
    )
    await refused(
      await edited('v1.zip', ENTRY.manifest, (m) => ({ ...m, id: 'not-a-uuid' })),
      'damaged',
    )
  })

  test('guard: at most one model choice', () => {
    const manifest = (models: number) =>
      checkFlutterManifest({
        format: FLUTTER_BACKUP_FORMAT,
        version: 1,
        id: '69713c14-2e72-4fb3-9689-fc0db376c67a',
        created: '2026-12-01T10:00:00.000Z',
        contents: {
          chats: 0,
          models,
          skills: 0,
          mcp: 0,
          facts: 0,
          lessons: 0,
          files: 0,
          settings: false,
          keys: false,
        },
      })
    assert.ok(manifest(1))
    assert.equal(manifest(2), undefined)
  })

  test('guard: the counts and the entries agree both ways', async () => {
    // An entry the manifest does not count: refused, not read.
    await refused(
      await edited('v1.zip', ENTRY.manifest, (m) => ({
        ...m,
        contents: { ...m.contents, facts: 0 },
      })),
      'damaged',
    )
    // A count without its entry.
    await refused(await edited('v1.zip', ENTRY.lessons, () => undefined), 'damaged')
  })

  test('guard: a newer version is refused before anything else is read', async () => {
    await refused(
      await edited('v1.zip', ENTRY.manifest, (m) => ({ ...m, version: 2, x: 1 })),
      'newer',
    )
  })

  test('guard: settings with a field of another kind fail whole, the rest is kept', async () => {
    const opened = await open(
      await edited('v1.zip', ENTRY.settings, (s) => ({
        ...s,
        set: { ...s.set, maxToolCalls: 'many' },
      })),
    )
    assert.equal(opened.settings?.ok, false)
    assert.equal(opened.models, undefined, 'the image model comes with the settings only')
    assert.equal(opened.chats?.ok, true)
    assert.equal(opened.mcp?.ok, true)
  })

  test('guard: a settings record of another version fails', async () => {
    const opened = await open(await edited('v1.zip', ENTRY.settings, (s) => ({ ...s, v: 3 })))
    assert.equal(opened.settings?.ok, false)
  })

  test('guard: the mapped settings still go through this app’s check', () => {
    // A value this app does not have is never kept as it came: `parseSettings` takes its default.
    const mapped = flutterSettings(
      { v: 2, set: { approvalMode: 'never-ask', pictures: 'paint' } },
      [],
      [],
      flutterNotes(),
    )
    assert.ok(mapped)
    const checked = checkSettings(mapped)
    assert.ok(checked.ok)
    assert.notEqual(checked.value.approvalMode, 'never-ask')
    assert.notEqual(checked.value.pictures, 'paint')
  })

  test('guard: a model choice not of its shape fails the settings whole', async () => {
    const opened = await open(await edited('v1.zip', ENTRY.models, () => [{ id: 7 }]))
    assert.equal(opened.settings?.ok, false)
    assert.equal(
      flutterSettings({ v: 2, set: {} }, [{ id: 'x', ownServerUrl: 5 }], [], flutterNotes()),
      undefined,
    )
  })

  test('guard: a server record not of its shape fails the settings whole', () => {
    const server = { id: 'a1', name: 'Home', baseUrl: 'http://localhost:11434/v1' }
    const settings = (servers: unknown) =>
      flutterSettings({ v: 2, set: {} }, [{ id: 'local:a1', servers }], [], flutterNotes())
    assert.ok(settings([server]))
    for (const servers of [
      'x',
      [{ ...server, apiKey: 'x' }],
      [{ ...server, id: 'A 1' }],
      [server, server],
      [{ ...server, tools: 'all' }],
      [{ ...server, images: true }],
      [{ ...server, window: '-1' }],
      Array.from({ length: 13 }, (_, i) => ({ ...server, id: `s${i}` })),
    ])
      assert.equal(settings(servers), undefined, JSON.stringify(servers))
  })

  test('guard: a server’s key and headers only at that server’s own address', () => {
    const notes = (): FlutterNotes => ({
      ...flutterNotes(),
      servers: new Map([['a1', { baseUrl: 'https://llm.example.test/v1' }]]),
    })
    // A key of a server that is not here (left out, or not in the model choice) is counted.
    const other = provider('server-zz', 'openai-compatible', 'https://llm.example.test')
    const out = checkFlutterKeys(keysOf(other), [], { ...notes(), servers: new Map() })
    assert.deepEqual([out.keys.providers, out.leftOut], [{}, 1])
    for (const ref of ['server-a1', 'server-a1-headers'])
      damaged(() =>
        checkFlutterKeys(
          keysOf(provider(ref, 'openai-compatible', 'https://other.example.test')),
          [],
          notes(),
        ),
      )
    // Headers that break a rule of every request are refused with the rest.
    damaged(() =>
      checkFlutterKeys(
        keysOf(
          provider(
            'server-a1-headers',
            'openai-compatible',
            'https://llm.example.test',
            '{"Authorization":"x"}',
          ),
        ),
        [],
        notes(),
      ),
    )
  })

  test('guard: the gateway’s secrets only at the gateway’s own address, under their names', () => {
    const notes = (): FlutterNotes => ({
      ...flutterNotes(),
      gateway: { baseUrl: 'https://ai.example.test' },
    })
    const secret = (ref: string, origin: string, key?: string) =>
      keysOf(provider(ref, 'cloudflare-gateway', origin, key))
    damaged(() =>
      checkFlutterKeys(secret('cloudflare-gateway', 'https://other.example.test'), [], notes()),
    )
    damaged(() => checkFlutterKeys(secret('other', 'https://ai.example.test'), [], notes()))
    // The Access service token is both its halves, or nothing of it.
    for (const text of ['not json', '{"id":"a"}', '{"id":"a","secret":""}', '["a","b"]'])
      damaged(() =>
        checkFlutterKeys(
          secret('cloudflare-gateway-access', 'https://ai.example.test', text),
          [],
          notes(),
        ),
      )
    // A backup with no gateway in its model choice: its secrets go nowhere.
    const out = checkFlutterKeys(
      secret('cloudflare-gateway', 'https://ai.example.test'),
      [],
      flutterNotes(),
    )
    assert.deepEqual([out.keys.providers, out.leftOut], [{}, 1])
  })

  test('guard: the gateway only at an address this app may call, and of its own shape', () => {
    const at = (gateway: unknown) => {
      const notes = flutterNotes()
      const out = flutterSettings(
        { v: 2, set: {} },
        [{ id: 'cloudflare-gateway', gateway }],
        [],
        notes,
      )
      return [out, (out?.roles as Record<string, string> | undefined)?.chat, notes] as const
    }
    const [, chat, notes] = at({ baseUrl: 'https://ai.example.test' })
    assert.equal(chat, 'cloudflare-gateway')
    assert.deepEqual(notes.gateway, { baseUrl: 'https://ai.example.test' })
    const [, lanChat, lan] = at({ baseUrl: 'http://192.168.1.5:8787' })
    assert.deepEqual([lanChat, lan.gateway, lan.leftOut.serverInsecure], [undefined, undefined, 1])
    assert.equal(at({ baseUrl: 'https://ai.example.test/compat' })[2].leftOut.serverInvalid, 1)
    for (const gateway of [
      'https://ai.example.test',
      { baseUrl: 1 },
      { baseUrl: 'https://ai.example.test', token: 'x' },
      { baseUrl: 'https://ai.example.test', models: { use: 'some' } },
    ])
      assert.equal(at(gateway)[0], undefined, JSON.stringify(gateway))
  })

  test('guard: "Your server" only at an address this app may call', () => {
    const at = (ownServerUrl: string) => {
      const notes = flutterNotes()
      const out = flutterSettings(
        { v: 2, set: {} },
        [{ id: 'own-server', ownServerUrl }],
        [],
        notes,
      )
      return [out?.servers, (out?.roles as Record<string, string>).chat, notes]
    }
    const [lan, chat, notes] = at('http://192.168.1.5:11434/v1')
    assert.equal(lan, undefined)
    assert.equal(chat, undefined)
    assert.equal((notes as FlutterNotes).ownServerUrl, undefined)
    assert.equal((notes as FlutterNotes).leftOut.serverInsecure, 1)
    assert.equal((at('https://x.test/v1?k=1')[2] as FlutterNotes).leftOut.serverInvalid, 1)
    assert.deepEqual(at('http://localhost:11434/v1')[0], [
      { id: 'flutter', name: 'localhost:11434' },
    ])
  })

  test('guard: an MCP rule for another server’s tool fails the list whole', async () => {
    const opened = await open(
      await edited('v1.zip', ENTRY.mcp, (list) => [
        { ...list[0], toolPermissions: { docs__read: 'allow' } },
        ...list.slice(1),
      ]),
    )
    assert.equal(opened.mcp?.ok, false)
    assert.equal(opened.chats?.ok, true)
  })

  test('guard: a rule for a tool whose key has `__` is restored, not a reason to fail', async () => {
    const opened = await open(
      await edited('v1.zip', ENTRY.mcp, (list) => [
        // `list (all)` as the Flutter app files it, and a name with `__` of its own.
        { ...list[0], toolPermissions: { maps__list__all_: 'deny', maps__a__b: 'ask' } },
        ...list.slice(1),
      ]),
    )
    assert.equal(opened.mcp?.ok, true)
    const maps = (opened.mcp as { value: { name: string; toolPermissions: unknown }[] }).value.find(
      (s) => s.name === 'maps',
    )
    assert.deepEqual(maps?.toolPermissions, { list__all_: 'deny', a__b: 'ask' })
  })

  test('guard: an MCP rule of another value fails the list', async () => {
    const opened = await open(
      await edited('v1.zip', ENTRY.mcp, (list) => [
        { ...list[0], toolPermissions: { maps__show: 'always' } },
        ...list.slice(1),
      ]),
    )
    assert.equal(opened.mcp?.ok, false)
  })

  test('guard: an MCP record with a field the Flutter app does not write fails the list', async () => {
    const opened = await open(
      await edited('v1.zip', ENTRY.mcp, (list) => [
        { ...list[0], command: 'rm -rf /' },
        ...list.slice(1),
      ]),
    )
    assert.equal(opened.mcp?.ok, false)
  })

  test('guard: the mapped MCP list still goes through this app’s check (its address)', async () => {
    const opened = await open(
      await edited('v1.zip', ENTRY.mcp, (list) => [
        { ...list[0], url: 'http://maps.example.test/mcp' },
        ...list.slice(1),
      ]),
    )
    assert.equal(opened.mcp?.ok, false)
  })

  test('guard: a message keeps only the fields this app’s chat has', async () => {
    const opened = await open(
      await edited('v1.zip', 'chats/1.json', (c) => ({
        ...c,
        messages: c.messages.map((m: object) => ({ ...m, flutterOnly: { remote: true } })),
      })),
    )
    assert.ok(opened.chats?.ok)
    for (const m of opened.chats.value[0].messages as object[])
      assert.equal('flutterOnly' in m, false)
  })

  test('guard: a mapped chat still goes through this app’s check', async () => {
    const opened = await open(
      await edited('v1.zip', 'chats/1.json', (c) => ({ ...c, id: 'no spaces in ids' })),
    )
    assert.ok(opened.chats?.ok)
    assert.equal(opened.chats.left, 1)
    assert.equal(
      opened.chats.value.some((c) => c.id === 'no spaces in ids'),
      false,
    )
    assert.equal(opened.settings?.ok, true)
  })

  test('the header values of a server left out here (over SSE) do not cost the other keys', async () => {
    const opened = await open(fixture('v1.zip'))
    const [sse] = opened.flutter!.sseServers
    assert.ok(sse)
    const { keys } = checkFlutterKeys(
      keysOf({}, { [sse]: { 'X-Api-Key': KEY('sse') } }),
      servers(opened),
      opened.flutter!,
    )
    assert.deepEqual(keys.mcpHeaders, {})
  })

  test('guard: a skill named as a built-in skill here never replaces it', async () => {
    const opened = await open(fixture('v1.zip'))
    assert.ok(opened.skills?.ok)
    assert.equal(
      opened.skills.value.some((s) => BUILTIN.includes(s.name)),
      false,
    )
  })

  test('guard: the keys of another format are not the keys of this backup', async () => {
    const opened = await open(fixture('v1_keys.zip'))
    assert.ok(opened.keys?.ok)
    // This app's envelope in a Flutter backup: refused by its format.
    const web = await encryptKeys(keysOf({}), PASS, opened.manifest.id)
    assert.throws(() => parseKeysEnvelope(web, FLUTTER_BACKUP_FORMAT), KeysError)
    const swapped = await alter(fixture('v1_keys.zip'), (e) => e.set(ENTRY.keys, jsonBytes(web)))
    assert.equal((await open(swapped)).keys?.ok, false)
    // The Flutter envelope read as this app's: the format is in the additional data too.
    await assert.rejects(
      decryptKeys(
        { ...opened.keys.value, format: 'agent.dudko.dev/app-backup/keys' },
        PASS,
        opened.manifest.id,
      ),
      (err: unknown) => err instanceof KeysError && err.code === 'passphrase',
    )
  })

  test('guard: a cloud key bound to another address is refused, and with it every key', () => {
    damaged(() =>
      checkFlutterKeys(
        keysOf(provider('openai', 'openai', 'https://api.evil.test')),
        [],
        cloudNotes(),
      ),
    )
    damaged(() =>
      checkFlutterKeys(
        keysOf({ other: { provider: 'openai', origin: 'https://api.openai.com', key: KEY('x') } }),
        [],
        cloudNotes(),
      ),
    )
    assert.deepEqual(
      checkFlutterKeys(
        keysOf(provider('openai', 'openai', 'https://api.openai.com')),
        [],
        cloudNotes(),
      ).keys.providers,
      { openai: { apiKey: KEY('openai') } },
    )
  })

  test('guard: Qwen’s and Kimi’s keys only at one of their regions', () => {
    damaged(() =>
      checkFlutterKeys(
        keysOf(provider('qwen', 'qwen', 'https://dashscope-us.aliyuncs.com')),
        [],
        cloudNotes(),
      ),
    )
    assert.deepEqual(
      checkFlutterKeys(
        keysOf(provider('kimi', 'kimi', 'https://api.moonshot.ai')),
        [],
        cloudNotes(),
      ).keys.providers,
      { kimi: { apiKey: KEY('kimi'), region: 'intl' } },
    )
  })

  test('guard: OpenRouter’s key only at OpenRouter', () => {
    damaged(() =>
      checkFlutterKeys(
        keysOf(provider('openrouter', 'openai-compatible', 'https://openrouter.evil.test')),
        [],
        cloudNotes(),
      ),
    )
  })

  test('guard: "Your server"’s key only at the address of the backup’s model choice', () => {
    damaged(() =>
      checkFlutterKeys(
        keysOf(provider('openai-compatible', 'openai-compatible', 'https://other.example.test')),
        [],
        fixtureNotes(),
      ),
    )
    // No server here (its address was not one this app may call): its key is left out, counted.
    const none = { ...fixtureNotes(), ownServerUrl: undefined }
    const out = checkFlutterKeys(
      keysOf(provider('openai-compatible', 'openai-compatible', 'https://llm.example.test')),
      [],
      none,
    )
    assert.deepEqual(out.keys.providers, {})
    assert.equal(out.leftOut, 1)
    // And the address itself is held again where the server's credential is made.
    damaged(() =>
      checkFlutterKeys(keysOf({}), [], {
        ...fixtureNotes(),
        ownServerUrl: 'http://192.168.1.5/v1',
      }),
    )
  })

  test('guard: a key with fields other than provider, origin and key is refused', () => {
    damaged(() =>
      checkFlutterKeys(
        keysOf({
          google: {
            provider: 'google',
            origin: 'https://generativelanguage.googleapis.com',
            key: KEY('g'),
            extra: 'x',
          },
        }),
        [],
        fixtureNotes(),
      ),
    )
    damaged(() =>
      checkFlutterKeys(
        keysOf({ 'a/b': { provider: 'zz', origin: 'https://a.test', key: KEY('a') } }),
        [],
        fixtureNotes(),
      ),
    )
  })

  test('guard: a key value goes through this app’s check (one trimmed line)', () => {
    damaged(() =>
      checkFlutterKeys(
        keysOf(
          provider('google', 'google', 'https://generativelanguage.googleapis.com', 'FAKE\nkey'),
        ),
        [],
        fixtureNotes(),
      ),
    )
  })

  test('guard: a server’s headers only for a server of the backup that sends headers', () => {
    const headers = { 'X-Api-Key': 'FAKE-maps-header-not-real-0001' }
    assert.deepEqual(
      checkFlutterKeys(keysOf({}, { maps: headers }), [MAPS, DOCS], fixtureNotes()).keys.mcpHeaders,
      { 'flutter-mcp-1': headers },
    )
    damaged(() =>
      checkFlutterKeys(keysOf({}, { elsewhere: headers }), [MAPS, DOCS], fixtureNotes()),
    )
    damaged(() => checkFlutterKeys(keysOf({}, { docs: headers }), [MAPS, DOCS], fixtureNotes()))
    damaged(() =>
      checkFlutterKeys(keysOf({}, { maps: { 'X-Other': 'v' } }), [MAPS, DOCS], fixtureNotes()),
    )
  })
})
