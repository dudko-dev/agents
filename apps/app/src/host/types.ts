import type { ComponentType } from 'react'
import type { AgentToolSet, ToolApprovalMode, ToolPermission } from '@dudko.dev/agent-web'
import type { AgentLabelsOverride, PageContextOptions } from '@dudko.dev/agent-web-ui'
import type { VoiceMicrophoneHelp } from '@dudko.dev/agent-web-react/voice'
import type { VoiceApprovalLimits } from '@dudko.dev/agent-web-ui/voice-session'
import type { Locale } from '../i18n/detect.ts'
import type { SwitchTexts } from '../switch/texts/en.ts'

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
   * Signing in to an MCP server (OAuth). On the web the authorization server sends the page back
   * to the app's address; a host whose page cannot be such an address brings its own flow
   * (`AppHost.oauth`) - without one this is off.
   */
  mcpOAuth: boolean
  /** The word "Agent" beside the mark in the bars: off where the host draws its own title. */
  brand: boolean
  /**
   * "Open in Studio" on a graph of agents: Pipeline Studio on the SAME origin (/studio/), handed
   * the graph through its shared storage. Off where the host's origin has no Studio.
   */
  studio: boolean
  /**
   * Addresses by PATH: a saved chat at `/app/chat/<id>` (`src/routes.ts`), which a link, a
   * bookmark or another tab opens. Off where the page has one address only (an extension's side
   * panel): the open chat is then kept in the history entry's state, so Back / Forward still go
   * from chat to chat and the address never changes.
   */
  paths: boolean
  /**
   * How many chats are answered at once (the controller's `backgroundRuns.maxRuns`): a chat left
   * goes on answering, whatever this says. A model on this device answers one at a time anyway. 1
   * where a run's tools act on what the person has open (an extension's tabs): a second chat waits
   * for its turn.
   */
  chatsAtOnce: number
}

/** The module workers a feature runs in: named only by a host that offers the feature. */
export interface AppHostWorkers {
  pdf?: () => Worker
  scan?: () => Worker
  vectorize?: () => Worker
  onDeviceModels?: () => Worker
  /**
   * The same models' worker on WebGPU (onnxruntime-web's WebGPU build): a model for the graphics
   * chip is offered only where the host names it.
   */
  onDeviceModelsGpu?: () => Worker
}

/**
 * "Chat on this device" (WebLLM): its modules, its setup screen and its worker - named only by a
 * host that offers it (`src/host/web.ts`), so another host's build has none of them, the
 * catalogue (the model libraries' addresses) included.
 */
export interface HostDeviceChat {
  /** Its modules (caches, catalogue, model, the worker's client): a lazy chunk. */
  load: () => Promise<typeof import('../device-chat/index.ts')>
  /** Its setup screen (the catalogue, the consent, the download): a lazy chunk. */
  Setup: () => Promise<typeof import('../ui/OnDeviceSetup.tsx')>
  worker: () => Worker
  /**
   * Its short list for the capability registry BEFORE it is set up (ids, names, sizes, windows; a
   * quick fit with no adapter asked) - static data of its own, never the lazy chunk
   * (`device-chat/shortlist.ts`).
   */
  listed?: () => readonly import('../capabilities/registry.ts').DeviceChatEntry[]
}

/** What the host's tools may read of the run, at the moment of a call. */
export interface HostRunContext {
  /**
   * The consent mode of the run that makes this call, now (the composer's switch changes it
   * during a chat): of its chat, never of the chat on screen. Given the call's own options.
   */
  mode: (toolOptions: unknown, readOnly: boolean) => ToolApprovalMode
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
  /**
   * Hosts the run's own web requests never go to (`web_fetch`'s deny list): the sites the person
   * set to Deny in the Chrome extension.
   */
  denyHosts?: readonly string[]
}

/**
 * A host's own way through an OAuth sign-in, for a page that cannot be the redirect target (an
 * extension page): Chrome's `chrome.identity.launchWebAuthFlow` with its
 * `https://<id>.chromiumapp.org/` address. The app checks what comes back
 * (`mcp/oauth-return.ts`' `hostedOAuthReturn`: that address exactly, the state it sent) before
 * the core checks it again and exchanges the code.
 */
export interface HostOAuth {
  /** The redirect URI registered with the authorization server and sent with the request. */
  redirectUrl: () => string
  /**
   * The host's own client ID metadata document (CIMD) for that redirect URI, or none: the app then
   * registers itself (DCR) with a server that offers it. The app's own document is never sent
   * with a host's redirect - it lists the app's page, not the host's address.
   */
  clientMetadataUrl?: () => string | undefined
  /** Opens the authorization page (from the person's click); resolves with the address it was sent back to. */
  launch: (authorizationUrl: string) => Promise<string | undefined>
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
  /**
   * The hands-free conversation by voice (`voice-chat/`); none: not offered - no settings block,
   * no button, and its code is not in the build.
   */
  voiceConversation?: { load: () => Promise<typeof import('../voice-chat/index.ts')> }
  /** "Chat on this device" (see `HostDeviceChat`); none: not offered, not in the build. */
  deviceChat?: HostDeviceChat
  /** A React hook: the host's part of the agent (always called, in the agent's hook). */
  useRunTools: (context: HostRunContext) => HostRunTools | undefined
  /** A React hook: what goes with each message as quoted data (the chat's `pageContext`). */
  usePageContext: () => PageContextOptions | undefined
  settingsTab?: HostSettingsTab
  /** Drawn above the composer (e.g. "Allow on <site>"), told the chat shown. */
  ChatBar?: ComponentType<{ chat: string }>
  /**
   * The person can allow the app on a site (the extension's page access), and a site allowed so
   * answers it whether or not it accepts requests from a browser: an extension's own page with the
   * site's permission is not held to CORS. None: the browser's rule holds everywhere.
   */
  siteAccess?: boolean
  /**
   * The chat's labels the host words otherwise, over the UI language's (every language): what is
   * true only of the host - e.g. how to allow the microphone where the browser shows no prompt.
   */
  chatLabels?: AgentLabelsOverride
  /**
   * Where the microphone is allowed when the page cannot ask for it itself (an extension's side
   * panel): both voice modes offer the way there after a refusal. None on the web, where the
   * browser shows its own prompt.
   */
  microphoneHelp?: VoiceMicrophoneHelp
  /**
   * What both voice modes leave to the person here (`createVoiceChat` / `createVoiceTurns`):
   * which requests take a press of their card, and whether the voice autopilot runs only what the
   * chat's own Auto would. It narrows only. None on the web.
   */
  voiceApprovals?: VoiceApprovalLimits
  /**
   * What the screens of the storage move (`switch/`) say otherwise here, over the app's words of
   * the same keys, in the page's language: where the app is not a tab (an extension's side panel).
   * Named only by such a host, so no other build holds the words.
   */
  switchTexts?: (locale: Locale) => Promise<Partial<SwitchTexts>>
  /** The sign-in to MCP servers through the host (see `HostOAuth`); none: the page's address. */
  oauth?: HostOAuth
}
