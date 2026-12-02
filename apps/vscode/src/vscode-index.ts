// The code index in VS Code: its settings (`dudkoAgent.codeIndex.*`), the consent prompt (a modal,
// once per embedding model, remembered in the global state), the status bar item (progress while
// it builds, what it holds, why it is off), the commands ("Rebuild Code Index", "Clear Code
// Index"), and the incremental updates - a FileSystemWatcher (saves, creates, deletes, changes made
// outside the editor) and the editor's renames. The index itself is `src/index/` (no `vscode`).
import * as vscode from 'vscode'
import type { AgentSettings, ProviderId } from './providers.ts'
import type { Embedder } from './index/code-index.ts'
import { INDEX_FILE_KB, type IndexSettings } from './index/embedder.ts'
import { createIndexManager, type IndexManager, type IndexStatus } from './index/manager.ts'
import { MB, modelMegabytes } from './index/device/catalog.ts'
import { createDeviceRuntime } from './index/device/runtime.ts'
import type { WorkspaceHost } from './tools/workspace-tools.ts'
import { documentOutline } from './vscode-host.ts'

const CONSENT_STATE = 'dudkoAgent.codeIndex.consented'
/** More changes than this in one go (a branch switch): a whole pass instead (by hash: cheap). */
const BULK_CHANGES = 300
const DEBOUNCE_MS = 1000

export const indexSettings = (): IndexSettings => {
  const c = vscode.workspace.getConfiguration('dudkoAgent.codeIndex')
  return {
    enabled: c.get<boolean>('enabled') === true,
    provider: c.get<string>('provider') ?? '',
    model: c.get<string>('model') ?? '',
    baseUrl: c.get<string>('baseUrl') ?? '',
    maxFileKb: c.get<number>('maxFileKb') ?? INDEX_FILE_KB.default,
  }
}

export interface VscodeCodeIndex extends vscode.Disposable {
  manager: IndexManager
  /** Tests (`ExtensionMode.Test` only): a fake embedder, consent taken as given. */
  setOverride(embedder: Embedder | undefined): void
  /** Start following the workspace (the chat was opened, or the index asked for by a command). */
  start(): void
}

