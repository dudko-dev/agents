import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { z } from 'zod'
import { McpSchema, ModelsSchema } from '../src/backup/format.ts'
import { openBackup, type OpenedBackup } from '../src/backup/read.ts'
import { restoreBackup, type RestoreChoice } from '../src/backup/restore.ts'
import { makeBackup } from '../src/backup/write.ts'
import { readZip } from '../src/files/unzip.ts'
import {
  DEFAULT_SETTINGS,
  VOICE_TURNS_BARGE_IN,
  parseSettings,
  type AppSettings,
} from '../src/state/settings.ts'
import { STRICTER } from '../src/storage/stricter.ts'
import { World, alter, asJson, bytesOf, fullWorld, jsonBytes } from './helpers/backup.ts'
import { EVERY_SETTING } from './helpers/every-setting.ts'

/**
 * GUARDS of the settings in a backup, each driven from the list of the settings themselves, so
 * that a new setting cannot be forgotten:
 * - this app's own backup brings every setting back as it was;
 * - the fixture the Flutter app reads holds every setting (its test says what becomes of each);
 * - a backup of the Flutter app: every one of ITS settings is either carried here (and checked)
 *   or named below with why it is not;
 * - a restore writes what the backup sets and nothing else: every setting a backup says nothing
 *   of stays as it is on the device.
 */
const BUILTIN = ['computing-with-run-js', 'computing-with-sql', 'working-with-files-and-documents']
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
const open = (archive: Uint8Array) => openBackup(archive, { builtinSkills: BUILTIN })
const fixture = (path: string) => new Uint8Array(readFileSync(new URL(path, import.meta.url)))
/** A part of an archive as it stands in the file. */
const rawPart = async (archive: Uint8Array, entry: string) =>
  asJson((await readZip(archive)).find((f) => f.name === entry)!.bytes)

/** A Flutter backup with EVERY setting changed, written by the Flutter app's own writer. */
const FLUTTER = './fixtures/flutter-backup/v1_all.zip'

/** Every setting there is: `STRICTER` is typed to name each one. */
const KEYS = Object.keys(STRICTER).sort() as (keyof AppSettings)[]

