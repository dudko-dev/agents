import '../zod-config.ts'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { AppHost, HostRunContext, HostRunTools } from '../../../app/src/host/types.ts'
import { OAUTH_REDIRECT_PATH, clientMetadataUrlFor } from '../oauth-client.ts'
import { createPageTools } from '../page-tools.ts'
import { preparePicture, zoomPicture } from '../pictures.ts'
import { deniedSites } from '../site-rules.ts'
import { createSiteTools, withSiteTools } from '../site-tools.ts'
import { createBrowserTools, panelRunTools, sendToWorker } from '../tools.ts'
import { VOICE_APPROVALS } from '../voice-approvals.ts'
import { BrowserTab } from './BrowserTab.tsx'
import { SiteBar } from './SiteBar.tsx'
import {
  askingOn,
  currentRules,
  entries,
  getSnapshot,
  openMicPage,
  sharing,
  start,
  subscribe,
  webmcpOn,
} from './browser.ts'
import './browser.css'

/**
 * The Chrome extension's host for the app (`apps/app/src/host/types.ts`): the app - its
 * providers, models per role, images, web search, voice (dictation, read aloud, the conversation
 * by voice and turn by turn), memory, skills, MCP servers, chats and files - runs as the side panel
 * (`dist/app/index.html`, built by `scripts/build.mjs` with `APP_HOST` naming this file), and this
 * module adds the browser:
 *
 * - the tab / window tools and the page tools (`tools.ts`, `page-tools.ts`: each one message to
 *   the service worker) with their consent rules, which the app puts OVER its own
 *   (`withHostRules`: closing asks every time; the page tools ask inside, per site), a paragraph
 *   of the instruction and 12 tool calls a step;
 * - sites' own tools (WebMCP: `site-tools.ts`), only while the person's switch is on;
 * - the page context (the active tab, its selection, the focus: three switches, off);
 * - Settings → Browser (page access per site, DevTools, the microphone, what is shared) and the
 *   site bar above the composer ("Allow on <site>").
 *
 * - the models on this device (search by meaning, speech to text), their runtime bundled;
 * - the MCP sign-in through Chrome's own flow (`chrome.identity.launchWebAuthFlow`);
 * - the way to the microphone (`mic.html`), which both voice modes offer when Chrome refused it;
 * - what those modes leave to a press (`voice-approvals.ts`), their autopilot held to the chat's.
 *
 * And turns off what an extension must not carry: the PWA (Chrome updates the extension), "Chat on
 * this device" (WebLLM downloads each model's library - code), PDF → Markdown and raster → SVG
 * (licensed to the app ONLY at agent.dudko.dev/app/). No worker of those is named here, so none
 * is in the build (`tests/manifest.test.ts` checks `dist/`).
 */

/** A full-page picture's size, for zooming into it. */
const fitOf = (last: { bitmap: ImageBitmap; ratio: number }) => ({
  width: Math.round(last.bitmap.width / last.ratio),
  height: Math.round(last.bitmap.height / last.ratio),
})

const useRunTools = (context: HostRunContext): HostRunTools => {
  // The context's functions read the run's state at each call; the latest is kept.
  const at = useRef(context)
  at.current = context
  const [part] = useState(() =>
    panelRunTools({
      ...createBrowserTools(sendToWorker),
      ...createPageTools({
        send: sendToWorker,
        rules: currentRules,
        mode: (options, readOnly) => at.current.mode(options, readOnly),
        seesPictures: () => at.current.seesPictures(),
        prepare: preparePicture,
        onAsk: askingOn,
        onTabClosed: (drop) => chrome.tabs.onRemoved.addListener((tabId) => drop(tabId)),
        zoom: (last, box) =>
          zoomPicture(last.bitmap, last.geometry ?? fitOf(last), last.ratio, box),
      }),
    }),
  )
  const [siteTools] = useState(() =>
    createSiteTools({
      send: sendToWorker,
      rules: currentRules,
      mode: (options, readOnly) => at.current.mode(options, readOnly),
      enabled: webmcpOn,
      onAsk: askingOn,
    }),
  )
  useEffect(() => start(), [])
  // Sites' own tools only while the person's switch is on: a change rebuilds the agent.
  const webmcp = useSyncExternalStore(subscribe, webmcpOn)
  // A site set to Deny is not read with `web_fetch` either.
  const denied = useSyncExternalStore(subscribe, () => deniedSites(currentRules()).join(' '))
  return useMemo(
    () => ({
      ...withSiteTools(part, webmcp, siteTools),
      ...(denied ? { denyHosts: denied.split(' ') } : {}),
    }),
    [part, webmcp, siteTools, denied],
  )
}

