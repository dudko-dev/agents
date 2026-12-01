// The extension's entry: the agent in the extension host (`agent-runner.ts`), the local gateway it
// is served through (`gateway.ts`), the chat's webview view (`view.ts`), the keys in SecretStorage
// (`keys.ts`), the commands - and what only VS Code knows: Workspace Trust (a project's
// conventions, the write and git tools only when the workspace is trusted), the project's files
// read for its conventions (`conventions.ts`), the diff review and the WorkspaceEdit
// (`vscode-host.ts`), git (`vscode-git.ts`), the editor's context (`editor-context.ts`).
import os from 'node:os'
import path from 'node:path'
import * as vscode from 'vscode'
import type { AgentModel } from '@dudko.dev/agent'
import { createAgentRunner, type ApprovalMode, type ProjectConventions } from './agent-runner.ts'
import {
  EDITOR_FACT_KEYS,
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
import { createKeyStore } from './keys.ts'
import { PROVIDERS, PROVIDER_LABELS, isProvider, type AgentSettings } from './providers.ts'
import { ChatViewProvider, VIEW_ID } from './view.ts'
import {
  createReviewer,
  createVscodeHost,
  createVscodeWriteHost,
  editorSnapshot,
} from './vscode-host.ts'
import { createVscodeGitHost } from './vscode-git.ts'

const approvalMode = (): ApprovalMode =>
  vscode.workspace.getConfiguration('dudkoAgent').get<string>('approval.mode') === 'read-only'
    ? 'read-only'
    : 'ask-writes'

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
  wideningApplied: boolean
  facts: boolean
}

const WIDENING_STATE = 'dudkoAgent.wideningAnswer'

const readSettings = (): AgentSettings => {
  const c = vscode.workspace.getConfiguration('dudkoAgent')
  const stage = (name: string) => ({
    provider: c.get<string>(`${name}.provider`) ?? '',
    id: c.get<string>(`${name}.id`) ?? '',
    baseUrl: c.get<string>(`${name}.baseUrl`) ?? '',
  })
  return {
    model: stage('model'),
    planner: stage('planner'),
    synthesizer: stage('synthesizer'),
    maxIterations: c.get<number>('maxIterations') ?? 6,
  }
}

/** What `activate` returns: only in the extension's test mode, the seam the integration test uses. */
export interface TestApi {
  setModel(model: AgentModel | undefined): void
  handle(request: Request): Promise<Response>
}

