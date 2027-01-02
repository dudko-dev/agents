/**
 * What the assistant may change about the app (`agent/self-settings.ts`): the declaration's ids
 * are pinned, every value is read from the stored settings and written through what Settings
 * calls, "connect a server" ends with the person typing a key themselves, and no server of the
 * person's can take the built-in card's name.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import type {
  HostAction,
  HostActionInput,
  HostSetting,
  HostSettingValue,
} from '@dudko.dev/agent-web/host-settings'
import { HOST_SETTINGS_TOOLS, createHostSettings } from '@dudko.dev/agent-web/host-settings'
import {
  SELF_ACTIONS,
  selfDeclaration,
  selfEntries,
  type SelfControls,
} from '../src/agent/self-settings.ts'
import { en } from '../src/i18n/en.ts'
import { createTranslator } from '../src/i18n/format.ts'
import {
  isReservedServerName,
  newServer,
  serverNameOf,
  type McpServerRecord,
} from '../src/mcp/servers.ts'
import type { ProviderListing } from '../src/models/rank.ts'
import { parseAnthropicModels } from '../src/providers/list/anthropic.ts'
import { parseGoogleModels } from '../src/providers/list/google.ts'
import { DEFAULT_SETTINGS, parseSettings, type AppSettings } from '../src/state/settings.ts'

const t = createTranslator('en', en, en)

const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'))
const listings: ProviderListing[] = [
  { provider: 'google', models: parseGoogleModels(fixture('google-models.json')) },
  {
    provider: 'anthropic',
    models: fixture('anthropic-models.json').pages.flatMap((p: unknown) => parseAnthropicModels(p)),
  },
]

type Status = 'connected' | 'needs-authorization' | 'unauthorized' | 'timeout'

/** The app as the declaration sees it: what Settings calls, over one stored record. */
const app = (
  over: { oauth?: boolean; typing?: boolean; answers?: Record<string, Status> } = {},
) => {
  let stored: AppSettings = { ...DEFAULT_SETTINGS }
  let records: McpServerRecord[] = []
  const calls: string[] = []
  const statusOf = new Map<string, Status>()
  /** A screen shown, unless the person is typing in a form. */
  const show = (screen: string): boolean => {
    if (!over.typing) calls.push(screen)
    return !over.typing
  }
  const patch = (p: Partial<AppSettings>) => {
    stored = { ...stored, ...p }
  }
  let ids = 0
  const manager = {
    add: async (input: { name: string; url: string; auth: 'none' | 'headers' | 'oauth' }) => {
      const made = newServer({ ...input, headers: [] }, records, `id-${++ids}`)
      if ('problem' in made) return made
      records = [...records, made.record]
      calls.push(`add ${input.auth}`)
      statusOf.set(made.record.id, over.answers?.[input.auth] ?? 'connected')
      return { id: made.record.id }
    },
    setEnabled: async (id: string, enabled: boolean) => {
      records = records.map((r) => (r.id === id ? { ...r, enabled } : r))
      return undefined
    },
    remove: async (id: string) => {
      records = records.filter((r) => r.id !== id)
      calls.push('remove')
      return undefined
    },
    getSnapshot: () => ({
      servers: records.map((record) => {
        const answer = statusOf.get(record.id) ?? 'connected'
        return {
          record,
          status:
            answer === 'connected' || answer === 'needs-authorization'
              ? answer
              : ('error' as const),
          ...(answer === 'unauthorized' ? { problem: { key: 'mcp.err.unauthorized' } } : {}),
          ...(answer === 'timeout' ? { problem: { key: 'mcp.err.timeout' } } : {}),
        }
      }),
    }),
  }
  const controls = (): SelfControls => ({
    stored: () => stored,
    connected: ['google', 'anthropic'],
    listings,
    roleChoices: {},
    detected: 'en',
    setAppearance: (appearance) => patch({ appearance }),
    setLanguage: (language) => patch({ language }),
    setChatModel: (chatModel) => patch({ chatModel }),
    setAuto: (autoAcross) => patch({ chatModel: undefined, autoAcross }),
    setRoleModel: (tier, choice) => {
      const { [tier]: _was, ...rest } = stored.roleModels ?? {}
      patch({ roleModels: choice ? { ...rest, [tier]: choice } : rest })
    },
    imageProvider: 'google',
    deviceImage: undefined,
    setImageProvider: (id) =>
      patch(
        id
          ? { imageGeneration: true, imageEngine: 'provider', roles: { image: id } }
          : { imageGeneration: false },
      ),
    pickDeviceImage: () => calls.push('device image'),
    setPictures: (pictures) => patch({ pictures }),
    searchProvider: 'google',
    setWebSearch: (webSearch) => patch({ webSearch }),
    voice: {
      readAloudEngine: stored.readAloudEngine,
      tts: { provider: undefined, voice: '' },
      cloneReady: false,
      deviceVoices: [],
      readModel: undefined,
      ownVoices: [],
      onReadAloud: (readAloud: boolean) => patch({ readAloud }),
      onDictation: (dictation: boolean) => patch({ dictation }),
      onDeviceVoice: (deviceVoice: string | undefined) => patch({ deviceVoice }),
    } as unknown as SelfControls['voice'],
    setMemory: (memory) => patch({ memory }),
    setSubagents: (subagents) => patch({ subagents }),
    setFeatures: (p) => patch(p),
    setSkillsOff: (skillsOff) => patch({ skillsOff }),
    mcp: {
      records: () => records,
      manager: async () =>
        manager as unknown as Awaited<ReturnType<SelfControls['mcp']['manager']>>,
      oauth: over.oauth ?? true,
    },
    hostTab: undefined,
    openSettings: (tab) => show(`settings ${tab}`),
    openProvider: (id) => show(`provider ${id}`),
    openMcpForm: (form) => show(`form ${form.url}`),
  })
  let spoken = 'app'
  const declaration = selfDeclaration(t, controls, {
    skills: ['task-planning', 'Not An Id', 'x'.repeat(70)],
    deviceVoices: () => ({ auto: 'Anna', list: [{ value: 'urn:anna', label: 'Anna' }] }),
    chatLanguage: {
      read: () => spoken,
      write: (language) => void (spoken = language),
      app: () => 'de-CH',
      locale: 'en',
    },
  })
  const setting = (id: string): HostSetting => {
    const found = declaration.settings!.find((s) => s.id === id)
    assert.ok(found, id)
    return found
  }
  const action = (id: string): HostAction => {
    const found = declaration.actions!.find((a) => a.id === id)
    assert.ok(found, id)
    return found
  }
  return {
    declaration,
    setting,
    action,
    calls,
    stored: () => stored,
    records: () => records,
    set: (p: Partial<AppSettings>) => patch(p),
  }
}