const usePageContext = () => {
  const on = useSyncExternalStore(subscribe, () => sharing(getSnapshot().switches))
  return useMemo(() => (on ? { extra: entries } : undefined), [on])
}

/** What the voice modes say, beside the button that opens `mic.html`, when Chrome refused the
 * microphone (English, like the Browser tab). */
export const MICROPHONE_HELP = {
  action: 'Allow the microphone…',
  text: 'Chrome cannot ask for the microphone from the side panel. Press the button: a tab opens where Chrome asks. Allow it there, then try again here.',
} as const

/**
 * The chat's words that are true only in the extension. A side panel has no address bar and
 * cannot show Chrome's microphone prompt: the way to allow it is the extension's own page
 * (Settings → Browser → Microphone, `mic.html`). English, like the Browser tab.
 */
export const CHAT_LABELS = {
  micDenied:
    'Chrome has not let the extension use the microphone. Open Settings → Browser → Microphone and press “Allow the microphone…”: a tab opens where Chrome asks. Then try again here.',
} as const

export const host: AppHost = {
  name: 'chrome',
  features: {
    pwa: false,
    deviceChat: false,
    deviceModels: true,
    docTools: false,
    mcpOAuth: true,
    // Chrome's side panel names the extension above the page: the bars show the mark alone.
    brand: false,
    // No Pipeline Studio on the extension's origin.
    studio: false,
    // One page in the side panel (`app/index.html`): no path per chat - the chat goes in the
    // history entry's state (the app's `chatAddress(false)`).
    paths: false,
    // The page's tools act on the person's tabs: one chat at a time answers. A chat left goes on.
    chatsAtOnce: 1,
  },
  // Models on this device (search by meaning, speech to text): the app's worker, transformers.js
  // and onnxruntime-web's WebAssembly bundled into the extension (the worker sets `wasmPaths` to
  // that file and fails closed without it; only the models' weights are downloaded - data). The
  // converters and WebLLM are named nowhere here: not in the build.
  workers: {
    onDeviceModels: () =>
      new Worker(
        new URL('../../../app/src/device-models/device-models.worker.ts', import.meta.url),
        { type: 'module' },
      ),
  },
  // The MCP sign-in: Chrome's own flow (`identity`), back to this extension's chromiumapp.org
  // address - an extension page cannot be an authorization server's redirect target. The
  // published id signs in as its own client document (`oauth-client.ts`); any other id registers.
  oauth: {
    redirectUrl: () => chrome.identity.getRedirectURL(OAUTH_REDIRECT_PATH),
    clientMetadataUrl: () =>
      clientMetadataUrlFor(chrome.identity.getRedirectURL(OAUTH_REDIRECT_PATH)),
    launch: (url) => chrome.identity.launchWebAuthFlow({ url, interactive: true }),
  },
  useRunTools,
  usePageContext,
  settingsTab: { label: 'Browser', Component: BrowserTab },
  ChatBar: SiteBar,
  // "Allow on <site>": a site allowed so is reached without the browser's cross-origin rule.
  siteAccess: true,
  chatLabels: CHAT_LABELS,
  // The two voice modes, as on the web: their code comes with this import. Their worklets are files
  // of the extension (`?url&no-inline`), which the CSP's `script-src 'self'` allows.
  voiceConversation: { load: () => import('../../../app/src/voice-chat/index.ts') },
  microphoneHelp: { ...MICROPHONE_HELP, onAction: openMicPage },
  voiceApprovals: VOICE_APPROVALS,
  // The move to the new storage says "panel" where the web app says "tab".
  switchTexts: (locale) => import('./switch-texts.ts').then((m) => m.PANEL_SWITCH_TEXTS[locale]),
}
