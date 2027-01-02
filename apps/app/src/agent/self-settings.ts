/**
 * What the assistant may change about the app, declared for
 * `@dudko.dev/agent-web/host-settings`. The library makes the tools and asks the person before
 * every change; this module only says WHAT there is, reads it from the settings as stored and
 * writes it through the very functions Settings calls.
 *
 * Never declared, and no id of them exists: the approval mode, per-tool permissions, the consent
 * to an MCP server's skills, API keys and headers, "Delete everything", backup and restore,
 * budgets and limits, thinking, and this feature's own switch. A key is only ever typed by the
 * person, into the app's own form (`openProvider`, `openMcpForm`).
 */
import type {
  HostAction,
  HostActionOutcome,
  HostChoice,
  HostSetting,
  HostSettingsDeclaration,
  HostSettingsEntry,
} from '@dudko.dev/agent-web/host-settings'
import type { MessageKey } from '../i18n/en.ts'
import type { Translate } from '../i18n/format.ts'
import { LOCALES, type Locale } from '../i18n/detect.ts'
import { LOCALE_META } from '../i18n/meta.ts'
import { DEVICE_MODELS, type DeviceModelId } from '../device-models/models.ts'
import type { McpManager } from '../mcp/manager.ts'
import { CHAT_LANGUAGES } from '../voice-chat/logic.ts'
import {
  MCP_LIMITS,
  checkServerUrl,
  serverNameOf,
  type McpAuth,
  type McpProblem,
  type McpServerRecord,
} from '../mcp/servers.ts'
import { TIERS, type Tier } from '../models/families.ts'
import { canMakeImages } from '../models/image.ts'
import type { ProviderListing } from '../models/rank.ts'
import { acrossOn, type RoleModel, type RoleModels } from '../models/roles.ts'
import { eligibleModels } from '../models/tiers.ts'
import { PROVIDERS, newServerProvider, providerRows } from '../providers/registry.ts'
import { isServerProvider, type ProviderId } from '../providers/types.ts'
import {
  APPEARANCES,
  PICTURE_CHOICES,
  type AppSettings,
  type Appearance,
  type PictureChoice,
} from '../state/settings.ts'
import type { VoiceSettings } from '../state/use-voice.ts'
import { APPEARANCE_LABEL, PICTURE_LABEL, SEARCH_COST } from '../ui/settings/labels.ts'
import { TAB_LABEL, visibleTabs, type SettingsTab } from '../ui/settings/tabs.ts'
import { voicesOn } from '../voice-clone/own.ts'
import { CHAT_LANGUAGE_SETTING } from './chat-language.ts'
import type { ToolFeatures } from './features.ts'

/** The address an "add a server" form opens with: nothing else is ever prefilled. */
export interface McpPrefill {
  url: string
  name: string
}

/** What the app gives the declaration: what Settings shows, and what Settings calls. */
export interface SelfControls {
  /** The settings as stored now: every value is read from here. */
  stored: () => AppSettings
  connected: readonly ProviderId[]
  listings: readonly ProviderListing[]
  /** The roles' choices while the settings hold none of their own (`legacyRoleModels`). */
  roleChoices: RoleModels
  /** The language 'auto' stands for. */
  detected: Locale
  setAppearance: (appearance: Appearance) => void
  setLanguage: (language: 'auto' | Locale) => void | Promise<void>
  setChatModel: (choice: RoleModel | undefined) => void
  setAuto: (acrossAll: boolean) => void
  setRoleModel: (tier: Tier, choice: RoleModel | undefined) => void
  /** Who makes the pictures now, when a provider does. */
  imageProvider: ProviderId | undefined
  /** The model of pictures on this device that can run now. */
  deviceImage: DeviceModelId | undefined
  setImageProvider: (id: ProviderId | undefined) => void
  pickDeviceImage: (id: DeviceModelId) => void
  setPictures: (choice: PictureChoice) => void
  /** Who would search the web, when a connected provider can. */
  searchProvider: ProviderId | undefined
  setWebSearch: (on: boolean) => void
  voice: VoiceSettings
  setMemory: (on: boolean) => void
  setSubagents: (on: boolean) => void
  setFeatures: (patch: Partial<ToolFeatures>) => void
  setSkillsOff: (names: string[]) => void
  mcp: {
    records: () => readonly McpServerRecord[]
    manager: () => Promise<Pick<McpManager, 'add' | 'setEnabled' | 'remove' | 'getSnapshot'>>
    /** Whether this host can sign in with OAuth (`AppHost.features.mcpOAuth`). */
    oauth: boolean
  }
  /** The host's own Settings tab, when it has one. */
  hostTab: { label: string } | undefined
  /** The three that show a screen: false, and nothing shown, where text typed would be lost. */
  openSettings: (tab: SettingsTab) => boolean
  openProvider: (id: ProviderId) => boolean
  openMcpForm: (form: McpPrefill) => boolean
}

