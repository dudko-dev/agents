// The extension's entry: the agent in the extension host (`agent-runner.ts`), the local gateway it
// is served through (`gateway.ts`), the chat's webview view (`view.ts`), the keys in SecretStorage
// (`keys.ts`), the commands - and what only VS Code knows: Workspace Trust (a project's
// conventions, the write and git tools only when the workspace is trusted), the project's files
// read for its conventions (`conventions.ts`), the diff review and the WorkspaceEdit
// (`vscode-host.ts`), git (`vscode-git.ts`), the editor's context (`editor-context.ts`), the
// commands' terminals, the code's symbols and problems, review comments (`/review`).
import {
  WELCOMED_STATE,
  WHERE_HINT_STATE,
  entryTooltip,
  shouldOpenOnFirstRun,
  shouldShowWhereHint,
  statusBarEntryShown,
  whereHintText,
} from './entry-point.ts'
import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as vscode from 'vscode'
import type { AgentModel } from '@dudko.dev/agent'
import { createAgentRunner, type ApprovalMode, type ProjectConventions } from './agent-runner.ts'
import {
  EDITOR_FACT_KEYS,
  ALLOW_IGNORED,
  composePermissions,
  loadRootInstructions,
  loadSkills,
  nestedInstructions,
  readClaudeSettings,
  renderEditorFacts,
  renderInstructions,
  type ClaudeSettings,
  type ComposedPermissions,
  type InstructionSwitches,
} from './conventions.ts'
import { CONTEXT_SWITCH_KEYS, editorContextOf, type ContextSwitches } from './editor-context.ts'
import { createLocalGateway } from './gateway.ts'
import { COMMAND_LIMITS } from './tools/command-policy.ts'
import type { CommandSettings } from './tools/command-tools.ts'
import { shellOf } from './tools/process.ts'
import { createKeyStore } from './keys.ts'
import {
  PROVIDERS,
  PROVIDER_LABELS,
  isProvider,
  ownAddresses,
  type AgentSettings,
} from './providers.ts'
import { listModels } from './models.ts'
import { createSetup } from './setup.ts'
import { createSpeech } from './speech.ts'
import { createTranscriber } from './transcribe.ts'
import { carriesNativeAudio, createVoiceAudio, loadNativeAudio } from './native-audio.ts'
import { runAudioSelfTest } from './audio-self-test.ts'
import {
  readAloudEngineOf,
  voiceBargeInOf,
  voiceProvidersOf,
  voiceRecognitionOf,
} from './setup-names.ts'
import { createChatHistory } from './chat-history.ts'
import {
  CHAT_DB,
  chatWorkspaceOf,
  createStoredChatHistory,
  openChatStore,
  viewChats,
} from './chat-store.ts'
import { createVscodeMcp } from './vscode-mcp.ts'
import type { ClosedQuestion, ViewCommand } from './protocol.ts'
import { ChatViewProvider, VIEW_ID } from './view.ts'
import {
  createReviewer,
  createVscodeCodeHost,
  createVscodeCommandHost,
  createVscodeHost,
  createVscodeReviewHost,
  createVscodeWriteHost,
  editorSnapshot,
} from './vscode-host.ts'
import { createVscodeGitHost } from './vscode-git.ts'
import { createVscodeCodeIndex } from './vscode-index.ts'
import type { Embedder } from './index/code-index.ts'
import type { IndexStatus } from './index/manager.ts'

const approvalMode = (): ApprovalMode =>
  vscode.workspace.getConfiguration('dudkoAgent').get<string>('approval.mode') === 'read-only'
    ? 'read-only'
    : 'ask-writes'

/** `dudkoAgent.terminal.*` (user settings only: a workspace cannot choose the shell or the list). */
const commandSettings = (): CommandSettings => {
  const c = vscode.workspace.getConfiguration('dudkoAgent.terminal')
  const seconds = Number(c.get<number>('timeoutSeconds'))
  return {
    shell: shellOf(c.get<string>('shell')),
    timeoutSeconds: Math.min(
      Math.max(Number.isFinite(seconds) ? Math.round(seconds) : COMMAND_LIMITS.timeoutDefault, 1),
      COMMAND_LIMITS.timeoutMax,
    ),
    allowed: (c.get<unknown[]>('allowedCommands') ?? []).filter(
      (x): x is string => typeof x === 'string',
    ),
  }
}