const read = (s: HostSetting) => s.read() as HostSettingValue
const write = (s: HostSetting, v: HostSettingValue) =>
  (s.write as (value: HostSettingValue) => void)(v)
const choicesOf = async (s: HostSetting) => {
  assert.equal(s.type, 'choice')
  const c = (s as Extract<HostSetting, { type: 'choice' }>).choices
  return typeof c === 'function' ? await c() : c
}
const run = (a: HostAction, input: HostActionInput) => a.run(input)

describe('the chat’s language', () => {
  test('a BCP-47 tag from the list, of this chat; where it has none, the app’s', async () => {
    const { setting, stored } = app()
    const s = setting('chat_language')
    // The app speaks its own: that is what the chat is set to, and it is among the choices.
    assert.equal(read(s), 'de-CH')
    const choices = await choicesOf(s)
    for (const value of ['de-CH', 'en-US', 'es-ES', 'ru-RU', 'uk-UA', 'en-GB'])
      assert.ok(
        choices.some((c) => c.value === value),
        value,
      )
    assert.equal(new Set(choices.map((c) => c.value)).size, choices.length)
    assert.equal(choices.find((c) => c.value === 'es-ES')!.label, 'European Spanish')
    const before = stored()
    write(s, 'es-ES')
    assert.equal(read(s), 'es-ES')
    assert.deepEqual(stored(), before, 'nothing of the app’s settings changes')
    // When to use it is said to the model.
    assert.match(s.description!, /only when the person asks/)
    assert.match(s.description!, /THIS CHAT/)
  })
})