describe('every setting of this app in a backup', () => {
  test('each has a value that is not its default, one the app keeps as it is', () => {
    assert.deepEqual(Object.keys(EVERY_SETTING).sort(), KEYS)
    for (const key of KEYS)
      if (key !== 'v')
        assert.notDeepStrictEqual(EVERY_SETTING[key], DEFAULT_SETTINGS[key], `${key}: the default`)
    assert.deepStrictEqual(parseSettings(JSON.stringify(EVERY_SETTING)), EVERY_SETTING)
  })

  // The composer recorded voice messages once, with a switch of its own.
  test('a backup that carries the voice messages switch still restores; it is ignored', async () => {
    const world = fullWorld()
    world.settings = structuredClone(EVERY_SETTING)
    const backup = await makeBackup(world.source(), { includeFiles: false, appVersion: 'test' })
    const older = await alter(await bytesOf(backup.parts), (entries) => {
      const settings = asJson(entries.get('settings.json')) as object
      entries.set('settings.json', jsonBytes({ ...settings, voiceMessages: false }))
    })
    const opened = await open(older)
    assert.equal(opened.settings?.ok, true)
    assert.deepStrictEqual(opened.settings.value, EVERY_SETTING)
    const target = new World()
    await restoreBackup(opened, ALL, target.target())
    assert.deepStrictEqual(target.settings, EVERY_SETTING)
  })

  test("this app's own backup brings every one back", async () => {
    const world = fullWorld()
    world.settings = structuredClone(EVERY_SETTING)
    const backup = await makeBackup(world.source(), { includeFiles: false, appVersion: 'test' })
    const opened = await open(await bytesOf(backup.parts))
    assert.equal(opened.settings?.ok, true)
    assert.deepStrictEqual(opened.settings.value, EVERY_SETTING)
    const target = new World()
    await restoreBackup(opened, ALL, target.target())
    assert.deepStrictEqual(target.settings, EVERY_SETTING)
  })

  test("and every field of the models' records and of the MCP servers", async () => {
    const overrides = { smart: 'claude-a', medium: 'claude-b', cheap: 'claude-c' }
    const model = { provider: 'anthropic' as const, overrides, imageModel: 'image-a' }
    const server = {
      id: 'mcp-rec-0001',
      name: 'maps',
      url: 'https://maps.example.test/mcp',
      auth: 'headers' as const,
      headerNames: ['X-Api-Key'],
      enabled: true,
      skills: true,
      apps: true,
      toolPermissions: { show: 'allow' as const },
    }
    // A field added to either record fails here until it has a value above.
    assert.deepEqual(Object.keys(model).sort(), Object.keys(ModelsSchema.element.shape).sort())
    assert.deepEqual(
      Object.keys(overrides).sort(),
      Object.keys(ModelsSchema.element.shape.overrides.shape).sort(),
    )
    assert.deepEqual(Object.keys(server).sort(), Object.keys(McpSchema.element.shape).sort())
    const world = new World()
    world.models.set('anthropic', model)
    world.mcp = [server]
    const backup = await makeBackup(world.source(), { includeFiles: false, appVersion: 'test' })
    const opened = await open(await bytesOf(backup.parts))
    assert.deepStrictEqual(opened.models?.ok && opened.models.value, [model])
    assert.deepStrictEqual(opened.mcp?.ok && opened.mcp.value, [server])
  })

  test("the Flutter app's fixture of this app's backup holds every one as it is now", async () => {
    const path = '../../app-flutter/test/fixtures/web_backup/v3_all.zip'
    const again =
      'run: node --experimental-strip-types apps/app-flutter/tool/gen_web_backups.mjs, then ' +
      'the Flutter app’s test/backup_settings_test.dart'
    assert.deepStrictEqual(
      await rawPart(fixture(path), 'settings.json'),
      EVERY_SETTING,
      `the fixture is stale: ${again}`,
    )
  })
})

describe("restoring over this device's fine settings (as the Flutter app does)", () => {
  /** One model no backup below names, and one `EVERY_SETTING` names too. */
  const HERE: AppSettings['modelTuning'] = {
    'google|only-here': { window: 32_768 },
    'anthropic|claude-opus-fake-1': { thinking: 'low', tools: 'prompted' },
  }
  const restoredOver = async (opened: OpenedBackup) => {
    const target = new World()
    target.settings = { ...DEFAULT_SETTINGS, modelTuning: structuredClone(HERE) }
    const result = await restoreBackup(opened, ALL, target.target())
    assert.equal(result.settings?.ok, true)
    return target.settings.modelTuning
  }
  const own = async (settings: AppSettings) => {
    const world = fullWorld()
    world.settings = settings
    const backup = await makeBackup(world.source(), { includeFiles: false, appVersion: 'test' })
    return open(await bytesOf(backup.parts))
  }

  test("guard: a model the backup names takes the backup's, whole; another keeps its own", async () => {
    assert.deepStrictEqual(await restoredOver(await own(structuredClone(EVERY_SETTING))), {
      'google|only-here': { window: 32_768 },
      ...EVERY_SETTING.modelTuning,
    })
  })

  test('guard: a backup with no fine settings leaves them as they are', async () => {
    assert.deepStrictEqual(await restoredOver(await own(structuredClone(DEFAULT_SETTINGS))), HERE)
  })

  test("guard: a Flutter backup's lie over them too", async () => {
    assert.deepStrictEqual(await restoredOver(await open(fixture(FLUTTER))), {
      ...HERE,
      'google|gemini-pro-fake-1': { window: 200000, thinking: 'high', outputCap: 8000 },
      'local:gw1|llama-fake-8b': { thinking: { budget: 2048 }, tools: 'prompted' },
    })
  })
})