/** What only the chat knows. */
export interface SelfPage {
  /** The names of the skills offered now, built-in and the person's own. */
  skills: readonly string[]
  /** The browser's voices of the UI's language, and the one "Automatic" reads with. */
  deviceVoices: () => { auto: string | undefined; list: readonly HostChoice[] }
  /** The chat's own language (`chat-language.ts`) and what it is where the chat has none. */
  chatLanguage: {
    /** `'app'`: none of its own. */
    read: () => string
    write: (language: string) => void
    /** The app's interface language as speech takes it. */
    app: () => string
    /** The language the choices are named in. */
    locale: string
  }
}

export const SELF_ACTIONS = [
  { id: 'connect_mcp_server', label: 'self.connectMcp', text: 'self.connectMcpText' },
  { id: 'switch_mcp_server_off', label: 'self.serverOff', text: 'self.serverOffText' },
  { id: 'connect_provider', label: 'self.connectProvider', text: 'self.connectProviderText' },
  { id: 'open_settings', label: 'self.openSettings', text: 'self.openSettingsText' },
] as const satisfies readonly { id: string; label: MessageKey; text: MessageKey }[]

/** The rows of the built-in card (Settings → MCP servers), without making a tool. */
export const selfEntries = (t: Translate): HostSettingsEntry[] => [
  { name: 'get_app_settings', changes: false },
  { name: 'set_app_setting', changes: true },
  ...SELF_ACTIONS.map((a) => ({
    name: a.id,
    changes: true,
    label: t(a.label),
    description: t(a.text),
  })),
]

/** Why a server is not connected, for the model: fixed words, nothing a server sent. */
const failureOf = (problem: McpProblem | undefined): string => {
  switch (problem?.key) {
    case 'err.offline':
      return 'this device is offline'
    case 'mcp.err.timeout':
      return 'the server did not answer in time'
    case 'mcp.err.noAnswer':
    case 'mcp.err.corsHeaders':
      return 'no usable answer: a wrong address, or a server that refuses requests from a browser'
    case 'mcp.err.elsewhere':
      return 'the address redirects somewhere else'
    case 'mcp.err.status':
      return 'the server answered with an error'
    case 'mcp.err.limit':
      return 'the list of servers is full'
    case 'mcp.err.duplicate':
      return 'that server is already added'
    case 'mcp.err.notSaved':
      return 'the list could not be saved'
    default:
      return 'it could not be connected'
  }
}

const notFinished = (message: string): HostActionOutcome => ({ status: 'not-finished', message })

const connectServer = async (
  controls: SelfControls,
  url: string,
  name: string,
): Promise<HostActionOutcome> => {
  const manager = await controls.mcp.manager()
  const attempt = async (auth: McpAuth) => {
    const added = await manager.add({ name, url, auth, headers: [] })
    if ('problem' in added) return { id: undefined, problem: added.problem }
    const view = manager.getSnapshot().servers.find((s) => s.record.id === added.id)
    return { id: added.id, status: view?.status, problem: view?.problem }
  }
  const done: HostActionOutcome = {
    status: 'done',
    message: 'connected: its tools are there from the next message',
  }
  let got = await attempt('none')
  if (got.id === undefined) return notFinished(failureOf(got.problem))
  if (got.status === 'connected') return done
  await manager.remove(got.id)
  if (got.problem?.key !== 'mcp.err.unauthorized') return notFinished(failureOf(got.problem))
  if (controls.mcp.oauth) {
    got = await attempt('oauth')
    if (got.id !== undefined) {
      if (got.status === 'connected') return done
      if (got.status === 'needs-authorization') {
        return notFinished(
          controls.openSettings('mcp')
            ? 'added; it needs a sign-in: the app opened Settings → MCP servers, where the user presses "Sign in"'
            : 'added; it needs a sign-in: the user presses "Sign in" in Settings → MCP servers',
        )
      }
      await manager.remove(got.id)
    }
  }
  return notFinished(
    controls.openMcpForm({ url, name })
      ? 'the server needs a key: the app opened its own form with the address, the user fills it in there'
      : 'the server needs a key: the user adds it in Settings → MCP servers',
  )
}