describe('what is declared', () => {
  test('exactly these settings and actions', () => {
    const { declaration } = app()
    assert.deepEqual(
      declaration.settings!.map((s) => s.id),
      [
        'appearance',
        'language',
        'chat_language',
        'chat_model',
        'model_smart',
        'model_medium',
        'model_cheap',
        'image_maker',
        'pictures',
        'web_search',
        'read_aloud',
        'voice',
        'dictation',
        'memory',
        'helper_agents',
        'run_js',
        'sql_tables',
        'files',
        // A skill whose name cannot be an id is left to Settings.
        'skill.task-planning',
      ],
    )
    assert.deepEqual(
      declaration.actions!.map((a) => a.id),
      ['connect_mcp_server', 'switch_mcp_server_off', 'connect_provider', 'open_settings'],
    )
  })

  test('nothing of consent, secrets, data, budgets or what it may read, and not its own switch', () => {
    const { declaration } = app()
    const all = [...declaration.settings!, ...declaration.actions!]
    for (const { id } of all)
      assert.doesNotMatch(
        id,
        /approv|permission|consent|key|header|secret|delete|backup|restore|budget|limit|token|steps|thinking|self|app_settings|egress|fetch|hosts/i,
      )
    for (const action of declaration.actions!)
      for (const name of Object.keys(action.input ?? {}))
        assert.doesNotMatch(name, /key|header|token|secret|password/i)
  })

  test('the card’s rows are the tools and actions the library makes', () => {
    const { declaration } = app()
    const host = createHostSettings(declaration)
    assert.deepEqual(
      selfEntries(t).map((e) => [e.name, e.changes]),
      host.entries.map((e) => [e.name, e.changes]),
    )
    assert.deepEqual(
      SELF_ACTIONS.map((a) => a.id),
      declaration.actions!.map((a) => a.id),
    )
    assert.deepEqual(Object.keys(host.tools).sort(), [...HOST_SETTINGS_TOOLS].sort())
    assert.deepEqual(
      Object.keys(createHostSettings(declaration, { off: ['set_app_setting'] }).tools),
      ['get_app_settings', 'run_app_action'],
    )
  })

  test('writing every value of every setting leaves consent, budgets, keys and egress as they were', async () => {
    const a = app()
    // Neither value is the default: a write of either would show.
    a.set({
      egress: false,
      egressAllow: 'a.example',
      // A site with a key is set up by a person, in Settings, and nowhere else.
      siteKeys: [{ host: 'api.example.com', headers: ['Authorization'] }],
    })
    const before = a.stored()
    for (const s of a.declaration.settings!) {
      const values: HostSettingValue[] =
        s.type === 'boolean' ? [false, true] : (await choicesOf(s)).map((c) => c.value)
      for (const value of values) write(s, value)
    }
    const after = a.stored()
    for (const key of [
      'approvalMode',
      'egress',
      'egressAllow',
      'siteKeys',
      'agentPrefs',
      'modelTuning',
      'roleTuning',
      'thinking',
      'selfSettings',
      'selfSettingsOff',
      'servers',
      'modelUse',
    ] as const)
      assert.deepEqual(after[key], before[key], key)
  })

  test('the conversation by voice - its switch, way, limits, autopilot and consent - is not the assistant’s to change', async () => {
    const a = app()
    a.set({ voiceChatConsent: ['google'], voiceChatName: 'Ada' })
    const keys = [
      ...Object.keys(DEFAULT_SETTINGS).filter((key) => key.startsWith('voiceChat')),
      'voiceChatWay',
    ] as (keyof AppSettings)[]
    assert.ok(keys.includes('voiceChatAutopilot') && keys.includes('voiceChatConsent'))
    const before = a.stored()
    for (const s of a.declaration.settings!) {
      assert.doesNotMatch(s.id, /voice_?chat|conversation|autopilot/i)
      const values: HostSettingValue[] =
        s.type === 'boolean' ? [false, true] : (await choicesOf(s)).map((c) => c.value)
      for (const value of values) write(s, value)
    }
    for (const action of a.declaration.actions!)
      assert.doesNotMatch(action.id, /voice_?chat|conversation|autopilot/i)
    const after = a.stored()
    for (const key of keys) assert.deepEqual(after[key], before[key], key)
  })
})