// ── a backup of the Flutter app ───────────────────────────────────────────────────────────────

type Check = (s: AppSettings) => void
const is =
  <K extends keyof AppSettings>(key: K, value: AppSettings[K]): Check =>
  (s) =>
    assert.deepStrictEqual(s[key], value)
const pref =
  (key: keyof NonNullable<AppSettings['agentPrefs']>, value: number | false): Check =>
  (s) =>
    assert.equal(s.agentPrefs?.[key], value)
const role =
  (capability: keyof AppSettings['roles'], provider: string): Check =>
  (s) =>
    assert.equal(s.roles[capability], provider)

/** What a setting of the Flutter app is here, after its backup is restored. */
const CARRIED: Record<string, Check> = {
  approvalMode: is('approvalMode', 'ask-all'),
  thinking: is('thinking', 'low'),
  maxTotalTokens: pref('maxTotalTokens', 500000),
  // A conversation by voice: the same names and way ids.
  voiceChat: is('voiceChat', false),
  voiceChatWay: is('voiceChatWay', 'chain'),
  voiceChatName: is('voiceChatName', 'Friend'),
  voiceChatSilenceMinutes: is('voiceChatSilenceMinutes', 5),
  voiceChatMaxMinutes: is('voiceChatMaxMinutes', 60),
  voiceChatStrict: is('voiceChatStrict', true),
  voiceChatAutopilot: is('voiceChatAutopilot', false),
  voiceChatAutopilotSeenVersion: is('voiceChatAutopilotSeenVersion', 2),
  voiceChatConsent: is('voiceChatConsent', ['google']),
  voiceChatTasks: is('voiceChatTasks', false),
  voiceTurnsBargeIn: is('voiceTurnsBargeIn', true),
  voiceTurnsBargeInMode: is('voiceTurnsBargeInMode', 'confirmed'),
  voiceChatTaskTokens: is('voiceChatTaskTokens', 250000),
  roleTuning: is('roleTuning', { smart: { thinking: 'high' }, medium: { thinking: 'off' } }),
  maxToolCalls: pref('maxToolCalls', 40),
  maxIterations: pref('maxIterations', 9),
  autoCompact: pref('compaction', false),
  compactionThreshold: pref('threshold', 70),
  summariser: (s) =>
    assert.deepStrictEqual(s.agentPrefs?.summariser, {
      provider: 'google',
      id: 'gemini-flash-fake-1',
    }),
  maxPlanSteps: pref('maxPlanSteps', 5),
  maxRevisions: pref('maxRevisions', 0),
  helpersPerRun: pref('helpersPerRun', 1),
  stepTimeoutSec: pref('stepTimeoutSec', 300),
  // The Flutter person's skills that are not switched on there are off here.
  enabledSkills: is('skillsOff', ['notes-helper']),
  learning: is('memory', false),
  localSearch: is('localSearch', false),
  semanticSearch: is('semanticSearch', true),
  semanticProvider: role('embeddings', 'google'),
  semanticModel: is('embeddingModel', { provider: 'google', id: 'embedding-fake-1' }),
  egress: is('egress', false),
  egressAllow: is('egressAllow', 'example.com, *.example.org'),
  egressFromChat: is('egressFromChat', ['example.com']),
  siteKeys: is('siteKeys', [
    { host: 'api.example.com', headers: ['Authorization'], bearer: true, write: true },
  ]),
  askUser: is('askUser', false),
  helpers: is('subagents', false),
  pinnedModels: is('pinnedModels', [{ provider: 'anthropic', id: 'claude-opus-fake-1' }]),
  recentModels: is('recentModels', [
    { provider: 'google', id: 'gemini-flash-fake-1' },
    { provider: 'anthropic', id: 'claude-sonnet-fake-1' },
  ]),
  decision: is('decisionRole', { engine: 'device' }),
  decisionBy: is('decisionRole', { engine: 'device' }),
  // A server's model: with a server chosen (below).
  decisionModel: is('decisionRole', { engine: 'device' }),
  selfSettings: is('selfSettings', false),
  selfSettingsOff: is('selfSettingsOff', ['set_setting']),
  webSearch: is('webSearch', true),
  searchProvider: role('search', 'google'),
  searchModel: is('searchModel', { provider: 'google', id: 'gemini-search-fake-1' }),
  runJs: is('runJs', false),
  runSql: is('runSql', false),
  workspace: is('workspace', false),
  imageGeneration: is('imageGeneration', false),
  imageProvider: is('imageEngine', 'device'),
  // Of a provider's pictures: checked in `backup-flutter.test.ts`; here they are the device's.
  imageModel: is('imageEngine', 'device'),
  pictures: is('pictures', 'draw'),
  sttProvider: role('transcription', 'openai'),
  sttModel: is('transcriptionModel', { provider: 'openai', id: 'whisper-fake-1' }),
  sttEngine: is('sttEngine', 'device'),
  deviceSttModel: is('deviceSttModel', 'whisper-small'),
  deviceImageModel: is('deviceImageModel', 'sana-sprint-0.6b'),
  dictation: is('dictation', false),
  dictationEngine: is('dictationEngine', 'browser'),
  readAloud: is('readAloud', false),
  readAloudEngine: is('readAloudEngine', 'model'),
  readModel: is('readModel', 'supertonic-3'),
  readModelVoice: is('readModelVoice', 'F2'),
  ttsProvider: role('speech', 'google'),
  ttsModel: is('speechModel', { provider: 'google', id: 'tts-fake-1' }),
  ttsVoice: is('speechVoice', 'Kore'),
  lang: is('language', 'de'),
  skin: is('appearance', 'paper'),
  preset: is('appearance', 'paper'),
  theme: is('appearance', 'paper'),
  modelRoles: (s) => {
    assert.deepStrictEqual(s.roleModels, {
      smart: { provider: 'google', id: 'gemini-pro-fake-1' },
      medium: { provider: 'openai', id: 'gpt-fake-1' },
      cheap: { provider: 'local:gw1', id: 'llama-fake-8b' },
    })
    assert.equal(s.autoAcross, true)
    assert.deepStrictEqual(s.chatModel, { provider: 'google', id: 'gemini-pro-fake-1' })
  },
  modelTunings: is('modelTuning', {
    'google|gemini-pro-fake-1': { window: 200000, thinking: 'high', outputCap: 8000 },
    'local:gw1|llama-fake-8b': { thinking: { budget: 2048 }, tools: 'prompted' },
  }),
}