const actionsOf = (t: Translate, c: () => SelfControls): HostAction[] => {
  const label = (id: (typeof SELF_ACTIONS)[number]['id']) =>
    t(SELF_ACTIONS.find((a) => a.id === id)!.label)
  const byUrl = (url: unknown) =>
    c()
      .mcp.records()
      .find((r) => r.url === url)
  const byName = (name: unknown) =>
    c()
      .mcp.records()
      .find((r) => r.name === name)
  const providerChoices = (): HostChoice[] =>
    providerRows(c().connected)
      .filter((id) => id === 'add-server' || !c().connected.includes(id))
      .map((id) => ({
        value: id,
        label: id === 'add-server' ? t('srv.add') : PROVIDERS[id].label,
      }))
  const pageChoices = (): HostChoice[] =>
    visibleTabs(c().connected, Boolean(c().hostTab)).map((tab) => ({
      value: tab,
      label: tab === 'host' ? (c().hostTab?.label ?? tab) : t(TAB_LABEL[tab]),
    }))
  const nameFor = (typed: string, url: string) =>
    serverNameOf(
      typed,
      url,
      c()
        .mcp.records()
        .map((r) => r.name),
      true,
    )
  return [
    {
      id: 'connect_mcp_server',
      label: label('connect_mcp_server'),
      description:
        "Add a remote MCP server by its address. A sign-in or a key is entered by the user in the app's own form.",
      input: {
        url: { type: 'url', description: "The server's address (https)" },
        name: {
          type: 'string',
          optional: true,
          maxLength: MCP_LIMITS.maxNameChars,
          description: 'A short name for it',
        },
      },
      note: t('self.connectMcpNote'),
      describe: (input) => {
        const checked = checkServerUrl(String(input.url))
        if ('problem' in checked) return { problem: 'that address cannot be used' }
        const existing = byUrl(checked.url)
        if (existing) return { problem: `that server is already added as "${existing.name}"` }
        if (c().mcp.records().length >= MCP_LIMITS.maxServers)
          return { problem: 'the list of servers is full' }
        return {
          lines: [
            { label: t('self.server'), value: nameFor(String(input.name ?? ''), checked.url) },
          ],
        }
      },
      run: (input) => connectServer(c(), String(input.url), String(input.name ?? '')),
      undo: {
        state: (input) => (byUrl(input.url) ? 'applied' : 'undone'),
        run: async (input) => {
          const record = byUrl(input.url)
          if (record) await (await c().mcp.manager()).remove(record.id)
        },
      },
    },
    {
      id: 'switch_mcp_server_off',
      label: label('switch_mcp_server_off'),
      description: 'Switch off one of the MCP servers: its tools are no longer offered.',
      input: {
        server: {
          type: 'choice',
          description: "The server's name",
          choices: () =>
            c()
              .mcp.records()
              .filter((r) => r.enabled)
              .map((r) => ({ value: r.name, label: r.name })),
        },
      },
      describe: (input) => {
        const record = byName(input.server)
        return record
          ? {
              lines: [
                { label: t('self.server'), value: record.name },
                { label: t('mcp.url'), value: record.url },
              ],
            }
          : { problem: 'no such server' }
      },
      run: async (input) => {
        const record = byName(input.server)
        if (!record) return notFinished('no such server')
        const problem = await (await c().mcp.manager()).setEnabled(record.id, false)
        return problem ? notFinished(failureOf(problem)) : { status: 'done' }
      },
      undo: {
        state: (input) => {
          const record = byName(input.server)
          return !record ? 'unavailable' : record.enabled ? 'undone' : 'applied'
        },
        run: async (input) => {
          const record = byName(input.server)
          if (record) await (await c().mcp.manager()).setEnabled(record.id, true)
        },
      },
    },
    {
      id: 'connect_provider',
      label: label('connect_provider'),
      description:
        "Open the app's form to connect a model provider; the user types the key there themselves.",
      input: {
        provider: { type: 'choice', description: 'Which provider', choices: providerChoices },
      },
      describe: (input) => ({
        lines: [
          {
            label: t('self.provider'),
            value: providerChoices().find((p) => p.value === input.provider)?.label ?? '',
          },
        ],
      }),
      run: (input) => {
        const id = String(input.provider)
        const shown = c().openProvider(
          id === 'add-server' ? newServerProvider() : (id as ProviderId),
        )
        return notFinished(
          shown
            ? 'the form is open: the user enters the key there'
            : 'the user is typing in another form: ask them to open this one themselves',
        )
      },
    },
    {
      id: 'open_settings',
      label: label('open_settings'),
      description: 'Show one page of Settings to the user.',
      input: { page: { type: 'choice', description: 'Which page', choices: pageChoices } },
      describe: (input) => ({
        lines: [
          {
            label: t('self.page'),
            value: pageChoices().find((p) => p.value === input.page)?.label ?? '',
          },
        ],
      }),
      run: (input) => {
        return c().openSettings(input.page as SettingsTab)
          ? { status: 'done', message: 'the page is open' }
          : notFinished('the user is typing in a form: ask them to open that page')
      },
    },
  ]
}

