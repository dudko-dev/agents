import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { McpAppFrame, type AppView, type McpAppHost } from '../../dist/index.js'
import styles from '../../dist/styles.css'

/**
 * A TEST-ONLY page: one `<McpAppFrame>` in a host of the theme the test picks - the demo is dark
 * only, and a frame's colour scheme must be checked in a LIGHT host too. The frame is the
 * package's own (from `dist`, with its stylesheet); the host around it is a stand-in that only
 * reads the app (no connection, no agent): what is checked is how the frame's layers paint.
 *
 * Not part of the demo, not part of any published package and never deployed: `page-server.ts`
 * bundles this file when the browser test starts and serves it on loopback for that test alone
 * (with the sandbox page under the other loopback name, as the demo's Vite servers do).
 */

export interface SchemePageApi {
  /** Draw the app in a host of `theme`; `sandbox` = the sandbox page's base URL (else opaque). */
  show: (options: { html: string; theme: 'light' | 'dark'; sandbox?: string }) => void
  /** The host's theme changes while the app runs (its frame must not reload). */
  theme: (theme: 'light' | 'dark') => void
}

const style = document.createElement('style')
style.textContent = styles
document.head.appendChild(style)
// A host page of its theme: the page's own background, as a chat's would be.
document.body.style.margin = '0'

let root: Root | undefined
let current: { html: string; theme: 'light' | 'dark'; sandbox?: string } | undefined

const app: AppView = {
  id: 'scheme-app',
  server: 'travel',
  tool: 'travel__flights_search',
  toolName: 'flights.search',
  resourceUri: 'ui://travel/results.html',
  input: {},
}

let host: McpAppHost | undefined

const render = () => {
  if (!current) return
  const { html, theme, sandbox } = current
  host ??= {
    connected: true,
    read: async () => ({
      server: 'travel',
      uri: app.resourceUri,
      html: current?.html ?? html,
      csp: { connectDomains: [], resourceDomains: [] },
      refusedDomains: [],
      permissions: {},
    }),
    tool: () => undefined,
    callTool: async () => ({ content: [] }),
    openLink: async () => false,
    message: async () => false,
    requests: [],
    answer: () => {},
    isWaiting: () => false,
    ...(sandbox ? { sandbox: { url: sandbox } } : {}),
  }
  document.body.style.background = theme === 'dark' ? '#16233a' : '#ffffff'
  if (!root) {
    const mount = document.createElement('div')
    mount.id = 'host'
    document.body.appendChild(mount)
    root = createRoot(mount)
  }
  root.render(
    createElement(
      'div',
      {
        className: 'awr-theme',
        'data-awr-theme': theme,
        // A dark host of its own colour - not the browser's dark canvas (~#121212): the app on
        // an opaque dark canvas is told from the app on the host's surface.
        style: {
          padding: '16px',
          maxWidth: '640px',
          ...(theme === 'dark' ? { '--awr-bg': '#16233a' } : {}),
        },
      },
      createElement(McpAppFrame, { app, host, theme }),
    ),
  )
}

const api: SchemePageApi = {
  show: (options) => {
    current = options
    render()
  },
  theme: (theme) => {
    if (!current) return
    current = { ...current, theme }
    render()
  },
}

;(window as unknown as { schemePage: SchemePageApi }).schemePage = api
document.getElementById('status')!.textContent = 'ready'