const SWITCH = 'a switch of the Flutter chat; this app has no such switch'
/** The Flutter app's settings that have nothing to mean here, and why. */
const NOT_CARRIED: Record<string, string> = {
  showThoughts: SWITCH,
  showToolCalls: SWITCH,
  showUsage: SWITCH,
  history: SWITCH,
  filesPanel: SWITCH,
  chatSearch: SWITCH,
  fileSearch: SWITCH,
  messageLimit: SWITCH,
  thinkingChip: SWITCH,
  attachments: SWITCH,
  commands: SWITCH,
  orchestrate: SWITCH,
  contextMeter: SWITCH,
  mcp: 'this app has no switch over the whole MCP list',
  mcpApps: 'this app has a switch per MCP server, carried with the server',
  maxStepsPerTask: 'this app has no setting for the rounds of one step',
  fastAnswers: 'this app always plans as the library decides',
  contextWindowTokens: 'this app sets a window per model (`modelTuning`), not one for all',
  semanticOff: 'why Search by meaning turned itself off is about the device that made it',
  customSkills: 'skills of an earlier version: in the skills store, carried as skills',
  deviceVoice: "a voice of that device's speech engine",
}

const restored = async (archive: Uint8Array): Promise<AppSettings> => {
  const opened: OpenedBackup = await open(archive)
  assert.equal(opened.settings?.ok, true)
  const world = new World()
  await restoreBackup(opened, ALL, world.target())
  return world.settings
}