const indexEnabled = (): boolean =>
  vscode.workspace.getConfiguration('dudkoAgent.codeIndex').get<boolean>('enabled') === true

const contextSwitches = (): ContextSwitches => {
  const c = vscode.workspace.getConfiguration('dudkoAgent')
  const out = {} as ContextSwitches
  for (const k of CONTEXT_SWITCH_KEYS) out[k] = c.get<boolean>(`context.${k}`) === true
  return out
}

const instructionSwitches = (): InstructionSwitches => {
  const c = vscode.workspace.getConfiguration('dudkoAgent.conventions')
  const on = (k: string) => c.get<boolean>(k) !== false
  return {
    claudeMd: on('claudeMd'),
    agentsMd: on('agentsMd'),
    copilot: on('copilotInstructions'),
    cursor: on('cursorRules'),
    gemini: on('geminiMd'),
  }
}

/** What was read of the project last (the report shows it). */
interface ConventionsReport {
  trusted: boolean
  instructions: string[]
  skills: { name: string; where: string }[]
  skipped: string[]
  permissions?: ComposedPermissions
  facts: boolean
}

/** A setting as the person's user settings give it: what a workspace sets is left out. */
const userSetting = (key: string): unknown => {
  const i = vscode.workspace.getConfiguration('dudkoAgent').inspect(key)
  return i?.globalValue ?? i?.defaultValue
}

/** The settings in use, each custom address only with the provider it was set for. */
const readAddresses = () => {
  const c = vscode.workspace.getConfiguration('dudkoAgent')
  const user = readStages((key) => userSetting(key) as string | undefined)
  const server = c.get<string>('openaiCompatible.baseUrl') ?? ''
  return ownAddresses(
    readStages((key) => c.get<string>(key)),
    user,
    server,
  )
}

const readSettings = (): AgentSettings => readAddresses().settings

const readStages = (get: (key: string) => string | undefined): AgentSettings => {
  const c = vscode.workspace.getConfiguration('dudkoAgent')
  const stage = (name: string) => ({
    provider: get(`${name}.provider`) ?? '',
    id: get(`${name}.id`) ?? '',
    baseUrl: c.get<string>(`${name}.baseUrl`) ?? '',
  })
  return {
    model: stage('model'),
    planner: stage('planner'),
    synthesizer: stage('synthesizer'),
    maxIterations: c.get<number>('maxIterations') ?? 6,
    contextWindow: c.get<number>('model.contextWindow') ?? 0,
  }
}

/** What `activate` returns: only in the extension's test mode, the seam the integration test uses. */
export interface TestApi {
  setModel(model: AgentModel | undefined): void
  handle(request: Request): Promise<Response>
  /** The review findings shown as comments now. */
  reviewComments(): { fsPath: string; line: number; body: string }[]
  /** The code index's embedder (a fake: consent taken as given), and its status now. */
  setIndexEmbedder(embedder: Embedder | undefined): void
  codeIndex(): IndexStatus
}

