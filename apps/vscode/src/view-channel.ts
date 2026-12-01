// The chat view's page and its channel to the host, without `vscode`: `view.ts` wires them to a
// `WebviewView`; the browser test (`e2e/webview.spec.ts`) to a Playwright page - the same code.
import { createHostBridge, type FetchHandler } from './bridge.ts'
import type { WorkMode } from './mode-names.ts'
import { webviewMessageOf, type HostMessage } from './protocol.ts'

/** The page's policy: our scripts (by nonce) and styles, images inline; nothing to connect to. */
export const webviewCsp = (cspSource: string, nonce: string): string =>
  [
    "default-src 'none'",
    `script-src 'nonce-${nonce}' ${cspSource}`,
    // The element adopts constructed sheets; without them it falls back to a <style>.
    `style-src ${cspSource} 'unsafe-inline'`,
    `img-src ${cspSource} data:`,
    `font-src ${cspSource}`,
    "connect-src 'none'",
    "frame-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
  ].join('; ')

const attr = (v: string): string =>
  v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** The view's HTML: the policy, the stylesheet, one module script. */
export const webviewHtml = (o: {
  cspSource: string
  nonce: string
  scriptUri: string
  styleUri: string
  lang: string
  /** A script before the module (tests only: the stand-in for VS Code's API). */
  preamble?: string
}): string => `<!doctype html>
<html lang="${attr(o.lang)}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${attr(webviewCsp(o.cspSource, o.nonce))}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="${attr(o.styleUri)}">
<title>Agent</title>
</head>
<body>
<div id="root"></div>
${o.preamble ? `<script nonce="${attr(o.nonce)}">${o.preamble}</script>\n` : ''}<script type="module" nonce="${attr(o.nonce)}" src="${attr(o.scriptUri)}"></script>
</body>
</html>`

export interface ViewChannelOptions {
  /** The local gateway. */
  handler: FetchHandler
  post: (message: HostMessage) => void
  lang: () => string
  /** The session the view was on (kept per workspace), and its change. */
  session: () => string | undefined
  setSession: (sessionId: string | undefined) => void
  onCommand: (command: 'setApiKey' | 'openSettings') => void
  /** The editor's context now (sent after `init`, and again by `view.ts` on a change). */
  context?: () => Record<string, string>
  /** The chat's mode now, and the person's pick of another (`modes.ts`). */
  mode?: () => WorkMode
  setMode?: (mode: WorkMode) => void
}

/** One view's channel: every message checked (`webviewMessageOf`), the fetches bridged. */
export const createViewChannel = (o: ViewChannelOptions) => {
  const bridge = createHostBridge(o.handler, o.post)
  return {
    receive: (raw: unknown): void => {
      const message = webviewMessageOf(raw)
      if (!message) return
      switch (message.type) {
        case 'ready': {
          const sessionId = o.session()
          o.post({ type: 'init', lang: o.lang(), ...(sessionId ? { sessionId } : {}) })
          if (o.context) o.post({ type: 'context', context: o.context() })
          if (o.mode) o.post({ type: 'mode', mode: o.mode() })
          return
        }
        case 'session':
          o.setSession(message.sessionId ?? undefined)
          return
        case 'command':
          o.onCommand(message.command)
          return
        case 'mode':
          o.setMode?.(message.mode)
          return
        default:
          bridge.receive(message)
      }
    },
    dispose: (): void => bridge.dispose(),
  }
}