export const createVscodeCodeIndex = (
  context: vscode.ExtensionContext,
  opts: {
    host: WorkspaceHost
    agentSettings: () => AgentSettings
    key: (provider: ProviderId) => Promise<string | undefined>
    /** A project's `Read(…)` deny rules (trusted workspaces): never embedded either. */
    projectReadDeny: () => Promise<readonly string[]>
  },
): VscodeCodeIndex => {
  let override: Embedder | undefined
  let extraDeny: readonly string[] = []
  const item = vscode.window.createStatusBarItem(
    'dudkoAgent.codeIndex',
    vscode.StatusBarAlignment.Right,
    50,
  )
  item.name = 'Agent: Code Index'
  item.command = 'dudkoAgent.codeIndexMenu'

  const show = (s: IndexStatus) => {
    if (s.state === 'off') {
      item.hide()
      return
    }
    const icon =
      s.state === 'building'
        ? '$(sync~spin)'
        : s.state === 'ready'
          ? '$(database)'
          : s.state === 'error'
            ? '$(warning)'
            : '$(circle-slash)'
    item.text =
      s.state === 'building'
        ? `${icon} Indexing${s.total ? ` ${s.done ?? 0}/${s.total}` : '…'}`
        : s.state === 'ready'
          ? `${icon} ${s.files} files`
          : `${icon} Code index`
    item.tooltip = new vscode.MarkdownString().appendText(
      `${s.message}\n\nClick for the code index's commands.`,
    )
    item.show()
  }

  const consented = () => context.globalState.get<string[]>(CONSENT_STATE) ?? []
  // The model on this device: kept in the extension's global storage, run from its own dist/.
  const device = createDeviceRuntime({
    root: vscode.Uri.joinPath(context.globalStorageUri, 'device-models').fsPath,
    distDir: vscode.Uri.joinPath(context.extensionUri, 'dist', 'device').fsPath,
    withProgress: (title, work) =>
      Promise.resolve(
        vscode.window.withProgress(
          { location: vscode.ProgressLocation.Notification, title, cancellable: true },
          async (progress, token) => {
            const ctrl = new AbortController()
            const sub = token.onCancellationRequested(() => ctrl.abort())
            let shown = 0
            try {
              await work((loaded, total) => {
                const pct = total ? (loaded / total) * 100 : 0
                progress.report({
                  increment: pct - shown,
                  message: `${(loaded / MB).toFixed(1)} of ${(total / MB).toFixed(1)} MB`,
                })
                shown = pct
              }, ctrl.signal)
            } finally {
              sub.dispose()
            }
          },
        ),
      ),
  })
  const manager = createIndexManager({
    settings: indexSettings,
    agentSettings: opts.agentSettings,
    trusted: () => vscode.workspace.isTrusted,
    key: opts.key,
    source: {
      folders: opts.host.folders,
      denyPatterns: () => [...opts.host.denyPatterns(), ...extraDeny],
      listFiles: (folder, req) => opts.host.listFiles(folder, req),
      outline: (realPath) => documentOutline(realPath),
    },
    storageRoot: vscode.Uri.joinPath(context.globalStorageUri, 'code-index').fsPath,
    consent: {
      granted: (id) => override !== undefined || consented().includes(id),
      ask: async (who, id, onDevice) => {
        const yes = onDevice ? 'Download and index' : 'Index and send'
        const picked = await vscode.window.showWarningMessage(
          'Agent: build a code index of this workspace?',
          {
            modal: true,
            detail: onDevice
              ? `To search the code by meaning, a model runs on this computer: ${onDevice.model} (${onDevice.size}) is downloaded ONCE from huggingface.co (Hugging Face) into the extension's storage, checked byte for byte against the size and hash pinned in the extension, and kept for next time. That download is the only thing that goes over the network: the code itself never leaves this computer, no key is used, and the vectors stay in the extension's storage.\n\nNever indexed: files on the deny list (dudkoAgent.files.deny) or a project's Read deny rules, files .gitignore or files.exclude leave out, dependencies and build output (node_modules, dist…), generated, binary and large files.\n\nYou can clear the index at any time ("Agent: Clear Code Index") or turn it off (dudkoAgent.codeIndex.enabled).`
              : `To search the code by meaning, the text of the workspace's source files - in chunks, a function or a class at a time - is sent to ${who} to be embedded, with your API key for it. Nothing else is sent anywhere; the vectors stay on this computer (the extension's storage).\n\nNever sent: files on the deny list (dudkoAgent.files.deny) or a project's Read deny rules, files .gitignore or files.exclude leave out, dependencies and build output (node_modules, dist…), generated, binary and large files.\n\nYou can clear it at any time ("Agent: Clear Code Index") or turn it off (dudkoAgent.codeIndex.enabled).`,
          },
          yes,
        )
        if (picked !== yes) return false
        await context.globalState.update(CONSENT_STATE, [...new Set([...consented(), id])])
        return true
      },
    },
    override: () => override,
    device,
    onStatus: show,
  })

  const withDeny = async <T>(work: () => Promise<T>): Promise<T> => {
    extraDeny = vscode.workspace.isTrusted ? await opts.projectReadDeny().catch(() => []) : []
    return work()
  }
  // Nothing before `start()`: the extension activates at startup in every window (for its status
  // bar entry), and the index must not list a project, ask, or send a file to an embeddings
  // provider for a person who has not opened the chat.
  let started = false
  const refresh = (ask: boolean) => {
    if (started) void withDeny(() => manager.refresh({ ask }))
  }

  // Changes on disk, gathered and sent in one go.
  let changed = new Set<string>()
  let deleted = new Set<string>()
  let timer: ReturnType<typeof setTimeout> | undefined
  const flush = () => {
    timer = undefined
    const c = [...changed]
    const d = [...deleted]
    changed = new Set()
    deleted = new Set()
    if (c.length + d.length > BULK_CHANGES) refresh(false)
    else if (c.length || d.length) manager.update({ changed: c, deleted: d })
  }
  const later = () => {
    clearTimeout(timer)
    timer = setTimeout(flush, DEBOUNCE_MS)
  }
  const onChanged = (uri: vscode.Uri) => {
    if (uri.scheme !== 'file') return
    deleted.delete(uri.fsPath)
    changed.add(uri.fsPath)
    later()
  }
  const onDeleted = (uri: vscode.Uri) => {
    if (uri.scheme !== 'file') return
    changed.delete(uri.fsPath)
    deleted.add(uri.fsPath)
    later()
  }
  const watcher = vscode.workspace.createFileSystemWatcher('**/*')

  const menu = async () => {
    const s = manager.status()
    const picked = await vscode.window.showQuickPick(
      [
        { label: 'Rebuild Code Index', command: 'dudkoAgent.rebuildCodeIndex' },
        { label: 'Clear Code Index', command: 'dudkoAgent.clearCodeIndex' },
        {
          label: 'Code Index Settings',
          command: 'workbench.action.openSettings',
          arg: 'dudkoAgent.codeIndex',
        },
      ],
      { title: `Agent: ${s.message}` },
    )
    if (picked) await vscode.commands.executeCommand(picked.command, picked.arg)
  }

  const disposables: vscode.Disposable[] = [
    item,
    watcher,
    watcher.onDidCreate(onChanged),
    watcher.onDidChange(onChanged),
    watcher.onDidDelete(onDeleted),
    vscode.workspace.onDidRenameFiles((e) => {
      for (const f of e.files) {
        onDeleted(f.oldUri)
        onChanged(f.newUri)
      }
    }),
    vscode.commands.registerCommand('dudkoAgent.rebuildCodeIndex', async () => {
      start()
      if (!indexSettings().enabled) {
        const on = 'Turn it on'
        const picked = await vscode.window.showInformationMessage(
          'Agent: the code index is off (dudkoAgent.codeIndex.enabled).',
          on,
        )
        if (picked !== on) return
        // Turning it on triggers a refresh (configuration change) that asks the consent.
        await vscode.workspace
          .getConfiguration('dudkoAgent.codeIndex')
          .update('enabled', true, vscode.ConfigurationTarget.Global)
        return
      }
      await withDeny(() => manager.rebuild())
    }),
    vscode.commands.registerCommand('dudkoAgent.clearCodeIndex', async () => {
      await manager.clear()
      // The model on this device is not the index: offered apart, only when it is there.
      if (await device.verify()) {
        const remove = 'Remove the model too'
        const picked = await vscode.window.showInformationMessage(
          `Agent: the code index was cleared. The model on this device (${device.model.label}, ${modelMegabytes(device.model)}) is still kept in the extension's storage.`,
          remove,
        )
        if (picked === remove) await vscode.commands.executeCommand('dudkoAgent.removeDeviceModel')
      }
    }),
    vscode.commands.registerCommand('dudkoAgent.removeDeviceModel', async () => {
      await manager.removeDeviceModel()
      void vscode.window.showInformationMessage(
        indexSettings().provider === 'device'
          ? `Agent: the model on this device was removed. Until it is downloaded again ("Agent: Rebuild Code Index"), search_code_semantic falls back on find_symbol and search_text.`
          : 'Agent: the model on this device was removed.',
      )
    }),
    vscode.commands.registerCommand('dudkoAgent.codeIndexMenu', () => {
      start()
      return menu()
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (
        e.affectsConfiguration('dudkoAgent.codeIndex') ||
        e.affectsConfiguration('dudkoAgent.model') ||
        e.affectsConfiguration('dudkoAgent.files.deny')
      ) {
        refresh(true)
      }
    }),
    vscode.workspace.onDidGrantWorkspaceTrust(() => refresh(true)),
    vscode.workspace.onDidChangeWorkspaceFolders(() => refresh(false)),
    context.secrets.onDidChange((e) => {
      if (e.key.startsWith('dudkoAgent.apiKey.')) refresh(false)
    }),
  ]
  /** The chat opened: an index allowed before is loaded and brought up to date; the first time, asked. */
  function start(): void {
    if (started) return
    started = true
    refresh(true)
  }

  return {
    manager,
    start,
    setOverride: (e) => {
      override = e
    },
    dispose: () => {
      clearTimeout(timer)
      manager.dispose()
      for (const d of disposables) d.dispose()
    },
  }
}