export const activate = (context: vscode.ExtensionContext): { testing?: TestApi } => {
  const keys = createKeyStore(context.secrets)
  const testing = context.extensionMode === vscode.ExtensionMode.Test
  let override: AgentModel | undefined
  const host = createVscodeHost()
  const reviewer = createReviewer()
  const commands = createVscodeCommandHost()
  const reviewComments = createVscodeReviewHost()
  let report: ConventionsReport | undefined

  /** The `.claude` settings' permissions (deny / ask only), when that switch is on. */
  const readPermissions = async (): Promise<ComposedPermissions | undefined> => {
    if (
      vscode.workspace.getConfiguration('dudkoAgent.conventions').get<boolean>('claudeSettings') ===
      false
    ) {
      return undefined
    }
    const folders = host.folders()
    const user = [
      await readClaudeSettings(
        path.join(os.homedir(), '.claude', 'settings.json'),
        '~/.claude/settings.json',
      ),
    ]
    const project: (ClaudeSettings | undefined)[] = []
    for (const f of folders) {
      for (const name of ['settings.json', 'settings.local.json']) {
        const shown = folders.length > 1 ? `${f.name}/.claude/${name}` : `.claude/${name}`
        project.push(await readClaudeSettings(path.join(f.path, '.claude', name), shown))
      }
    }
    // Deny / ask only: no allow from any file is applied (writes and git changes are asked).
    return composePermissions(
      user.filter((x): x is ClaudeSettings => !!x),
      project.filter((x): x is ClaudeSettings => !!x),
    )
  }

  /** The project's conventions, read in a trusted workspace when the agent is built. */
  const loadConventions = async (): Promise<ProjectConventions | undefined> => {
    if (!vscode.workspace.isTrusted) {
      report = {
        trusted: false,
        instructions: [],
        skills: [],
        skipped: [],
        facts: false,
      }
      return undefined
    }
    const c = vscode.workspace.getConfiguration('dudkoAgent.conventions')
    const folders = host.folders()
    const deny = host.denyPatterns()
    const switches = instructionSwitches()
    const files = await loadRootInstructions(folders, deny, switches)
    // The person's own skill folders: their USER setting only (a workspace cannot point here).
    const own = vscode.workspace.getConfiguration('dudkoAgent').inspect<unknown>('skills.folders')
    const ownFolders = Array.isArray(own?.globalValue)
      ? own.globalValue.filter((x): x is string => typeof x === 'string')
      : []
    const loaded = await loadSkills(
      folders,
      deny,
      {
        project: c.get<boolean>('projectSkills') !== false,
        user: c.get<boolean>('userSkills') !== false,
        folders: ownFolders,
      },
      os.homedir(),
    )
    const permissions = await readPermissions()
    let facts = ''
    if (c.get<boolean>('editorFacts') !== false) {
      for (const f of vscode.workspace.workspaceFolders ?? []) {
        const conf = vscode.workspace.getConfiguration(undefined, f.uri)
        // The workspace's own values only (its .vscode/settings.json), never the person's.
        const own = (key: string) => {
          const i = conf.inspect(key)
          return i?.workspaceFolderValue ?? i?.workspaceValue
        }
        const values: Record<string, unknown> = {}
        for (const k of EDITOR_FACT_KEYS) values[k] = own(k)
        const ex = own('files.exclude') as Record<string, unknown> | undefined
        const section = renderEditorFacts(
          values,
          Object.entries(ex ?? {})
            .filter(([, on]) => on === true)
            .map(([g]) => g),
        )
        if (section) {
          facts = section
          break
        }
      }
    }
    report = {
      trusted: true,
      instructions: files.map((f) => f.path),
      skills: loaded.sources,
      skipped: loaded.skipped,
      ...(permissions ? { permissions } : {}),
      facts: Boolean(facts),
    }
    const empty: ComposedPermissions = {
      rules: {},
      readDeny: [],
      writeDeny: [],
      commandDeny: [],
      commandAsk: [],
      ignored: [],
    }
    return {
      instructions: renderInstructions(files),
      facts,
      skills: loaded.skills,
      permissions: permissions ?? {
        ...empty,
        rules: { git_push: 'ask', run_command: 'ask', run_tests: 'ask' },
      },
      switches,
      nested: (folder, relative, seen) =>
        nestedInstructions(host.folders(), folder, relative, host.denyPatterns(), switches, seen),
    }
  }

  const currentContext = () =>
    editorContextOf(editorSnapshot(), contextSwitches(), host.folders(), host.denyPatterns())

  const codeIndex = createVscodeCodeIndex(context, {
    host,
    agentSettings: readSettings,
    key: (provider) => keys.get(provider),
    projectReadDeny: async () => (await readPermissions())?.readDeny ?? [],
  })
  const semantic = {
    enabled: () => indexEnabled(),
    search: codeIndex.manager.search,
  }

  let view: ChatViewProvider | undefined
  const config = () => vscode.workspace.getConfiguration('dudkoAgent')
  const setup = createSetup({
    read: (key) => config().get(key),
    userRead: userSetting,
    withheld: () => readAddresses().withheld,
    // The person's user settings only: a workspace's are never written from the chat.
    write: async (key, value) => {
      await config().update(key, value, vscode.ConfigurationTarget.Global)
    },
    keys,
    list: (provider, key, baseURL) =>
      listModels(provider, key, baseURL !== undefined ? { baseURL } : {}),
    changed: () => runner.invalidate(),
  })

  // The Listen button with a provider's voice: the setting picks it; the key is the chat's for that
  // provider, the address the one the person's own settings use that key at.
  const speech = createSpeech({
    engine: () => readAloudEngineOf(config().get('readAloud.engine')),
    voice: () => config().get<string>('readAloud.voice') ?? '',
    key: (provider) => keys.get(provider),
    baseUrlOf: setup.keyAddressOf,
    list: (provider, key, baseURL) =>
      listModels(provider, key, baseURL !== undefined ? { baseURL } : {}),
  })

  // Voice in the chat: the microphone and the loudspeaker are a native module of this build,
  // loaded at the first use (never at activation); who hears and who reads is the settings'.
  const nativePlace = {
    dir: path.join(context.extensionPath, 'dist', 'native'),
    platform: process.platform,
    arch: process.arch,
    // On a remote machine (SSH, a container, a codespace) the extension runs far from the
    // person's microphone.
    remote:
      vscode.env.remoteName !== undefined &&
      context.extension.extensionKind === vscode.ExtensionKind.Workspace,
  }
  const nativeAudio = () =>
    loadNativeAudio({ ...nativePlace, require: (file) => require(file) as unknown })
  // Without the module there is no voice here: no button, and the settings change nothing.
  const voiceOffered = carriesNativeAudio({ ...nativePlace, exists: existsSync })
  const voiceRefused = (): string | undefined => {
    if (!voiceOffered) return 'Voice is not part of this build for this system.'
    if (voiceRecognitionOf(config().get('voice.recognition')) === 'off') {
      return 'Voice is switched off in the settings.'
    }
    if (!vscode.workspace.isTrusted) return 'Voice needs a trusted workspace.'
    return undefined
  }
  const voiceAudio = createVoiceAudio({ load: nativeAudio })
  const voiceProviders = async () =>
    voiceProvidersOf({
      recognition: voiceRecognitionOf(config().get('voice.recognition')),
      readAloud: readAloudEngineOf(config().get('readAloud.engine')),
      keys: { openai: await keys.has('openai'), google: await keys.has('google') },
    })
  const transcriber = createTranscriber({
    provider: async () => (await voiceProviders()).stt,
    key: (provider) => keys.get(provider),
    baseUrlOf: setup.keyAddressOf,
    list: (provider, key, baseURL) =>
      listModels(provider, key, baseURL !== undefined ? { baseURL } : {}),
  })
  const voice = {
    audio: voiceAudio,
    transcriber,
    speechProvider: async () => (await voiceProviders()).tts,
    refused: voiceRefused,
    decide: (question: ClosedQuestion, signal: AbortSignal) => runner.decide(question, signal),
    info: async () => {
      const bargeIn = voiceBargeInOf(config().get('voice.bargeIn'))
      // Nothing to offer: no button. (The module is not loaded for this: the first use does.)
      if (!voiceOffered || voiceRecognitionOf(config().get('voice.recognition')) === 'off') {
        return { available: false, bargeIn }
      }
      const reason = voiceRefused() ?? voiceAudio.problem()
      if (reason) return { available: false, reason, bargeIn }
      const { stt, tts } = await voiceProviders()
      if (!stt || !tts) {
        return {
          available: false,
          reason:
            'Voice needs an OpenAI or a Google key: it writes down what you say and reads the answers. Add one in the ⚙.',
          bargeIn,
        }
      }
      return {
        available: true,
        recognition: PROVIDER_LABELS[stt],
        speech: PROVIDER_LABELS[tts],
        bargeIn,
      }
    },
  }
  const audioSelfTest = async () => {
    const loaded = nativeAudio()
    if ('reason' in loaded) {
      void vscode.window.showWarningMessage(loaded.reason)
      return
    }
    if (voiceAudio.active()) {
      void vscode.window.showWarningMessage('End the voice mode in the chat first.')
      return
    }
    const go = await vscode.window.showInformationMessage(
      'The audio self-test plays a tone and a voice-like sound for 5 seconds while the microphone records, then saves four files into a folder you pick. Nothing is sent anywhere.',
      { modal: true },
      'Pick a folder and start',
    )
    if (!go) return
    const [folder] =
      (await vscode.window.showOpenDialog({
        canSelectFiles: false,
        canSelectFolders: true,
        canSelectMany: false,
        openLabel: 'Save the recordings here',
      })) ?? []
    if (!folder) return
    try {
      const result = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: 'Audio self-test: recording…' },
        () => runAudioSelfTest({ addon: loaded.addon }),
      )
      for (const file of result.files) {
        await vscode.workspace.fs.writeFile(vscode.Uri.joinPath(folder, file.name), file.bytes)
      }
      const open = await vscode.window.showInformationMessage(
        `Audio self-test: the played sound is ${result.attenuationDb.toFixed(1)} dB quieter after echo cancellation. Four files were saved; README.txt says what to listen for.`,
        'Open README.txt',
      )
      if (open) {
        await vscode.window.showTextDocument(vscode.Uri.joinPath(folder, 'README.txt'))
      }
    } catch (err) {
      void vscode.window.showErrorMessage(
        `Audio self-test: ${err instanceof Error ? err.message : 'it failed'}`,
      )
    }
  }

  const mcp = createVscodeMcp(context, () => {
    runner.invalidate()
    view?.refreshSetup()
  })
  const runner = createAgentRunner({
    loadMcpServers: () => mcp.servers(),
    webSearch: () => config().get<boolean>('webSearch.enabled') === true,
    // On unless the person turned it off (a helper only ever has less than the chat's agent).
    subagents: () => config().get<boolean>('subagents') !== false,
    decision: () => ({
      model: config().get<string>('decisionModel'),
      threshold: config().get<number>('decisionThreshold'),
    }),
    autoModel: (provider) => setup.autoModel(provider),
    onSetupNeeded: () => view?.refreshSetup(),
    settings: readSettings,
    key: (provider) => keys.get(provider),
    host,
    trusted: () => vscode.workspace.isTrusted,
    approvalMode,
    write: createVscodeWriteHost(),
    review: (change) => reviewer.review(change),
    git: createVscodeGitHost(),
    commands,
    commandSettings,
    code: createVscodeCodeHost(),
    reviewComments,
    semantic,
    conventions: loadConventions,
    editorContext: currentContext,
    sandboxRoot: vscode.Uri.joinPath(context.globalStorageUri, 'runs').fsPath,
    ...(testing ? { modelOverride: () => override } : {}),
  })
  // The chats of this workspace: in the extension's database (one for every window, on the side
  // the extension runs on), in the workspace state in a container, where there is no `node:sqlite`
  // and when the database cannot be used. Opened at the first use (the chat's view, a turn that
  // ends), not here.
  const chatsDir = context.globalStorageUri.fsPath
  const inWorkspaceState = <T>(key: string) => ({
    get: () => context.workspaceState.get(key),
    set: (value: T) => context.workspaceState.update(key, value),
  })
  const identity = vscode.workspace.workspaceFile ?? vscode.workspace.workspaceFolders?.[0]?.uri
  const chats = createStoredChatHistory({
    open: () => openChatStore(chatsDir, vscode.env.remoteName),
    workspace: chatWorkspaceOf(identity?.toString(), inWorkspaceState('dudkoAgent.chatsWorkspace')),
    old: createChatHistory(inWorkspaceState('dudkoAgent.chats')),
    deletions: inWorkspaceState('dudkoAgent.chatsDeleted'),
    warn: (reason) =>
      void vscode.window.showWarningMessage(
        `Agent: the chat database cannot be used (${reason}). Until the window is reloaded, chats are kept in this workspace's state and those in the database are not listed. The file ${path.join(chatsDir, CHAT_DB)} is left in place.`,
      ),
  })
  context.subscriptions.push({ dispose: () => void chats.close().catch(() => {}) })
  const gateway = createLocalGateway({
    runTurn: runner.runTurn,
    onTurnEnded: (sessionId, turn) =>
      void chats
        .addTurn(sessionId, turn)
        .then(() => view?.refreshChats())
        .catch(() => {}),
  })

  /** The chat, shown and focused (in the Secondary Side Bar by default). */
  const openChat = async (): Promise<void> => {
    await vscode.commands.executeCommand(`${VIEW_ID}.focus`)
  }
  /** Keys are set in the chat: its settings panel, the Keys section. */
  const setApiKey = async (): Promise<void> => {
    await openChat()
    view?.showSettings()
  }

  const clearApiKey = async (): Promise<void> => {
    const held: { label: string; provider: (typeof PROVIDERS)[number] }[] = []
    for (const p of PROVIDERS)
      if (await keys.has(p)) held.push({ label: PROVIDER_LABELS[p], provider: p })
    if (held.length === 0) {
      void vscode.window.showInformationMessage('Agent: no API key is saved.')
      return
    }
    const picked = await vscode.window.showQuickPick(held, { title: 'Agent: remove which key?' })
    if (!picked || !isProvider(picked.provider)) return
    await keys.remove(picked.provider)
    runner.invalidate()
  }

  const openSettings = () =>
    void vscode.commands.executeCommand(
      'workbench.action.openSettings',
      '@ext:dudko-dev.dudko-agent',
    )

  /** "Agent: Review Changes": the chat opened, and `/review` sent in it (one read-only turn). */
  const reviewChanges = async (): Promise<void> => {
    await openChat()
    view?.review()
  }
  view = new ChatViewProvider(
    context,
    gateway.handle,
    (command: ViewCommand) => {
      if (command === 'setApiKey') void setApiKey()
      else if (command === 'editMcpServers')
        void vscode.commands.executeCommand('workbench.action.openSettingsJson', {
          revealSetting: { key: 'dudkoAgent.mcp.servers' },
        })
      else if (command === 'editSkillFolders')
        void vscode.commands.executeCommand(
          'workbench.action.openSettings',
          'dudkoAgent.skills.folders',
        )
      else openSettings()
    },
    currentContext,
    setup,
    {
      chats: viewChats(chats, gateway),
      speech,
      voice,
      mcp: {
        state: async () => ({ type: 'mcp', ...(await mcp.items(await runner.mcpTools())) }),
        enable: async (name, enabled) => {
          await mcp.enable(name, enabled)
        },
        signIn: (name) => mcp.signIn(name),
      },
    },
  )
  let contextTimer: ReturnType<typeof setTimeout> | undefined
  const contextChanged = () => {
    clearTimeout(contextTimer)
    contextTimer = setTimeout(() => view?.postContext(currentContext()), 250)
  }

  const showConventions = async (): Promise<void> => {
    if (!report) await loadConventions().catch(() => undefined)
    const r = report
    const lines = ['# Agent: what this workspace gives the agent', '']
    if (!r?.trusted) {
      lines.push(
        'The workspace is **not trusted** (Restricted Mode): the agent only reads; no project instruction, skill or settings file is read, no tool writes and git is off.',
      )
    } else {
      lines.push(
        `Approval mode: **${approvalMode()}**`,
        '',
        '## Instructions (as data, under a preamble)',
      )
      lines.push(...(r.instructions.length ? r.instructions.map((p) => `- ${p}`) : ['- none']))
      lines.push('', '## Skills')
      lines.push(
        ...(r.skills.length ? r.skills.map((s) => `- ${s.name} (${s.where})`) : ['- none']),
      )
      for (const s of r.skipped) lines.push(`- skipped: ${s}`)
      lines.push('', '## Permissions (.claude settings)')
      const perms = r.permissions
      if (!perms) lines.push('- not read (dudkoAgent.conventions.claudeSettings is off)')
      else {
        const rules = Object.entries(perms.rules)
        lines.push(...(rules.length ? rules.map(([t, p]) => `- ${t}: ${p}`) : ['- none']))
        for (const p of perms.readDeny) lines.push(`- never read: ${p}`)
        for (const p of perms.writeDeny) lines.push(`- never written: ${p}`)
        lines.push(`- allow rules: never applied - ${ALLOW_IGNORED}`)
        lines.push('', '## Ignored (never applied)')
        lines.push(...(perms.ignored.length ? perms.ignored.map((i) => `- ${i}`) : ['- nothing']))
      }
      lines.push('', '## Commands (run_command, run_tests)')
      lines.push('- every command is asked, on a card with its exact line (no "always allow")')
      for (const p of perms?.commandDeny ?? []) lines.push(`- refused: Bash(${p})`)
      for (const p of perms?.commandAsk ?? [])
        lines.push(`- always asked, even if on your own list: Bash(${p})`)
      const allowed = commandSettings().allowed
      lines.push(
        allowed.length
          ? `- run unasked (your own exact list, dudkoAgent.terminal.allowedCommands): ${allowed.map((a) => `\`${a}\``).join(', ')}`
          : '- run unasked: none (dudkoAgent.terminal.allowedCommands is empty)',
      )
      lines.push(`- shell: ${commandSettings().shell.label}`)
      lines.push('', `Editor facts from .vscode/settings.json: ${r.facts ? 'yes' : 'none'}`)
    }
    const doc = await vscode.workspace.openTextDocument({
      language: 'markdown',
      content: lines.join('\n'),
    })
    await vscode.window.showTextDocument(doc, { preview: true })
  }

  context.subscriptions.push(
    // The chat shown: only now does the code index start following the workspace.
    vscode.window.registerWebviewViewProvider(VIEW_ID, {
      resolveWebviewView: (v) => {
        void codeIndex.start()
        view.resolveWebviewView(v)
      },
    }),
    vscode.commands.registerCommand('dudkoAgent.newChat', () => {
      reviewComments.clear()
      return view?.newChat()
    }),
    vscode.commands.registerCommand('dudkoAgent.openChat', openChat),
    vscode.commands.registerCommand('dudkoAgent.mcpSignIn', async () => {
      const items = (await mcp.items({})).servers.filter((s) => s.oauth && s.enabled)
      if (items.length === 0) {
        void vscode.window.showInformationMessage(
          'Agent: no MCP server signs in with OAuth (dudkoAgent.mcp.servers, "oauth": true).',
        )
        return
      }
      const picked = await vscode.window.showQuickPick(
        items.map((s) => ({ label: s.name, description: s.label })),
        { title: 'Agent: sign in to which MCP server?' },
      )
      if (picked) await mcp.signIn(picked.label)
    }),
    vscode.commands.registerCommand('dudkoAgent.mcpForgetConsent', () => mcp.forgetConsent()),
    mcp,
    vscode.commands.registerCommand('dudkoAgent.reviewChanges', reviewChanges),
    vscode.commands.registerCommand('dudkoAgent.stopCommand', () => {
      // The host's set holds the background commands too; the runner's own are stopped with it.
      const n = Math.max(commands.stopAll(), runner.stopBackground())
      if (n === 0) void vscode.window.showInformationMessage('Agent: no command is running.')
    }),
    vscode.commands.registerCommand('dudkoAgent.clearReviewComments', () => reviewComments.clear()),
    vscode.commands.registerCommand('dudkoAgent.audioSelfTest', audioSelfTest),
    { dispose: () => voiceAudio.dispose() },
    vscode.commands.registerCommand('dudkoAgent.setApiKey', setApiKey),
    vscode.commands.registerCommand('dudkoAgent.clearApiKey', clearApiKey),
    vscode.commands.registerCommand('dudkoAgent.openSettings', openSettings),
    vscode.commands.registerCommand('dudkoAgent.showConventions', showConventions),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('dudkoAgent')) {
        runner.invalidate()
        contextChanged()
        view?.refreshSetup()
      }
    }),
    // Trust given: the next turn is built with the project's conventions and the writing tools.
    vscode.workspace.onDidGrantWorkspaceTrust(() => {
      runner.invalidate()
      view?.refreshSetup()
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => runner.invalidate()),
    reviewer,
    commands,
    reviewComments,
    codeIndex,
    // A convention file changed: read again on the next turn.
    ...[
      '**/{CLAUDE.md,AGENTS.md,GEMINI.md,.cursorrules}',
      '**/.github/copilot-instructions.md',
      '**/.cursor/rules/**',
      '**/.claude/**',
      '**/.agents/skills/**',
    ].map((glob) => {
      const w = vscode.workspace.createFileSystemWatcher(glob)
      w.onDidChange(() => runner.invalidate())
      w.onDidCreate(() => runner.invalidate())
      w.onDidDelete(() => runner.invalidate())
      return w
    }),
    vscode.window.onDidChangeActiveTextEditor(contextChanged),
    vscode.window.onDidChangeTextEditorSelection(contextChanged),
    vscode.languages.onDidChangeDiagnostics(contextChanged),
    vscode.window.tabGroups.onDidChangeTabs(contextChanged),
    context.secrets.onDidChange((e) => {
      if (e.key.startsWith('dudkoAgent.apiKey.')) {
        runner.invalidate()
        view?.refreshSetup()
      }
    }),
    {
      dispose: () => {
        clearTimeout(contextTimer)
        view?.dispose()
        gateway.close()
        void runner.dispose()
      },
    },
  )

  // Where the chat is, whatever is open: a status bar entry (the Secondary Side Bar is often
  // closed, and its icon is shown only while it is open), and the chat opened ONCE after the
  // install - never again, never in a test run.
  const entry = vscode.window.createStatusBarItem(
    'dudkoAgent.open',
    vscode.StatusBarAlignment.Right,
    100,
  )
  entry.name = 'Agent: Open Chat'
  entry.text = '$(comment-discussion) Agent'
  entry.command = 'dudkoAgent.openChat'
  // The tooltip names the model in use (no control in the chat's header: the models are in ⚙).
  const tooltipEntry = () => {
    const { provider, id } = readSettings().model
    entry.tooltip = entryTooltip(process.platform, { provider, id })
  }
  tooltipEntry()
  const showEntry = () => {
    if (statusBarEntryShown(vscode.workspace.getConfiguration('dudkoAgent').get('statusBar')))
      entry.show()
    else entry.hide()
  }
  showEntry()
  context.subscriptions.push(
    entry,
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('dudkoAgent.statusBar')) showEntry()
      if (e.affectsConfiguration('dudkoAgent.model')) tooltipEntry()
    }),
  )
  void (async () => {
    // Someone who set the chat up already (an update from a version without the mark) knows it.
    const setUp =
      !!readSettings().model.provider ||
      (await Promise.all(PROVIDERS.map((p) => keys.has(p)))).some(Boolean)
    if (shouldOpenOnFirstRun(context.globalState.get(WELCOMED_STATE), testing, setUp)) {
      await context.globalState.update(WELCOMED_STATE, true)
      await context.globalState.update(WHERE_HINT_STATE, true)
      await openChat()
      return
    }
    // Set up before (an update): told once where the chat is now - a notification, not a question.
    if (!shouldShowWhereHint(context.globalState.get(WHERE_HINT_STATE), testing, false)) return
    await context.globalState.update(WHERE_HINT_STATE, true)
    const open = 'Open Chat'
    const picked = await vscode.window.showInformationMessage(whereHintText(process.platform), open)
    if (picked === open) await openChat()
  })().catch(() => undefined)

  if (!testing) return {}
  return {
    testing: {
      setModel: (model) => {
        override = model
        runner.invalidate()
      },
      handle: gateway.handle,
      reviewComments: () => reviewComments.shown(),
      setIndexEmbedder: (embedder) => {
        codeIndex.setOverride(embedder)
        runner.invalidate()
      },
      codeIndex: () => codeIndex.manager.status(),
    },
  }
}

export const deactivate = (): void => {}
