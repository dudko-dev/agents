import type { ComponentType } from 'react'
import type { AgentToolSet, ToolApprovalMode, ToolPermission } from '@dudko.dev/agent-web'
import type { AgentLabelsOverride, PageContextOptions } from '@dudko.dev/agent-web-ui'

/**
 * Where the app runs: the seam between the app and the page that hosts it. The app imports its
 * host through ONE module id, `#app-host` (`package.json`'s `imports` for Node and TypeScript,
 * `vite.config.ts`'s alias for the build): `./web.ts` - the web app at agent.dudko.dev/app/ -
 * unless the build is given another (`APP_HOST=<absolute path>`: the Chrome extension's side
 * panel, `apps/chrome/src/app-host/`).
 *
 * A host only ADDS to the app or turns parts of it OFF: tools of its own with their consent rules
 * (which win for its own tool names), a paragraph of the instruction, the page context, a tab of
 * Settings, a bar above the composer. It never replaces the app's settings, providers, vault or
 * consent gate. The code a host leaves out is not in its build at all: the workers below are
 * built only from the module that names them, so a host without one ships none of its code.
 */

/** What of the app this host offers. */
export interface AppHostFeatures {
  /**
   * The PWA: the service worker (offline, updates) and the install prompt. Off in an extension:
   * the extension's own files are its shell, and Chrome updates it.
   */
  pwa: boolean
  /**
   * "Chat on this device" (WebLLM). Off where the host may not run code it downloads: WebLLM
   * fetches each model's library (WebAssembly compiled for that model) at its first download.
   */
  deviceChat: boolean
  /**
   * Models on this device (search by meaning, speech to text: transformers.js + onnxruntime-web
   * in a worker; the model files downloaded on request).
   */
  deviceModels: boolean
  /**
   * PDF → Markdown, a scan's pages as pictures, raster → SVG (`@dudko.dev/pdf-to-md-core`,
   * `@dudko.dev/vectorize-core`). Their licence lets the app use them ONLY at
   * https://agent.dudko.dev/app/ (apps/site/src/pages/terms.astro): any other host leaves them out.
   */
  docTools: boolean
  /**
   * Signing in to an MCP server (OAuth): the authorization server sends the browser back to the
   * app's address. An extension page cannot be such an address yet.
   */
  mcpOAuth: boolean
  /** The word "Agent" beside the mark in the bars: off where the host draws its own title. */
  brand: boolean
}

/** The module workers a feature runs in: named only by a host that offers the feature. */
export interface AppHostWorkers {
  pdf?: () => Worker
  scan?: () => Worker
  vectorize?: () => Worker
  onDeviceChat?: () => Worker
  onDeviceModels?: () => Worker
}

/** What the host's tools may read of the run, at the moment of a call. */
export interface HostRunContext {
  /** The chat's consent mode now (the composer's switch changes it during a chat). */
  mode: () => ToolApprovalMode
  /** Whether every model of the run gets a picture a tool returns (else the tool says it). */
  seesPictures: () => boolean
}

/** The host's part of a run. Stable objects: a change rebuilds the agent. */
export interface HostRunTools {
  tools: AgentToolSet
  /** Consent rules for the host's tools; they win over the app's for these names. */
  rules: Record<string, ToolPermission>
  /** A paragraph added to the system instruction (run-stable: no date, no state). */
  instruction?: string
  /** Tool calls in one step of the plan (the core's `maxStepsPerTask`; its default is 4). */
  maxStepsPerTask?: number
}

/** A tab of Settings the host adds (after Providers). */
export interface HostSettingsTab {
  /** Its name on the tab. */
  label: string
  Component: ComponentType
}

export interface AppHost {
  name: string
  features: AppHostFeatures
  workers: AppHostWorkers
  /** A React hook: the host's part of the agent (always called, in the agent's hook). */
  useRunTools: (context: HostRunContext) => HostRunTools | undefined
  /** A React hook: what goes with each message as quoted data (the chat's `pageContext`). */
  usePageContext: () => PageContextOptions | undefined
  settingsTab?: HostSettingsTab
  /** Drawn above the composer (e.g. "Allow on <site>"). */
  ChatBar?: ComponentType
  /**
   * The chat's labels the host words otherwise, over the UI language's (every language): what is
   * true only of the host - e.g. how to allow the microphone where the browser shows no prompt.
   */
  chatLabels?: AgentLabelsOverride
}
