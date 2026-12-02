// The chat's webview view: `<dd-agent-chat>` (bundled into `dist/webview/`) under a strict
// Content-Security-Policy - no network source at all: the chat's only way out is `postMessage` to
// this host (`view-channel.ts`, `bridge.ts`), which serves it the local gateway.
import * as vscode from 'vscode'
import type { FetchHandler } from './bridge.ts'
import type { WorkMode } from './mode-names.ts'
import type { HostMessage, ViewCommand } from './protocol.ts'
import type { ViewChannelOptions } from './view-channel.ts'
import type { Setup } from './setup.ts'
import { createViewChannel, webviewHtml } from './view-channel.ts'

export const VIEW_ID = 'dudkoAgent.chat'
const SESSION_STATE = 'dudkoAgent.session'

const nonceOf = (): string => {
  const bytes = new Uint8Array(18)
  crypto.getRandomValues(bytes)
  return Buffer.from(bytes).toString('base64url')
}

export class ChatViewProvider implements vscode.WebviewViewProvider {
  #view: vscode.WebviewView | undefined
  #channels = new Set<{ dispose(): void; refreshSetup(): void; refreshChats(): void }>()

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly handler: FetchHandler,
    private readonly onCommand: (command: ViewCommand) => void,
    private readonly editorContext?: () => Record<string, string>,
    private readonly modes?: { get: () => WorkMode; set: (mode: WorkMode) => void },
    private readonly setup?: Setup,
    private readonly extra: Pick<ViewChannelOptions, 'chats' | 'mcp'> = {},
  ) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    this.#view = view
    const media = vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'webview')
    view.webview.options = { enableScripts: true, localResourceRoots: [media] }
    const channel = createViewChannel({
      handler: this.handler,
      post: (message: HostMessage) => void view.webview.postMessage(message),
      lang: () => vscode.env.language,
      session: () => this.context.workspaceState.get<string>(SESSION_STATE),
      setSession: (id) => void this.context.workspaceState.update(SESSION_STATE, id),
      onCommand: this.onCommand,
      ...(this.editorContext ? { context: this.editorContext } : {}),
      ...(this.modes ? { mode: this.modes.get, setMode: this.modes.set } : {}),
      ...(this.setup ? { setup: this.setup } : {}),
      ...this.extra,
    })
    this.#channels.add(channel)
    view.webview.html = webviewHtml({
      cspSource: view.webview.cspSource,
      nonce: nonceOf(),
      scriptUri: view.webview.asWebviewUri(vscode.Uri.joinPath(media, 'main.js')).toString(),
      styleUri: view.webview.asWebviewUri(vscode.Uri.joinPath(media, 'webview.css')).toString(),
      lang: vscode.env.language,
    })
    const sub = view.webview.onDidReceiveMessage((raw: unknown) => channel.receive(raw))
    view.onDidDispose(() => {
      sub.dispose()
      channel.dispose()
      this.#channels.delete(channel)
      if (this.#view === view) this.#view = undefined
    })
  }

  /** A new conversation: the view forgets its session (the old one stays in memory until evicted). */
  async newChat(): Promise<void> {
    await this.context.workspaceState.update(SESSION_STATE, undefined)
    void this.#view?.webview.postMessage({ type: 'new-chat' } satisfies HostMessage)
  }

  /** The editor's context changed: the chat's "Sharing" chip shows the new one. */
  postContext(context: Record<string, string>): void {
    void this.#view?.webview.postMessage({ type: 'context', context } satisfies HostMessage)
  }

  /** The chat's mode changed (a command, the picker of another view): the picker shows it. */
  postMode(mode: WorkMode): void {
    void this.#view?.webview.postMessage({ type: 'mode', mode } satisfies HostMessage)
  }

  /** The settings or the keys changed: the chat's setup card, chip and panel show it. */
  refreshSetup(): void {
    for (const c of this.#channels) c.refreshSetup()
  }

  /** A turn ended: the list of past chats shows it. */
  refreshChats(): void {
    for (const c of this.#channels) c.refreshChats()
  }

  /** Open the chat's settings panel (the Keys section). */
  showSettings(): void {
    void this.#view?.webview.postMessage({ type: 'show-settings' } satisfies HostMessage)
  }

  dispose(): void {
    for (const c of this.#channels) c.dispose()
    this.#channels.clear()
  }
}