/** The fixture with its settings edited. */
const withSettings = async (edit: (set: Record<string, unknown>) => void) =>
  alter(fixture(FLUTTER), (entries) => {
    const record = asJson(entries.get('settings.json')) as { set: Record<string, unknown> }
    edit(record.set)
    entries.set('settings.json', jsonBytes(record))
  })

describe('a backup of the Flutter app: its settings', () => {
  test('every one is carried or said not to be', async () => {
    const { set } = (await rawPart(fixture(FLUTTER), 'settings.json')) as {
      set: Record<string, unknown>
    }
    assert.deepEqual(
      [...Object.keys(CARRIED), ...Object.keys(NOT_CARRIED)].sort(),
      Object.keys(set).sort(),
      'a setting of the Flutter app with no answer here (or an answer with no setting)',
    )
  })

  // "Interrupt the reading by voice" was a switch once.
  test('one from before barge-in was a choice: on is Always', async () => {
    const cases = [
      [true, 'confirmed'],
      [false, 'off'],
    ] as const
    for (const [stored, choice] of cases) {
      const settings = await restored(
        await withSettings((set) => {
          set.voiceTurnsBargeIn = stored
          delete set.voiceTurnsBargeInMode
        }),
      )
      assert.equal(settings.voiceTurnsBargeInMode, choice, String(stored))
      assert.equal(settings.voiceTurnsBargeIn, stored)
    }
  })

  test('what is carried arrives', async () => {
    const settings = await restored(fixture(FLUTTER))
    for (const [key, check] of Object.entries(CARRIED))
      assert.doesNotThrow(() => check(settings), `${key} did not come back`)
  })

  // The Flutter app's composer recorded voice messages once, with a switch of its own.
  test('one that carries the voice messages switch still restores; it is ignored', async () => {
    const older = await withSettings((set) => {
      set.voiceMessages = false
    })
    assert.deepStrictEqual(await restored(older), await restored(fixture(FLUTTER)))
  })

  test("guard: of its permissions for sound, only a cloud provider's is taken", async () => {
    const settings = await restored(
      await withSettings((set) => {
        set.voiceChatConsent = ['server:https://a.test', 'mcp:https://b.test', 'provider:google']
        set.voiceChatWay = ''
      }),
    )
    assert.deepStrictEqual(settings.voiceChatConsent, ['google'])
    assert.equal(settings.voiceChatWay, undefined)
  })

  test('decisions: chosen there, chosen here; a default there changes nothing here', async () => {
    const google = {
      engine: 'provider',
      model: { provider: 'google', id: 'gemini-decision-1' },
    } as const
    const cases: [Record<string, unknown>, unknown, AppSettings['decisionRole']][] = [
      [{ decision: true, decisionBy: 'device' }, undefined, { engine: 'device' }],
      [{ decision: true, decisionBy: 'google' }, undefined, google],
      [{ decision: true }, undefined, google],
      [
        { decision: true, decisionBy: 'openai' },
        undefined,
        { engine: 'provider', model: { provider: 'openai', id: 'gpt-6-luna' } },
      ],
      [
        { decision: true, decisionBy: 'local:gw1', decisionModel: 'llama-fake-8b' },
        undefined,
        { engine: 'provider', model: { provider: 'local:gw1', id: 'llama-fake-8b' } },
      ],
      // A server that is not in the backup, or none of its models chosen: nothing is said.
      [{ decision: true, decisionBy: 'local:gone0000', decisionModel: 'x' }, undefined, undefined],
      // Who answers, picked but never switched on: off there, so nothing is said here.
      [{ decisionBy: 'device' }, undefined, undefined],
      // Never chosen there: not said, whatever the run's models are.
      [{}, 'google', undefined],
      [{}, undefined, undefined],
    ]
    for (const [chosen, chat, expected] of cases) {
      const archive = await withSettings((set) => {
        delete set.decision
        delete set.decisionBy
        delete set.decisionModel
        delete set.modelRoles
        Object.assign(set, chosen)
        if (chat) set.modelRoles = { roles: {}, chat: { provider: chat, id: 'gemini-pro-fake-1' } }
      })
      const role = (await restored(archive)).decisionRole
      assert.deepStrictEqual(role, expected, JSON.stringify([chosen, chat]))
      // Over a device that decides on its own model: kept unless chosen there.
      const over = (await restoredOverEvery(archive)).decisionRole
      const here = 'decision' in chosen && expected ? expected : EVERY_SETTING.decisionRole
      assert.deepStrictEqual(over, here, JSON.stringify([chosen, chat]))
    }
    const off = await withSettings((set) => {
      set.decision = false
    })
    assert.equal((await restoredOverEvery(off)).decisionRole, undefined)
  })

  test('sites that name none are the default list, never "any"; the empty text stays "any"', async () => {
    for (const [egressAllow, kept] of [
      ['[]', DEFAULT_SETTINGS.egressAllow],
      [', ;', DEFAULT_SETTINGS.egressAllow],
      ['', ''],
    ]) {
      const archive = await withSettings((set) => {
        set.egressAllow = egressAllow
      })
      assert.equal((await restored(archive)).egressAllow, kept, JSON.stringify(egressAllow))
    }
  })

  test("a limit beyond this app's bounds becomes the bound; values that are not its own stay out", async () => {
    const settings = await restored(
      await withSettings((set) => {
        set.maxTotalTokens = 500
        set.maxToolCalls = 9000
        set.egressAllow = ''
        delete set.readModel
      }),
    )
    assert.equal(settings.agentPrefs?.maxTotalTokens, 10000)
    assert.equal(settings.agentPrefs?.maxToolCalls, 500)
    // The empty list is a choice: any public host.
    assert.equal(settings.egressAllow, '')
    // Read with a model of its own and none named: the Flutter app's default one.
    assert.equal(settings.readModel, 'kokoro-82m-en')
  })
})