export const activate = (context: vscode.ExtensionContext): { testing?: TestApi } => {
  const keys = createKeyStore(context.secrets)
  const testing = context.extensionMode === vscode.ExtensionMode.Test
  let override: AgentModel | undefined
  const host = createVscodeHost()
  const reviewer = createReviewer()
  let report: ConventionsReport | undefined

  /** The project's conventions, read in a trusted workspace when the agent is built. */
  const loadConventions = async (): Promise<ProjectConventions | undefined> => {
    if (!vscode.workspace.isTrusted) {
      report = {
        trusted: false,
        instructions: [],
        skills: [],
        skipped: [],
        wideningApplied: false,
        facts: false,
      }
      return undefined
    }
    const c = vscode.workspace.getConfiguration('dudkoAgent.conventions')
    const folders = host.folders()
    const deny = host.denyPatterns()
    const switches = instructionSwitches()
    const files = await loadRootInstructions(folders, deny, switches)
    const loaded = await loadSkills(
      folders,
      deny,
      {
        project: c.get<boolean>('projectSkills') !== false,
        user: c.get<boolean>('userSkills') !== false,
      },
      os.homedir(),
    )
    let permissions: ComposedPermissions | undefined
    let wideningApplied = false
    if (c.get<boolean>('claudeSettings') !== false) {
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
      const u = user.filter((x): x is ClaudeSettings => !!x)
      const p = project.filter((x): x is ClaudeSettings => !!x)
      permissions = composePermissions(u, p, false)
      if (permissions.widening.length) {
        // A project's "allow" is applied only once the person said yes to that exact list.
        const key = JSON.stringify(permissions.widening)
        const held = context.workspaceState.get<{ key: string; allowed: boolean }>(WIDENING_STATE)
        let allowed = held?.key === key ? held.allowed : undefined
        if (allowed === undefined) {
          const yes = 'Allow for this workspace'
          const choice = await vscode.window.showWarningMessage(
            `This project's .claude settings would let the agent run ${permissions.widening.join(', ')} without asking you.`,
            {
              modal: true,
              detail:
                'Without your yes, each of these calls is asked in the chat as usual. You can change your mind with "Agent: Reset Project Permissions".',
            },
            yes,
          )
          allowed = choice === yes
          await context.workspaceState.update(WIDENING_STATE, { key, allowed })
        }
        if (allowed) {
          permissions = composePermissions(u, p, true)
          wideningApplied = true
        }
      }
    }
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
      wideningApplied,
      facts: Boolean(facts),
    }
    const empty: ComposedPermissions = {
      rules: {},
      readDeny: [],
      writeDeny: [],
      widening: [],
      ignored: [],
    }
    return {
      instructions: renderInstructions(files),
      facts,
      skills: loaded.skills,
      permissions: permissions ?? { ...empty, rules: { git_push: 'ask' } },
      switches,
      nested: (folder, relative, seen) =>
        nestedInstructions(host.folders(), folder, relative, host.denyPatterns(), switches, seen),
    }
  }

  const currentContext = () =>
    editorContextOf(editorSnapshot(), contextSwitches(), host.folders(), host.denyPatterns())

  const runner = createAgentRunner({
    settings: readSettings,
    key: (provider) => keys.get(provider),
    host,
    trusted: () => vscode.workspace.isTrusted,
    approvalMode,
    write: createVscodeWriteHost(),
    review: (change) => reviewer.review(change),
    git: createVscodeGitHost(),
    conventions: loadConventions,
    editorContext: currentContext,
    sandboxRoot: vscode.Uri.joinPath(context.globalStorageUri, 'runs').fsPath,
    ...(testing ? { modelOverride: () => override } : {}),
  })
  const gateway = createLocalGateway({ runTurn: runner.runTurn })

  const setApiKey = async (): Promise<void> => {
    const current = readSettings().model.provider
    const picked = await vscode.window.showQuickPick(
      PROVIDERS.map((p) => ({
        label: PROVIDER_LABELS[p],
        description: p === current ? 'in use' : '',
        provider: p,
      })),
      { title: 'Agent: the provider whose key to set' },
    )
    if (!picked) return
    const key = await vscode.window.showInputBox({
      title: `Agent: API key for ${picked.label}`,
      prompt: "Kept in VS Code's secret storage (your OS keychain), sent only to that provider.",
      password: true,
      ignoreFocusOut: true,
      validateInput: (v) => (v.trim() && !/\s/.test(v.trim()) ? undefined : 'One word, no spaces'),
    })
    if (key === undefined) return
    await keys.set(picked.provider, key)
    runner.invalidate()
    void vscode.window.showInformationMessage(`Agent: the ${picked.label} key is saved.`)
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
    void vscode.commands.executeCommand('workbench.action.openSettings', '@ext:dudko-dev.agent')

  const view = new ChatViewProvider(
    context,
    gateway.handle,
    (command) => (command === 'setApiKey' ? void setApiKey() : openSettings()),
    currentContext,
  )
  let contextTimer: ReturnType<typeof setTimeout> | undefined
  const contextChanged = () => {
    clearTimeout(contextTimer)
    contextTimer = setTimeout(() => view.postContext(currentContext()), 250)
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
        if (perms.widening.length) {
          lines.push(
            `- the project would allow without asking: ${perms.widening.join(', ')} - ${r.wideningApplied ? 'you allowed it' : 'NOT applied (still asked)'}`,
          )
        }
        lines.push('', '## Ignored (never applied)')
        lines.push(...(perms.ignored.length ? perms.ignored.map((i) => `- ${i}`) : ['- nothing']))
      }
      lines.push('', `Editor facts from .vscode/settings.json: ${r.facts ? 'yes' : 'none'}`)
    }
    const doc = await vscode.workspace.openTextDocument({
      language: 'markdown',
      content: lines.join('\n'),
    })
    await vscode.window.showTextDocument(doc, { preview: true })
  }

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(VIEW_ID, view),
    vscode.commands.registerCommand('dudkoAgent.newChat', () => view.newChat()),
    vscode.commands.registerCommand('dudkoAgent.setApiKey', setApiKey),
    vscode.commands.registerCommand('dudkoAgent.clearApiKey', clearApiKey),
    vscode.commands.registerCommand('dudkoAgent.openSettings', openSettings),
    vscode.commands.registerCommand('dudkoAgent.showConventions', showConventions),
    vscode.commands.registerCommand('dudkoAgent.resetProjectPermissions', async () => {
      await context.workspaceState.update(WIDENING_STATE, undefined)
      runner.invalidate()
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('dudkoAgent')) {
        runner.invalidate()
        contextChanged()
      }
    }),
    // Trust given: the next turn is built with the project's conventions and the writing tools.
    vscode.workspace.onDidGrantWorkspaceTrust(() => runner.invalidate()),
    vscode.workspace.onDidChangeWorkspaceFolders(() => runner.invalidate()),
    reviewer,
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
      if (e.key.startsWith('dudkoAgent.apiKey.')) runner.invalidate()
    }),
    {
      dispose: () => {
        clearTimeout(contextTimer)
        view.dispose()
        gateway.close()
        void runner.dispose()
      },
    },
  )

  if (!testing) return {}
  return {
    testing: {
      setModel: (model) => {
        override = model
        runner.invalidate()
      },
      handle: gateway.handle,
    },
  }
}

export const deactivate = (): void => {}