describe('the settings', () => {
  test('a model: auto, auto across providers, or one of the connected providers’ listed ones', async () => {
    const a = app()
    const chat = a.setting('chat_model')
    const choices = await choicesOf(chat)
    assert.deepEqual(
      choices.slice(0, 2).map((c) => c.value),
      ['auto', 'auto_across'],
    )
    assert.ok(choices.length > 4)
    assert.ok(choices.slice(2).every((c) => /^(google|anthropic)\//.test(c.value)))
    assert.equal(read(chat), 'auto_across')
    write(chat, choices[2].value)
    assert.equal(read(chat), choices[2].value)
    assert.equal(a.stored().chatModel?.provider, choices[2].value.split('/')[0])
    write(chat, 'auto')
    assert.deepEqual([read(chat), a.stored().chatModel], ['auto', undefined])
  })

  test('a role’s model, and back to auto', async () => {
    const a = app()
    const smart = a.setting('model_smart')
    assert.equal(read(smart), 'auto')
    const one = (await choicesOf(smart))[1].value
    write(smart, one)
    assert.equal(read(smart), one)
    write(smart, 'auto')
    assert.deepEqual([read(smart), a.stored().roleModels], ['auto', {}])
  })

  test('who makes pictures: off, a provider that can, the device only while its model is here', async () => {
    const a = app()
    const maker = a.setting('image_maker')
    assert.deepEqual(
      (await choicesOf(maker)).map((c) => c.value),
      ['off', 'google'],
    )
    assert.equal(read(maker), 'google')
    write(maker, 'off')
    assert.equal(read(maker), 'off')
    write(maker, 'google')
    assert.equal(read(maker), 'google')
  })

  test('web search says what it costs, and is refused with no provider that searches', async () => {
    const a = app()
    const search = a.setting('web_search') as Extract<HostSetting, { type: 'boolean' }>
    const note = search.note as (v: boolean) => string | undefined
    assert.equal(note(true), en['search.costGoogle'])
    assert.equal(note(false), undefined)
    assert.equal(await search.check!(true), undefined)
  })

  test('the device’s voice: the browser’s voices of the language, or automatic', async () => {
    const a = app()
    const voice = a.setting('voice')
    assert.deepEqual(
      (await choicesOf(voice)).map((c) => c.value),
      ['auto', 'urn:anna'],
    )
    assert.equal(read(voice), 'auto')
    write(voice, 'urn:anna')
    assert.equal(read(voice), 'urn:anna')
    write(voice, 'auto')
    assert.equal(a.stored().deviceVoice, undefined)
  })

  test('a skill off and on', () => {
    const a = app()
    const skill = a.setting('skill.task-planning')
    assert.equal(skill.label, 'Skill: task-planning')
    write(skill, false)
    assert.deepEqual([read(skill), a.stored().skillsOff], [false, ['task-planning']])
    write(skill, true)
    assert.deepEqual([read(skill), a.stored().skillsOff], [true, []])
  })
})

describe('the actions', () => {
  const url = 'https://mcp.example.com/mcp'

  test('a server that needs nothing is connected, and Undo removes it', async () => {
    const a = app()
    const connect = a.action('connect_mcp_server')
    assert.equal((await run(connect, { url })).status, 'done')
    assert.deepEqual(a.calls, ['add none'])
    assert.equal(await connect.undo!.state({ url }), 'applied')
    await connect.undo!.run({ url })
    assert.equal(await connect.undo!.state({ url }), 'undone')
    assert.deepEqual(a.records(), [])
  })

  test('a server that wants a sign-in: Settings opens, the person signs in', async () => {
    const a = app({ answers: { none: 'unauthorized', oauth: 'needs-authorization' } })
    const out = await run(a.action('connect_mcp_server'), { url })
    assert.equal(out.status, 'not-finished')
    assert.deepEqual(a.calls, ['add none', 'remove', 'add oauth', 'settings mcp'])
    assert.equal(a.records()[0]?.auth, 'oauth')
  })

  test('a server that wants a key: the app’s own form, with the address and no key', async () => {
    for (const oauth of [true, false]) {
      const a = app({ oauth, answers: { none: 'unauthorized', oauth: 'unauthorized' } })
      const out = await run(a.action('connect_mcp_server'), { url })
      assert.equal(out.status, 'not-finished')
      assert.equal(a.calls.at(-1), `form ${url}`)
      assert.deepEqual(a.records(), [])
    }
  })

  test('a server that does not answer is not left in the list', async () => {
    const a = app({ answers: { none: 'timeout' } })
    const out = await run(a.action('connect_mcp_server'), { url })
    assert.deepEqual(
      [out.status, out.message],
      ['not-finished', 'the server did not answer in time'],
    )
    assert.deepEqual(a.records(), [])
  })

  test('before the card: the address checked as Settings checks it, no second copy of a server', async () => {
    const a = app()
    const connect = a.action('connect_mcp_server')
    const insecure = await connect.describe!({ url: 'http://example.com/mcp' })
    assert.ok('problem' in insecure)
    const fresh = await connect.describe!({ url, name: 'App settings' })
    assert.deepEqual(fresh, { lines: [{ label: 'Server', value: 'App_settings_2' }] })
    await run(connect, { url })
    const twice = await connect.describe!({ url })
    assert.ok('problem' in twice)
  })

  test('switching a server off, and on again by Undo', async () => {
    const a = app()
    await run(a.action('connect_mcp_server'), { url, name: 'docs' })
    const off = a.action('switch_mcp_server_off')
    assert.equal((await run(off, { server: 'docs' })).status, 'done')
    assert.equal(a.records()[0]?.enabled, false)
    assert.equal(await off.undo!.state({ server: 'docs' }), 'applied')
    await off.undo!.run({ server: 'docs' })
    assert.equal(a.records()[0]?.enabled, true)
    assert.equal(await off.undo!.state({ server: 'gone' }), 'unavailable')
  })

  test('a provider’s form and a Settings page are opened, nothing else', async () => {
    const a = app()
    const provider = await run(a.action('connect_provider'), { provider: 'openai' })
    assert.equal(provider.status, 'not-finished')
    const page = await run(a.action('open_settings'), { page: 'voice' })
    assert.equal(page.status, 'done')
    assert.deepEqual(a.calls, ['provider openai', 'settings voice'])
    assert.deepEqual(a.stored(), DEFAULT_SETTINGS)
  })

  test('while the person types in a form no screen is opened, and the model is told so', async () => {
    const typing = true
    const a = app({ typing })
    const provider = await run(a.action('connect_provider'), { provider: 'openai' })
    const page = await run(a.action('open_settings'), { page: 'voice' })
    assert.deepEqual([provider.status, page.status], ['not-finished', 'not-finished'])
    for (const oauth of ['needs-authorization', 'unauthorized'] as const) {
      const b = app({ typing, answers: { none: 'unauthorized', oauth } })
      const out = await run(b.action('connect_mcp_server'), { url })
      assert.equal(out.status, 'not-finished')
      assert.doesNotMatch(out.message ?? '', /the app opened/)
    }
    for (const out of [provider, page]) assert.doesNotMatch(out.message ?? '', /is open/)
  })
})

describe('the built-in card’s names are the app’s', () => {
  test('no server of the person’s is given one, whatever the case or the separators', () => {
    for (const name of [
      'App settings',
      'app_settings',
      'APP-SETTINGS',
      'get_app_settings',
      'set_app_setting',
      'run_app_action',
    ]) {
      assert.equal(isReservedServerName(name), true, name)
      const made = newServer(
        { name, url: 'https://x.example/mcp', auth: 'none', headers: [] },
        [],
        'i',
      )
      assert.ok('record' in made)
      assert.equal(isReservedServerName(made.record.name), false, made.record.name)
    }
    assert.equal(isReservedServerName('settings'), false)
    // A name already stored is only checked for its form: an old backup still reads.
    assert.equal(serverNameOf('app_settings', 'https://x.example/mcp', []), 'app_settings')
  })
})

describe('the switch is an ordinary setting', () => {
  test('on unless the person turned it off; what is off is kept by name', () => {
    assert.equal(parseSettings('{"v":5}').selfSettings, true)
    assert.deepEqual(parseSettings('{"v":5}').selfSettingsOff, [])
    const off = parseSettings('{"v":5,"selfSettings":false,"selfSettingsOff":["a","a",1]}')
    assert.deepEqual([off.selfSettings, off.selfSettingsOff], [false, ['a']])
  })
})