// ── what a backup says nothing of ─────────────────────────────────────────────────────────────

/** A device with every setting changed, after `archive` was restored on it. */
const restoredOverEvery = async (
  archive: Uint8Array,
  here: AppSettings = EVERY_SETTING,
): Promise<AppSettings> => {
  const opened = await open(archive)
  assert.equal(opened.settings?.ok, true)
  const world = new World()
  world.settings = structuredClone(here)
  const result = await restoreBackup(opened, { ...ALL, models: false }, world.target())
  assert.equal(result.settings?.ok, true)
  return world.settings
}

/** What the Flutter app has no setting for: never in a backup of its. */
const FLUTTER_SAYS_NOTHING: readonly (keyof AppSettings)[] = [
  'v',
  'deviceVoice',
  'ownVoices',
  'voiceApi',
  'deviceVoices',
  'cloneVoice',
  'cloneModel',
  'deviceEmbeddingModel',
]

/** A backup of this app of a device with nothing changed, its settings record edited. */
const ownRecord = async (edit: (record: Record<string, unknown>) => Record<string, unknown>) => {
  const world = fullWorld()
  world.settings = structuredClone(DEFAULT_SETTINGS)
  const backup = await makeBackup(world.source(), { includeFiles: false, appVersion: 'test' })
  return alter(await bytesOf(backup.parts), (entries) => {
    const record = asJson(entries.get('settings.json')) as Record<string, unknown>
    entries.set('settings.json', jsonBytes(edit(record)))
  })
}