interface ModelChoice extends HostChoice {
  model: RoleModel
}

const modelKey = (m: RoleModel): string => `${m.provider}/${m.id}`

const settingsOf = (t: Translate, c: () => SelfControls, page: SelfPage): HostSetting[] => {
  const s = () => c().stored()

  const chatLanguageNow = () => {
    const own = page.chatLanguage.read()
    return own === 'app' ? page.chatLanguage.app() : own
  }

  // ── the models ──
  const listed = () => c().listings.filter((l) => c().connected.includes(l.provider))
  const found = (choice: RoleModel | undefined) =>
    choice &&
    listed()
      .find((l) => l.provider === choice.provider)
      ?.models.find((m) => m.id === choice.id)
  /** The connected providers' listed models, and `also` - the one in use, to go back to. */
  const models = (also: RoleModel | undefined): ModelChoice[] => {
    const several = c().connected.length > 1
    const row = (provider: ProviderId, id: string, name: string): ModelChoice => ({
      value: modelKey({ provider, id }),
      label: several ? `${name} · ${PROVIDERS[provider].label}` : name,
      model: { provider, id },
    })
    const out = listed().flatMap((l) =>
      eligibleModels(l.provider, l.models).map((m) => row(l.provider, m.id, m.label)),
    )
    const current = found(also)
    if (also && current && !out.some((o) => o.value === modelKey(also)))
      out.push(row(also.provider, also.id, current.label))
    return out
  }
  const auto = { value: 'auto', label: t('chat.auto') }
  const roleChoice = (tier: Tier) => (s().roleModels ?? c().roleChoices)[tier]
  const chatModel: HostSetting = {
    type: 'choice',
    id: 'chat_model',
    label: t('self.chatModel'),
    description:
      'The one model that answers in the chat; "auto" picks a model per role (model_smart, model_medium, model_cheap).',
    applies: 'next-message',
    choices: () => [
      auto,
      ...(c().connected.length > 1 ? [{ value: 'auto_across', label: t('chat.autoAcross') }] : []),
      ...models(s().chatModel),
    ],
    read: () => {
      const chosen = s().chatModel
      if (chosen && found(chosen)) return modelKey(chosen)
      return acrossOn(s().autoAcross, c().connected.length) ? 'auto_across' : 'auto'
    },
    write: (value) => {
      if (value === 'auto') return c().setAuto(false)
      if (value === 'auto_across') return c().setAuto(true)
      const picked = models(s().chatModel).find((m) => m.value === value)
      if (picked) c().setChatModel(picked.model)
    },
  }
  const roles: HostSetting[] = TIERS.map((tier) => ({
    type: 'choice',
    id: `model_${tier}`,
    label: t('self.roleModel', { role: t(`tiers.${tier}`) }),
    description: {
      smart: 'The model that plans and writes the answer, while chat_model is auto.',
      medium: 'The model that does the steps, while chat_model is auto.',
      cheap: 'The model for quick, simple steps, while chat_model is auto.',
    }[tier],
    applies: 'next-message' as const,
    choices: () => [auto, ...models(roleChoice(tier))],
    read: () => {
      const chosen = roleChoice(tier)
      return chosen && found(chosen) ? modelKey(chosen) : 'auto'
    },
    write: (value: string) => {
      if (value === 'auto') return c().setRoleModel(tier, undefined)
      const picked = models(roleChoice(tier)).find((m) => m.value === value)
      if (picked) c().setRoleModel(tier, picked.model)
    },
  }))

  // ── pictures ──
  const imageMaker = (): string => {
    const now = s()
    if (!now.imageGeneration) return 'off'
    if (now.imageEngine === 'device') return 'device'
    const chosen = now.roles.image
    return chosen && c().connected.includes(chosen) ? chosen : (c().imageProvider ?? 'off')
  }

  // ── read aloud ──
  const reader = (): 'provider' | 'clone' | 'model' | 'device' => {
    const v = c().voice
    if (v.readAloudEngine === 'provider' && v.tts.provider) return 'provider'
    if (v.readAloudEngine === 'clone' && v.cloneReady && v.deviceVoices.length > 0) return 'clone'
    if (v.readAloudEngine === 'model' && v.readModel) return 'model'
    return 'device'
  }
  const named = (names: readonly string[]) => names.map((n) => ({ value: n, label: n }))
  const voices = (): HostChoice[] => {
    const v = c().voice
    switch (reader()) {
      case 'provider': {
        const provider = v.tts.provider!
        const own = voicesOn(v.ownVoices, isServerProvider(provider) ? provider : undefined).map(
          (o) => o.name,
        )
        const built = PROVIDERS[provider].speech?.voices ?? []
        return named([...own, ...built.filter((n) => !own.includes(n))])
      }
      case 'clone':
        return named(v.deviceVoices.map((d) => d.name))
      case 'model':
        return named(DEVICE_MODELS[v.readModel!].voices ?? [])
      default: {
        const browser = page.deviceVoices()
        return [
          {
            value: 'auto',
            label: t('img.auto', { model: browser.auto ?? t('voice.voiceDefault') }),
          },
          ...browser.list,
        ]
      }
    }
  }
  const voice = (): string => {
    const v = c().voice
    const all = voices().map((o) => o.value)
    const kept = (stored: string | undefined, otherwise: string) =>
      stored && all.includes(stored) ? stored : otherwise
    switch (reader()) {
      case 'provider':
        return kept(s().speechVoice, v.tts.voice)
      case 'clone':
        return kept(s().cloneVoice, '')
      case 'model':
        return kept(s().readModelVoice, all[0] ?? '')
      default:
        return kept(s().deviceVoice, 'auto')
    }
  }
  const setVoice = (value: string): void => {
    const v = c().voice
    switch (reader()) {
      case 'provider':
        return v.onTtsVoice(value)
      case 'clone':
        return v.onCloneVoice(value || undefined)
      case 'model':
        return v.onReadModelVoice(value)
      default:
        return v.onDeviceVoice(value === 'auto' ? undefined : value)
    }
  }

  const toggle = (
    id: string,
    label: string,
    description: string,
    read: () => boolean,
    write: (on: boolean) => void,
    applies: 'now' | 'next-message' = 'next-message',
  ): HostSetting => ({ type: 'boolean', id, label, description, applies, read, write })

  return [
    {
      type: 'choice',
      id: 'appearance',
      label: t('set.appearance'),
      description: 'The look of the app.',
      choices: APPEARANCES.map((value) => ({ value, label: t(APPEARANCE_LABEL[value]) })),
      read: () => s().appearance,
      write: (value) => c().setAppearance(value as Appearance),
    },
    {
      type: 'choice',
      id: 'language',
      label: t('set.language'),
      description: "The app's language.",
      choices: () => [
        {
          value: 'auto',
          label: t('set.languageAuto', { language: LOCALE_META[c().detected].name }),
        },
        ...LOCALES.map((l) => ({ value: l, label: LOCALE_META[l].name })),
      ],
      read: () => s().language,
      write: (value) => c().setLanguage(value as 'auto' | Locale),
    },
    {
      type: 'choice',
      id: CHAT_LANGUAGE_SETTING,
      label: t('self.chatLanguage'),
      description:
        'The language THIS CHAT speaks and listens in: voice recognition and reading aloud. The ' +
        'value is a BCP-47 tag. Change it only when the person asks to speak or hear another ' +
        'language - not because one message or one heard phrase was in another. Other chats and ' +
        "the app's language stay.",
      choices: () => {
        const names = new Intl.DisplayNames([page.chatLanguage.locale], { type: 'language' })
        const now = chatLanguageNow()
        return [...new Set([...CHAT_LANGUAGES, now])].map((value) => ({
          value,
          label: names.of(value) ?? value,
        }))
      },
      read: () => chatLanguageNow(),
      write: (value) => page.chatLanguage.write(value),
    },
    chatModel,
    ...roles,
    {
      type: 'choice',
      id: 'image_maker',
      label: t('img.title'),
      description: 'Who makes pictures, or "off".',
      applies: 'next-message',
      choices: () => [
        { value: 'off', label: t('img.off') },
        ...c()
          .connected.filter((id) => canMakeImages(id, c().listings))
          .map((id) => ({ value: id, label: PROVIDERS[id].label })),
        ...(c().deviceImage ? [{ value: 'device', label: t('od.title') }] : []),
      ],
      read: imageMaker,
      write: (value) => {
        if (value === 'off') return c().setImageProvider(undefined)
        if (value === 'device') {
          const id = c().deviceImage
          if (id) c().pickDeviceImage(id)
          return
        }
        c().setImageProvider(value as ProviderId)
      },
    },
    {
      type: 'choice',
      id: 'pictures',
      label: t('img.pictures'),
      description: 'When the user asks for a picture: ask, generate one, or draw it.',
      applies: 'next-message',
      choices: PICTURE_CHOICES.map((value) => ({ value, label: t(PICTURE_LABEL[value]) })),
      read: () => s().pictures,
      write: (value) => c().setPictures(value as PictureChoice),
    },
    {
      type: 'boolean',
      id: 'web_search',
      label: t('search.on'),
      description: 'Web search. It can cost money.',
      applies: 'next-message',
      note: (on) => {
        const provider = c().searchProvider
        const cost = provider ? SEARCH_COST[provider] : undefined
        return on && cost ? t(cost) : undefined
      },
      check: (on) =>
        on && !c().searchProvider ? 'no connected provider can search the web' : undefined,
      read: () => s().webSearch,
      write: (on) => c().setWebSearch(on),
    },
    toggle(
      'read_aloud',
      t('voice.read'),
      'A Listen button on each answer.',
      () => s().readAloud,
      (on) => c().voice.onReadAloud(on),
      'now',
    ),
    {
      type: 'choice',
      id: 'voice',
      label: t('voice.voice'),
      description: 'The voice that reads answers aloud, of the reader chosen in Settings.',
      choices: voices,
      read: voice,
      write: setVoice,
    },
    toggle(
      'dictation',
      t('voice.dictation'),
      'The microphone in the message box.',
      () => s().dictation,
      (on) => c().voice.onDictation(on),
      'now',
    ),
    toggle(
      'memory',
      t('mem.on'),
      'Keeping notes about the user between chats.',
      () => s().memory,
      (on) => c().setMemory(on),
    ),
    toggle(
      'helper_agents',
      t('set.subagents'),
      'Starting helper agents for parts of a task.',
      () => s().subagents,
      (on) => c().setSubagents(on),
    ),
    toggle(
      'run_js',
      t('set.runJs'),
      'The tool that runs JavaScript in a sandbox.',
      () => s().runJs,
      (on) => c().setFeatures({ runJs: on }),
    ),
    toggle(
      'sql_tables',
      t('set.runSql'),
      'The tools for SQL tables.',
      () => s().runSql,
      (on) => c().setFeatures({ runSql: on }),
    ),
    toggle(
      'files',
      t('set.workspace'),
      'The files kept in this browser and their tools.',
      () => s().workspace,
      (on) => c().setFeatures({ workspace: on }),
    ),
    ...page.skills
      .map((name) => ({ name, id: `skill.${name}` }))
      // A setting's id: letters, digits, `_`, `.`, `-`, at most 64.
      .filter(({ id }) => /^[a-z][a-z0-9_.-]{0,63}$/i.test(id))
      .map(({ name, id }) =>
        toggle(
          id,
          t('self.skill', { name }),
          'A skill on or off.',
          () => !s().skillsOff.includes(name),
          (on) => {
            const rest = s().skillsOff.filter((n) => n !== name)
            c().setSkillsOff(on ? rest : [...rest, name])
          },
        ),
      ),
  ]
}

/**
 * The app's declaration. Made once per UI language and list of skills: the values and the lists
 * are read through `controls` at each use, so nothing here goes stale between.
 */
export const selfDeclaration = (
  t: Translate,
  controls: () => SelfControls,
  page: SelfPage,
): HostSettingsDeclaration => ({
  settings: settingsOf(t, controls, page),
  actions: actionsOf(t, controls),
})
