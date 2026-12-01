// The extension's entry: the agent in the extension host (`agent-runner.ts`), the local gateway it
// is served through (`gateway.ts`), the chat's webview view (`view.ts`), the keys in SecretStorage
// (`keys.ts`) and the commands.
import * as vscode from 'vscode'
import type { AgentModel } from '@dudko.dev/agent'
import { createAgentRunner } from './agent-runner.ts'
import { createLocalGateway } from './gateway.ts'
import { createKeyStore } from './keys.ts'
import { PROVIDERS, PROVIDER_LABELS, isProvider, type AgentSettings } from './providers.ts'
import { ChatViewProvider, VIEW_ID } from './view.ts'
import { createVscodeHost } from './vscode-host.ts'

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
  const runner = createAgentRunner({
    settings: readSettings,
    key: (provider) => keys.get(provider),
    host: createVscodeHost(),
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

  const view = new ChatViewProvider(context, gateway.handle, (command) =>
    command === 'setApiKey' ? void setApiKey() : openSettings(),
  )

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(VIEW_ID, view),
    vscode.commands.registerCommand('dudkoAgent.newChat', () => view.newChat()),
    vscode.commands.registerCommand('dudkoAgent.setApiKey', setApiKey),
    vscode.commands.registerCommand('dudkoAgent.clearApiKey', clearApiKey),
    vscode.commands.registerCommand('dudkoAgent.openSettings', openSettings),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('dudkoAgent')) runner.invalidate()
    }),
    context.secrets.onDidChange((e) => {
      if (e.key.startsWith('dudkoAgent.apiKey.')) runner.invalidate()
    }),
    {
      dispose: () => {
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