describe('a setting a backup says nothing of stays as it is on the device', () => {
  test('a Flutter backup: what that app has no word for', async () => {
    const opened = await open(fixture(FLUTTER))
    const named = Object.keys(opened.settingsRecord ?? {})
    assert.deepEqual(
      // Why Search by meaning is off goes with it; the gateway's models come with a gateway.
      [...new Set([...named, ...FLUTTER_SAYS_NOTHING, 'semanticOff', 'modelUse'])].sort(),
      KEYS,
      'a new setting: say whether a Flutter backup sets it (`flutter.ts`) or says nothing of it',
    )
    for (const key of FLUTTER_SAYS_NOTHING)
      assert.ok(!named.includes(key) || key === 'v', `${key} is named by the mapping`)
    const settings = await restoredOverEvery(fixture(FLUTTER))
    for (const key of FLUTTER_SAYS_NOTHING)
      assert.deepStrictEqual(settings[key], EVERY_SETTING[key], key)
  })

  test('guard: a Flutter backup with nothing set changes nothing', async () => {
    const archive = await alter(fixture(FLUTTER), (entries) => {
      entries.set('settings.json', jsonBytes({ v: 2, set: {} }))
      entries.set('models.json', jsonBytes([{ id: 'device' }]))
    })
    assert.deepStrictEqual(await restoredOverEvery(archive), EVERY_SETTING)
    // Nor on a device with nothing changed: the Flutter app's own defaults are not brought.
    assert.deepStrictEqual(await restoredOverEvery(archive, DEFAULT_SETTINGS), DEFAULT_SETTINGS)
  })

  test("guard: this app's backup from before a setting existed, setting by setting", async () => {
    const oldest = await ownRecord(() => ({ v: DEFAULT_SETTINGS.v }))
    assert.deepStrictEqual(await restoredOverEvery(oldest), EVERY_SETTING)
    // Each one alone left out of an otherwise full record. (Two go with another: why Search by
    // meaning is off, and which of the sites a chat added. The barge-in choice and its old switch
    // say one thing: either is enough.)
    const goes = [
      'v',
      'semanticOff',
      'egressFromChat',
      'voiceTurnsBargeIn',
      'voiceTurnsBargeInMode',
    ]
    for (const key of KEYS.filter((k) => !goes.includes(k))) {
      const archive = await ownRecord((record) => {
        const rest = { ...record }
        delete rest[key]
        return rest
      })
      const settings = await restoredOverEvery(archive)
      assert.deepStrictEqual(settings[key], EVERY_SETTING[key], key)
    }
  })

  test("this app's backup from before barge-in was a choice: on is Always", async () => {
    const archive = await ownRecord((record) => {
      const rest: Record<string, unknown> = { ...record, voiceTurnsBargeIn: true }
      delete rest.voiceTurnsBargeInMode
      return rest
    })
    // Over a device that chose the closed microphone: what the file says wins, and the two stay one.
    const settings = await restoredOverEvery(archive, {
      ...EVERY_SETTING,
      voiceTurnsBargeInMode: 'off',
      voiceTurnsBargeIn: false,
    })
    assert.equal(settings.voiceTurnsBargeInMode, 'confirmed')
    assert.equal(settings.voiceTurnsBargeIn, true)
  })

  test('the release before the choice reads a backup of this one: its switch is a switch', async () => {
    // What that release checks of the key it knows, in a record that keeps the ones it does not.
    const before = z.looseObject({ voiceTurnsBargeIn: z.boolean().optional() })
    for (const mode of VOICE_TURNS_BARGE_IN) {
      const world = fullWorld()
      world.settings = parseSettings(JSON.stringify({ voiceTurnsBargeInMode: mode }))
      const backup = await makeBackup(world.source(), { includeFiles: false, appVersion: 'test' })
      const record = (await rawPart(await bytesOf(backup.parts), 'settings.json')) as object
      const read = before.safeParse(record)
      assert.equal(read.success, true, mode)
      assert.equal(read.data?.voiceTurnsBargeIn, mode === 'confirmed', mode)
      assert.equal((record as Record<string, unknown>).voiceTurnsBargeInMode, mode)
    }
  })

  test('a backup that says nothing of barge-in leaves the choice here as it is', async () => {
    const archive = await ownRecord((record) => {
      const rest: Record<string, unknown> = { ...record }
      delete rest.voiceTurnsBargeIn
      delete rest.voiceTurnsBargeInMode
      return rest
    })
    const settings = await restoredOverEvery(archive)
    assert.equal(settings.voiceTurnsBargeInMode, 'confirmed')
    assert.equal(settings.voiceTurnsBargeIn, true)
  })

  test('a record of several choices keeps the ones the backup does not set', async () => {
    const flutter = await withSettings((set) => {
      for (const key of Object.keys(set)) delete set[key]
      set.maxToolCalls = 12
      set.autoCompact = true
      set.enabledSkills = ['trip-planner']
      set.sttProvider = 'google'
    })
    const here: AppSettings = { ...EVERY_SETTING, skillsOff: ['a-built-in', 'trip-planner'] }
    const settings = await restoredOverEvery(flutter, here)
    const { compaction: _on, ...prefs } = EVERY_SETTING.agentPrefs!
    assert.deepStrictEqual(settings.agentPrefs, { ...prefs, maxToolCalls: 12 })
    assert.equal(settings.roles.transcription, 'google')
    assert.equal(settings.roles.search, EVERY_SETTING.roles.search)
    // Its skills: `trip-planner` on there, `notes-helper` off there; the others are this device's.
    assert.deepStrictEqual(settings.skillsOff, ['a-built-in', 'notes-helper'])

    const own = await ownRecord((record) => ({
      ...record,
      roles: { chat: 'google' },
      agentPrefs: { maxToolCalls: 7 },
    }))
    const mine = await restoredOverEvery(own)
    assert.deepStrictEqual(mine.roles, { ...EVERY_SETTING.roles, chat: 'google' })
    assert.deepStrictEqual(mine.agentPrefs, { ...EVERY_SETTING.agentPrefs, maxToolCalls: 7 })
  })

  test('the Flutter defaults of a model its choice needs fill only an empty place', async () => {
    const archive = await withSettings((set) => {
      delete set.deviceImageModel
      delete set.readModel
    })
    const kept = await restoredOverEvery(archive)
    assert.equal(kept.deviceImageModel, EVERY_SETTING.deviceImageModel)
    assert.equal(kept.readModel, EVERY_SETTING.readModel)
    const filled = await restoredOverEvery(archive, DEFAULT_SETTINGS)
    assert.equal(filled.deviceImageModel, 'lcm-dreamshaper-v7')
    assert.equal(filled.readModel, 'kokoro-82m-en')
  })

  test('guard: Search by meaning on here keeps its maker unless the backup says on', async () => {
    const here: AppSettings = {
      ...DEFAULT_SETTINGS,
      semanticSearch: true,
      roles: { embeddings: 'openai' },
      embeddingModel: { provider: 'openai', id: 'embed-fake-1' },
    }
    const maker = (on?: boolean) =>
      withSettings((set) => {
        delete set.semanticSearch
        if (on !== undefined) set.semanticSearch = on
        set.semanticProvider = 'google'
      })
    const kept = await restoredOverEvery(await maker(), here)
    assert.equal(kept.roles.embeddings, 'openai')
    assert.deepStrictEqual(kept.embeddingModel, here.embeddingModel)
    assert.equal(kept.semanticSearch, true)
    const said = await restoredOverEvery(await maker(true), here)
    assert.equal(said.roles.embeddings, 'google')
    assert.equal(said.embeddingModel?.provider, 'google')
  })
})
