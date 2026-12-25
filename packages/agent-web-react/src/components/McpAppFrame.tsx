import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import type { McpAppResource } from '@dudko.dev/agent-web'
import type { McpAppHost } from '../hooks/use-mcp-app-host.js'
import type { McpAppColorScheme } from '@dudko.dev/agent-web-ui/mcp-app'
import { useLabels, type AgentLabelsOverride } from '../labels.js'
import {
  APP_DEFAULT_HEIGHT,
  APP_MAX_HEIGHT,
  appGestureOf,
  nextAppHeightCap,
  buildMcpAppDocument,
  buildMcpAppSandboxShell,
  clampAppHeight,
  MCP_APP_SANDBOX_FRAME_TOKENS,
  MCP_APP_SANDBOX_GRACE_MS,
  MCP_APP_SANDBOX_TIMEOUT_MS,
  McpAppBridge,
  mcpAppHostCapabilities,
  McpAppSandboxLink,
  mcpAppSandboxProxyUrl,
  mcpAppSandboxTarget,
  type McpAppDisplayMode,
  type McpAppSandboxReason,
} from '@dudko.dev/agent-web-ui/mcp-app'
import type { AppView } from '@dudko.dev/agent-web-ui'
import {
  activeElementOf,
  deepActiveElement,
  errMessage,
  isEventInside,
  listenScrollAround,
  nothingFocused,
} from '@dudko.dev/agent-web-ui'
import { useDialogLayer } from './dialog-layers.js'
import {
  AlertIcon,
  AppIcon,
  EyeOffIcon,
  ExpandIcon,
  LockIcon,
  MoreIcon,
  PanelIcon,
  ReloadIcon,
  ShrinkIcon,
  SpinnerIcon,
  ToolIcon,
  XIcon,
} from './icons.js'

/** Who the app is told it talks to (`hostInfo` of `ui/initialize`). */
const HOST_INFO = { name: '@dudko.dev/agent-web-react', version: '1' }

/** At most this many of the app's calls are listed under its frame. */
const MAX_LISTED_CALLS = 12

export interface McpAppFrameProps {
  /** The app (an entry of `message.apps`). */
  app: AppView
  /** The host: reads the app, asks the user about its requests (`useMcpAppHost`). */
  host: McpAppHost
  /** `'inline'` under the answer (default), or `'panel'`: it fills the box it is given. */
  variant?: 'inline' | 'panel'
  /** The colour scheme the app is told (`hostContext.theme`). */
  theme?: 'light' | 'dark'
  /** Start folded to one line (default false). */
  defaultCollapsed?: boolean
  /** Adds "Open in panel" (a header button and a menu item). */
  onOpenPanel?: () => void
  /** In the panel: the close button (the app goes back into the chat). */
  onClosePanel?: () => void
  /** The tools the app ran, listed under the frame (default true). */
  showCalls?: boolean
  /**
   * Offer the app `fullscreen` besides `inline` (`hostContext.availableDisplayModes`), read when
   * the frame starts. Granted only to an app that declared it, right after the user acted inside
   * its frame, and not while it waits for the user: it then fills the chat panel (the viewport
   * on a narrow one) in the host's chrome - "App from server …", Exit full screen, Esc - with the
   * focus kept inside. Default false: an app stays inline.
   */
  allowFullscreen?: boolean
  /**
   * The app's pending requests (its tool calls' consent, links, messages, files, sampling) drawn
   * WHERE THE APP IS while it is in the panel / sheet or full screen: in the host's chrome, above
   * the frame - never under it, never scrolled away with the app's content - and the focus moves
   * to them when they appear. Return null when nothing waits. Inline, they stay in the
   * transcript (this is not called). Given, a full-screen app stays full screen while it waits
   * (without it the frame goes back inline, where the host's prompt is). `<AgentChat>` passes its
   * own (`renderApproval` / `renderAppRequest` apply there too).
   */
  renderPrompts?: () => ReactNode
  /** Called when the app goes full screen or back inline (`<AgentChat>` moves its prompts). */
  onDisplayChange?: (mode: McpAppDisplayMode) => void
  /** The "waiting for you" badge's click while the prompt is elsewhere (inline: the transcript). */
  onFocusPrompt?: () => void
  labels?: AgentLabelsOverride
  className?: string
}

type Loaded = { resource: McpAppResource } | { error: string } | { unavailable: true }

// useLayoutEffect warns during server rendering; full screen only exists in the browser.
const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

/** Where a full-screen app is drawn: over the chat panel, or (undefined) the whole viewport. */
type FullRect = { top: number; left: number; width: number; height: number } | undefined

const noSubscription = () => () => {}

const userActivation = (): boolean | undefined =>
  typeof navigator === 'undefined'
    ? undefined
    : (navigator as { userActivation?: { isActive?: boolean } }).userActivation?.isActive

/** Where an app runs: an opaque frame of ours, or the sandbox page on its own origin. */
type Placement =
  { mode: 'opaque'; reason?: McpAppSandboxReason } | { mode: 'origin'; origin: string; url: string }

// Sandbox origins whose page did not answer, for the life of this page: the next frame does not
// wait for them again (its Reload tries again).
const silentSandboxes = new Set<string>()
const warned = new Set<string>()
const warnOnce = (key: string, text: string) => {
  if (warned.has(key)) return
  warned.add(key)
  console.warn(`[@dudko.dev/agent-web-react] ${text}`)
}
const SANDBOX_WARNINGS: Record<McpAppSandboxReason, string> = {
  invalid: 'is not a URL a sandbox can be served at (no credentials, query or fragment)',
  insecure: 'is not https:// (http:// only on localhost / 127.0.0.1)',
  'same-origin':
    "is on this page's own origin - an app there would have your storage and the key vault",
  'no-page-origin': 'cannot be checked: this page has no origin of its own',
  'server-name': 'has {server}, and this server name is not a lowercase DNS label',
  'too-many-origins': 'cannot carry this app: it declares too many origins',
  'no-answer': 'did not answer the handshake in time',
}

const pageOrigin = (): string | undefined =>
  typeof location === 'undefined' ? undefined : location.origin

/**
 * An MCP App inside chrome the host draws: "App from server “travel” · sandboxed", the host's
 * controls (panel, menu: reload / open in panel / hide) and the list of what the app ran - all
 * OUTSIDE the frame, where the app cannot paint over them. The app runs in the boundary
 * `mcp-app.ts` builds: an opaque origin - or, with `host.sandbox`, an origin of its own behind the
 * sandbox page (falling back to the opaque frame when that page does not answer) - network only
 * where its resource declared it, no navigation, and every request that does something (a tool
 * call, a link, a message) put to the user through the host. Inline, its height is its wish -
 * the whole of it, so the transcript is the one scroller - up to a cap of a few screens of the
 * chat (`appHeightCap`, never less than 800 px), which the app is told as
 * `containerDimensions.maxHeight`; an app taller than that scrolls inside, and the chrome offers
 * the panel.
 */
export const McpAppFrame = ({
  app,
  host,
  variant = 'inline',
  theme,
  defaultCollapsed = false,
  onOpenPanel,
  onClosePanel,
  showCalls = true,
  allowFullscreen = false,
  renderPrompts,
  onDisplayChange,
  onFocusPrompt,
  labels,
  className,
}: McpAppFrameProps) => {
  const L = useLabels(labels)
  const [collapsed, setCollapsed] = useState(defaultCollapsed)
  const [menu, setMenu] = useState(false)
  const [reload, setReload] = useState(0)
  const [loaded, setLoaded] = useState<Loaded | undefined>()
  const [height, setHeight] = useState(APP_DEFAULT_HEIGHT)
  // The cap of an inline frame (`appHeightCap` of the chat's visible height), and the app's last
  // wish: a wish over the cap is drawn at the cap, and the chrome says the app scrolls inside.
  const [cap, setCap] = useState(APP_MAX_HEIGHT)
  const capRef = useRef(APP_MAX_HEIGHT)
  const wishRef = useRef<number | undefined>(undefined)
  const [overflow, setOverflow] = useState(false)
  const [calls, setCalls] = useState<{ name: string; ok: boolean }[]>([])
  // The sandbox origin: gave up on it (`fallback`), the app reloaded its proxy (`broken`), the
  // handshake is done (`onOrigin`).
  const [fallback, setFallback] = useState<McpAppSandboxReason | undefined>()
  const [broken, setBroken] = useState(false)
  const [onOrigin, setOnOrigin] = useState(false)
  const shellLoaded = useRef<(() => void) | undefined>(undefined)
  // Full screen: the mode (state for the render, a ref for the bridge), the space it leaves in the
  // transcript, where it is drawn, and how the host takes it back (Esc, the button, a prompt).
  const [mode, setMode] = useState<McpAppDisplayMode>('inline')
  const modeRef = useRef<McpAppDisplayMode>('inline')
  const [holder, setHolder] = useState(0)
  const [fullRect, setFullRect] = useState<FullRect>()
  const leaveRef = useRef<(() => void) | undefined>(undefined)
  const rootRef = useRef<HTMLDivElement>(null)
  const exitRef = useRef<HTMLButtonElement>(null)
  const enterRef = useRef<(() => void) | undefined>(undefined)
  const allowFullscreenRef = useRef(allowFullscreen)
  allowFullscreenRef.current = allowFullscreen
  // Prompts drawn in this frame's chrome (panel, sheet, full screen): where the focus goes.
  const promptsRef = useRef<HTMLDivElement>(null)
  const promptsHere = Boolean(renderPrompts)
  const promptsHereRef = useRef(promptsHere)
  promptsHereRef.current = promptsHere
  const onDisplayChangeRef = useRef(onDisplayChange)
  onDisplayChangeRef.current = onDisplayChange
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const bridgeRef = useRef<McpAppBridge | undefined>(undefined)
  const menuRef = useRef<HTMLDivElement>(null)
  const themeRef = useRef(theme)
  themeRef.current = theme
  const hostRef = useRef(host)
  hostRef.current = host
  // The app is known by its id: a host that hands a new object each render does not reload it.
  const appRef = useRef(app)
  appRef.current = app
  const live = !collapsed
  const ofServer = () => host.isConnected?.(app) ?? true
  const serverConnected = useSyncExternalStore(host.subscribe ?? noSubscription, ofServer, ofServer)
  // What the frame shows, once read: a server that drops and comes back leaves the running app
  // (and what the person did in it) alone.
  const shownRef = useRef<string | undefined>(undefined)

  // Read the app from the server that declared it (cached by the connection) - once that server
  // is connected: after a reload of the page the chat is drawn first.
  useEffect(() => {
    if (!live || !host.connected) {
      shownRef.current = undefined
      if (live) setLoaded({ unavailable: true })
      return
    }
    const key = `${reload} ${app.id}`
    if (shownRef.current === key) return
    shownRef.current = undefined
    if (!serverConnected) {
      setLoaded({ unavailable: true })
      return
    }
    let gone = false
    setLoaded(undefined)
    hostRef.current.read(appRef.current).then(
      (resource) => {
        if (gone) return
        shownRef.current = key
        setLoaded({ resource })
      },
      (err) => {
        if (!gone) setLoaded({ error: errMessage(err) })
      },
    )
    return () => {
      gone = true
    }
  }, [live, host.connected, serverConnected, app.id, reload])

  const resource = loaded && 'resource' in loaded ? loaded.resource : undefined
  const sandboxUrl = host.sandbox?.url
  const timeoutMs = host.sandbox?.timeoutMs ?? MCP_APP_SANDBOX_TIMEOUT_MS
  const placement = useMemo<Placement | undefined>(() => {
    if (!resource) return undefined
    if (sandboxUrl === undefined) return { mode: 'opaque' }
    if (fallback) return { mode: 'opaque', reason: fallback }
    const target = mcpAppSandboxTarget({ url: sandboxUrl }, app.server, pageOrigin())
    if (!target.ok) return { mode: 'opaque', reason: target.reason }
    if (silentSandboxes.has(target.origin)) return { mode: 'opaque', reason: 'no-answer' }
    const url = mcpAppSandboxProxyUrl(target.base, resource.csp)
    if (!url) return { mode: 'opaque', reason: 'too-many-origins' }
    return { mode: 'origin', origin: target.origin, url }
    // `reload`: a reload asks again (an origin given up on may answer now).
  }, [resource, sandboxUrl, fallback, app.server, reload])
  // One colour scheme per frame: the theme the app is told when its frame is drawn, kept for the
  // frame's life (a later theme reaches the app through `host-context-changed`; a new document
  // would reload it, and in the sandbox a second handshake stops it). Declared by every layer
  // of ours - this element, the shell, the sandbox page and its frame - so none paints an opaque
  // canvas behind an app that is dark with a transparent body.
  const { doc, scheme } = useMemo((): { doc?: string; scheme: McpAppColorScheme } => {
    const scheme: McpAppColorScheme = themeRef.current === 'dark' ? 'dark' : 'light'
    if (!resource || !placement) return { scheme }
    return {
      scheme,
      doc:
        placement.mode === 'origin'
          ? buildMcpAppSandboxShell(placement.url, scheme)
          : buildMcpAppDocument(resource.html, resource.csp, scheme),
    }
  }, [resource, placement])

  // A sandbox URL this frame cannot use is said once, in the console, and the app runs opaque.
  useEffect(() => {
    const reason = placement?.mode === 'opaque' ? placement.reason : undefined
    if (reason && reason !== 'no-answer' && sandboxUrl !== undefined) {
      warnOnce(
        `${sandboxUrl}\u0000${reason}`,
        `MCP Apps: the sandbox URL ${sandboxUrl} ${SANDBOX_WARNINGS[reason]}; apps run in the opaque sandbox.`,
      )
    }
  }, [placement, sandboxUrl])

  // The bridge: one per drawn frame, answering only that frame's window.
  useEffect(() => {
    const frame = iframeRef.current
    if (!live || !resource || !frame || !placement || broken) return
    const abort = new AbortController()
    const app = appRef.current
    const record = (name: string, ok: boolean) =>
      setCalls((list) => [...list, { name, ok }].slice(-MAX_LISTED_CALLS))
    const tool = hostRef.current.tool(app)
    // On its own origin: the proxy's window is the one frame in the shell (same origin as this
    // page), and every message to it goes to the sandbox origin.
    const proxyOf = (): Window | undefined => frame.contentWindow?.frames[0] ?? undefined
    const link =
      placement.mode === 'origin'
        ? new McpAppSandboxLink({
            origin: placement.origin,
            html: resource.html,
            csp: resource.csp,
            post: (message, targetOrigin) => proxyOf()?.postMessage(message, targetOrigin),
          })
        : undefined
    const fullscreenOffered = allowFullscreenRef.current
    // The host changes the mode and tells the app (`host-context-changed`); `inline` back is
    // always allowed, `fullscreen` only right after the user acted inside this frame and not
    // while the app waits for them (its prompt must never be under it).
    const show = (next: McpAppDisplayMode) => {
      if (next === modeRef.current) return
      if (next === 'fullscreen') {
        setHolder(Math.round(rootRef.current?.getBoundingClientRect().height ?? 0))
      }
      modeRef.current = next
      setMode(next)
      onDisplayChangeRef.current?.(next)
      bridge.updateContext(
        next === 'inline'
          ? { displayMode: 'inline', containerDimensions: { maxHeight: capRef.current } }
          : { displayMode: next },
      )
    }
    leaveRef.current = () => show('inline')
    // Full screen asked for by the host's own chrome (the "taller than the chat" note): the
    // person's click there, for an app that declared full screen, never while it waits for them
    // where the prompt is not drawn in this chrome.
    enterRef.current = () => {
      if (!fullscreenOffered || !bridge.appDisplayModes?.includes('fullscreen')) return
      if (hostRef.current.isWaiting(app) && !promptsHereRef.current) return
      show('fullscreen')
    }
    let resizeFrame = 0
    const applyWish = () => {
      const wish = wishRef.current
      if (wish === undefined || variant !== 'inline' || modeRef.current !== 'inline') return
      setHeight(clampAppHeight(wish, capRef.current))
      setOverflow(wish > capRef.current)
    }
    // A new bridge (a reload, another placement) is a new start: inline.
    setMode('inline')
    const host = hostRef.current
    const bridge = new McpAppBridge({
      post: link
        ? (message) => link.post(message)
        : (message) => frame.contentWindow?.postMessage(message, '*'),
      handlers: {
        callTool: async (name, args) => {
          try {
            const result = await hostRef.current.callTool(app, name, args, abort.signal)
            record(name, true)
            return result
          } catch (err) {
            record(name, false)
            throw err
          }
        },
        openLink: (link) => hostRef.current.openLink(app, link, abort.signal),
        message: (text) => hostRef.current.message(app, text, abort.signal),
        resize: (wish) => {
          // One height per frame drawn, the last wish of it: an app that reports its size on every
          // tick (or swings between two) reflows the transcript once a frame at most.
          wishRef.current = wish
          if (resizeFrame || typeof requestAnimationFrame !== 'function') {
            if (!resizeFrame) applyWish()
            return
          }
          resizeFrame = requestAnimationFrame(() => {
            resizeFrame = 0
            applyWish()
          })
        },
        displayMode: (requested) => {
          if (requested === 'inline') {
            show('inline')
            return 'inline'
          }
          const gesture = appGestureOf({
            // The frame itself has the focus - looked for through open shadow roots: in one, the
            // document's active element is the HOST, never the frame.
            focused:
              typeof document !== 'undefined' && deepActiveElement(frame.ownerDocument) === frame,
            activation: userActivation(),
          })
          if (
            requested !== 'fullscreen' ||
            !fullscreenOffered ||
            !gesture ||
            // Waiting for the user: only where the host draws the prompt in this chrome.
            (hostRef.current.isWaiting(app) && !promptsHereRef.current)
          ) {
            return modeRef.current
          }
          show('fullscreen')
          return 'fullscreen'
        },
        ...(host.downloadFile
          ? {
              downloadFile: (file) => {
                // The app waits for the user: their prompt is in the chat, not under the app -
                // unless the host draws it in this chrome.
                if (!promptsHereRef.current) leaveRef.current?.()
                return hostRef.current.downloadFile!(app, file, abort.signal)
              },
            }
          : {}),
        ...(host.sample
          ? {
              sample: (params) => {
                if (!promptsHereRef.current) leaveRef.current?.()
                return hostRef.current.sample!(app, params, abort.signal)
              },
            }
          : {}),
      },
      hostInfo: HOST_INFO,
      hostCapabilities: mcpAppHostCapabilities(resource.csp, {
        downloadFile: Boolean(host.downloadFile),
        sampling: Boolean(host.sample),
      }),
      hostContext: {
        toolInfo: {
          tool: {
            name: app.toolName,
            ...(tool?.description ? { description: tool.description } : {}),
            inputSchema: tool?.inputSchema ?? { type: 'object' },
          },
        },
        ...(themeRef.current ? { theme: themeRef.current } : {}),
        displayMode: 'inline',
        availableDisplayModes: fullscreenOffered ? ['inline', 'fullscreen'] : ['inline'],
        containerDimensions: { maxHeight: capRef.current },
        platform: 'web',
        ...(typeof navigator !== 'undefined' && navigator.language
          ? { locale: navigator.language }
          : {}),
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      },
      toolInput: app.input,
      ...(app.result
        ? { toolResult: app.result }
        : { cancelledReason: 'the result was too large to hand to the app' }),
    })
    bridgeRef.current = bridge
    // The sandbox page did not answer: the app runs in the opaque frame instead (stricter), and
    // the next frame does not wait for that origin again.
    const timers: ReturnType<typeof setTimeout>[] = []
    const giveUp = () => {
      if (!link || link.ready || link.broken || placement.mode !== 'origin') return
      silentSandboxes.add(placement.origin)
      warnOnce(
        `${placement.origin}\u0000no-answer`,
        `MCP Apps: the sandbox page at ${placement.origin} ${SANDBOX_WARNINGS['no-answer']}; apps run in the opaque sandbox.`,
      )
      setFallback('no-answer')
    }
    if (link) {
      timers.push(setTimeout(giveUp, timeoutMs))
      // The shell's load waits for the proxy's: loaded (or failed) and still silent, it is not
      // coming.
      shellLoaded.current = () => timers.push(setTimeout(giveUp, MCP_APP_SANDBOX_GRACE_MS))
    }
    const onMessage = (event: MessageEvent) => {
      if (link) {
        // The proxy's window AND the sandbox origin, or nothing (`McpAppSandboxLink`).
        const input = link.receive(event, proxyOf())
        if (input === 'ready') setOnOrigin(true)
        else if (input === 'app') bridge.receive(event.data)
        else if (input === 'broken') {
          // The proxy page was loaded again (the app navigated it): stop the app.
          bridge.close()
          abort.abort()
          setBroken(true)
        }
        return
      }
      // Only the frame drawn here. The app's own window writing to the top directly, another
      // frame, or the page itself: none of them is this app.
      if (event.source !== frame.contentWindow) return
      bridge.receive(event.data)
    }
    window.addEventListener('message', onMessage)
    return () => {
      for (const t of timers) clearTimeout(t)
      shellLoaded.current = undefined
      window.removeEventListener('message', onMessage)
      bridge.teardown('the app was closed')
      bridge.close()
      link?.close()
      // Whatever the app still waits for (a prompt, a consent) is given up.
      abort.abort()
      bridgeRef.current = undefined
      leaveRef.current = undefined
      enterRef.current = undefined
      if (resizeFrame) cancelAnimationFrame(resizeFrame)
      if (modeRef.current !== 'inline') onDisplayChangeRef.current?.('inline')
      modeRef.current = 'inline'
    }
  }, [live, resource, reload, variant, app.id, placement, broken, timeoutMs])

  const fullscreen = mode === 'fullscreen' && live && !broken
  const waitingNow = host.isWaiting(app)

  // While the app waits for the user, it is not shown full screen - the prompt is in the chat -
  // unless the host draws the prompt here, in the full screen's chrome.
  useEffect(() => {
    if (fullscreen && waitingNow && !promptsHere) leaveRef.current?.()
  }, [fullscreen, waitingNow, promptsHere])
  // The prompts in this chrome: drawn while the app is away from the transcript. When they
  // appear the focus moves to their REGION - never to a button: the app chose the moment, and a
  // key pressed for the app must not answer it (the "yes" buttons are armed, `ArmedButton`) -
  // and only from the app itself (its frame, its chrome) or from nowhere: never taken from what
  // the person types into elsewhere.
  const away = variant === 'panel' || fullscreen
  const prompts = away && renderPrompts && live ? renderPrompts() : null
  const hasPrompts = prompts !== null && prompts !== undefined && prompts !== false
  useEffect(() => {
    if (!hasPrompts || typeof document === 'undefined') return
    const root = rootRef.current
    // As the frame's root sees it (in a shadow root the document's is the host); "nowhere" is the
    // document's (in a shadow root, `null` is also a focus outside it).
    const active = root ? activeElementOf(root) : document.activeElement
    const doc = root?.ownerDocument ?? document
    if (nothingFocused(doc) || (active && root && root.contains(active))) {
      promptsRef.current?.focus()
    }
  }, [hasPrompts])
  const focusPrompt = () => {
    if (hasPrompts) {
      promptsRef.current?.focus()
      promptsRef.current?.scrollIntoView?.({ block: 'nearest' })
    } else onFocusPrompt?.()
  }

  // Full screen: over the chat panel (or the viewport on a phone), kept in place as the page
  // moves; Esc takes it back; the focus starts on the way back; the app is told its size.
  useIsoLayoutEffect(() => {
    if (!fullscreen) return
    const place = () => {
      // The chat panel, whatever its width; the whole viewport on a phone (or outside a chat).
      const chat = rootRef.current?.closest('.awr-chat')
      if (chat instanceof HTMLElement && window.innerWidth > 640) {
        const r = chat.getBoundingClientRect()
        setFullRect({ top: r.top, left: r.left, width: r.width, height: r.height })
      } else {
        setFullRect(undefined)
      }
    }
    place()
    window.addEventListener('resize', place)
    // Any scroller: in a shadow root a scroll never reaches the window, so its root hears it too.
    const unscroll = rootRef.current
      ? listenScrollAround(rootRef.current, place)
      : (window.addEventListener('scroll', place, true),
        () => window.removeEventListener('scroll', place, true))
    const chat = rootRef.current?.closest('.awr-chat')
    const ro =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver(() => {
            place()
            const f = iframeRef.current?.getBoundingClientRect()
            if (f && f.width > 0 && f.height > 0) {
              bridgeRef.current?.updateContext({
                containerDimensions: { width: Math.round(f.width), height: Math.round(f.height) },
              })
            }
          })
    if (chat) ro?.observe(chat)
    if (iframeRef.current) ro?.observe(iframeRef.current)
    return () => {
      window.removeEventListener('resize', place)
      unscroll()
      ro?.disconnect()
    }
  }, [fullscreen])

  // Full screen is one of the package's modal dialogs: it takes Esc only while it is the topmost
  // (a picture or a file opened over it has the keys; one below it gets none).
  const isTopLayer = useDialogLayer(fullscreen)
  useEffect(() => {
    if (!fullscreen) return
    // As this frame's root sees it (in a shadow root the document's is the host).
    const doc = rootRef.current?.ownerDocument ?? document
    const before = rootRef.current ? activeElementOf(rootRef.current) : document.activeElement
    exitRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTopLayer()) {
        e.preventDefault()
        leaveRef.current?.()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      // Back where the user was: the app's frame, if they were in it.
      const frame = iframeRef.current
      if (frame && (before === frame || doc.activeElement === doc.body)) frame.focus()
    }
  }, [fullscreen])

  // The cap follows the chat's visible height (the transcript's box, else the window): a few
  // screens of it - upwards only while the frame is shown. Told to the app only when it grows
  // (`appHeightCap` rounds to 100 px), and a wish kept from before is drawn again under it.
  useIsoLayoutEffect(() => {
    if (!live || variant !== 'inline' || typeof window === 'undefined') return
    const body = rootRef.current?.closest('.awr-chat__body')
    const measure = () => {
      // The smaller of the transcript's box and the window: a chat that is not given a height
      // grows with its frames, and measured alone it would raise the cap with every one.
      const view =
        body instanceof HTMLElement
          ? Math.min(body.clientHeight, window.innerHeight)
          : window.innerHeight
      // Only ever up while this frame is shown: a shorter chat never gives the app it drew whole
      // a scroller of its own (`nextAppHeightCap`).
      const next = nextAppHeightCap(capRef.current, view)
      if (next === capRef.current) return
      capRef.current = next
      setCap(next)
    }
    measure()
    window.addEventListener('resize', measure)
    const ro = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
    if (body) ro?.observe(body)
    return () => {
      window.removeEventListener('resize', measure)
      ro?.disconnect()
    }
  }, [live, variant])
  useEffect(() => {
    const wish = wishRef.current
    if (wish !== undefined && modeRef.current === 'inline') {
      setHeight(clampAppHeight(wish, cap))
      setOverflow(wish > cap)
    }
    if (modeRef.current === 'inline') {
      bridgeRef.current?.updateContext({ containerDimensions: { maxHeight: cap } })
    }
  }, [cap])

  // A theme switch reaches an app that is running.
  useEffect(() => {
    if (theme) bridgeRef.current?.updateContext({ theme })
  }, [theme])

  // The menu closes on a click elsewhere, and on Escape.
  useEffect(() => {
    if (!menu) return
    const close = (e: Event) => {
      if (
        e instanceof KeyboardEvent
          ? e.key === 'Escape'
          : // Inside the menu, also from inside a shadow root (the document sees its host).
            !isEventInside(e, menuRef.current)
      ) {
        setMenu(false)
      }
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', close)
    }
  }, [menu])

  const doReload = () => {
    setMenu(false)
    leaveRef.current?.()
    setHeight(APP_DEFAULT_HEIGHT)
    wishRef.current = undefined
    setOverflow(false)
    if (sandboxUrl !== undefined) {
      const target = mcpAppSandboxTarget({ url: sandboxUrl }, app.server, pageOrigin())
      if (target.ok) silentSandboxes.delete(target.origin)
    }
    setFallback(undefined)
    setBroken(false)
    setOnOrigin(false)
    setReload((n) => n + 1)
  }

  if (collapsed) {
    return (
      <McpAppLine
        app={app}
        note={L.appHidden}
        action={L.appShow}
        onAction={() => setCollapsed(false)}
        labels={labels}
        className={className}
      />
    )
  }

  const waiting = waitingNow
  const panel = variant === 'panel'
  // The note under a tall app offers full screen too - where the host allows it and the app
  // declared it (read when the note is drawn: after the app's handshake and its size).
  const canFullscreen =
    allowFullscreen && Boolean(bridgeRef.current?.appDisplayModes?.includes('fullscreen'))
  const sandboxed = placement?.mode === 'origin' && onOrigin
  const sandboxNote =
    placement?.mode === 'origin'
      ? onOrigin
        ? L.appSandboxOrigin(placement.origin)
        : undefined
      : placement?.reason
        ? L.appSandboxFallback(L.appSandboxReasons[placement.reason])
        : undefined
  const badge = (
    <span title={sandboxNote}>
      <LockIcon size={11} /> {sandboxed ? L.appSandboxedOrigin : L.appSandboxed}
    </span>
  )
  const body = !loaded ? (
    <div className="awr-frame__status">
      <SpinnerIcon size={13} /> {L.appLoading}
    </div>
  ) : 'unavailable' in loaded ? (
    <div className="awr-frame__status awr-frame__status--error" role="alert">
      <AlertIcon size={13} /> {L.appUnavailable(app.server)}
    </div>
  ) : 'error' in loaded ? (
    <div className="awr-frame__status awr-frame__status--error" role="alert">
      <AlertIcon size={13} /> {L.appFailed(loaded.error)}
    </div>
  ) : broken ? (
    <div className="awr-frame__status awr-frame__status--error" role="alert">
      <AlertIcon size={13} /> {L.appSandboxBroken}
    </div>
  ) : (
    <div className="awr-frame__well">
      {placement?.mode === 'origin' ? (
        <iframe
          // The shell (ours, this page's origin, no script) around the sandbox page.
          key={`${reload}:origin`}
          ref={iframeRef}
          className="awr-frame__iframe"
          title={L.appFrameName(app.server)}
          sandbox={MCP_APP_SANDBOX_FRAME_TOKENS}
          referrerPolicy="no-referrer"
          srcDoc={doc}
          onLoad={() => shellLoaded.current?.()}
          data-color-scheme={scheme}
          style={panel || fullscreen ? undefined : { height }}
        />
      ) : (
        <iframe
          // A reload is a new frame: a new window, a new bridge, the app from the start.
          key={`${reload}:opaque`}
          ref={iframeRef}
          className="awr-frame__iframe"
          title={L.appFrameName(app.server)}
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          srcDoc={doc}
          data-color-scheme={scheme}
          style={panel || fullscreen ? undefined : { height }}
        />
      )}
    </div>
  )
  const exit = (
    <button
      ref={exitRef}
      type="button"
      className="awr-btn awr-frame__exit"
      title={`${L.appFullscreenExit} (${L.appFullscreenKey})`}
      onClick={() => leaveRef.current?.()}
    >
      <ShrinkIcon size={14} /> {L.appFullscreenExit}{' '}
      <kbd className="awr-frame__key">{L.appFullscreenKey}</kbd>
    </button>
  )
  // The focus stays inside while it is full screen: past either end, it comes round.
  const guard = (to: 'exit' | 'app') => (
    <span
      className="awr-frame__guard"
      tabIndex={0}
      aria-hidden="true"
      onFocus={() => (to === 'exit' ? exitRef.current : iframeRef.current)?.focus()}
    />
  )

  return (
    <>
      {fullscreen && (
        // The place the app had in the transcript, kept while it is shown full screen.
        <div className="awr-frame__holder" style={{ height: holder }} aria-hidden="true" />
      )}
      <div
        ref={rootRef}
        className={[
          'awr-frame awr-frame--app',
          panel && 'awr-frame--panel',
          hasPrompts && 'has-prompts',
          fullscreen && 'awr-frame--fullscreen',
          waiting && 'is-waiting',
          className,
        ]
          .filter(Boolean)
          .join(' ')}
        style={fullscreen && fullRect ? fullRect : undefined}
        data-app={app.id}
        data-display={fullscreen ? 'fullscreen' : 'inline'}
        data-sandbox={
          placement?.mode === 'origin' ? (onOrigin ? 'origin' : 'connecting') : placement?.mode
        }
        {...(fullscreen
          ? { role: 'dialog', 'aria-modal': true, 'aria-label': L.appFrom(app.server) }
          : {})}
      >
        {fullscreen ? guard('app') : null}
        <div className="awr-frame__head">
          <AppIcon size={14} className="awr-frame__icon" />
          {fullscreen ? (
            <div className="awr-frame__label">
              <span className="awr-frame__titles">
                <span className="awr-frame__title">{L.appFrom(app.server)}</span>
                <span className="awr-frame__badges">
                  {badge} · {L.appFullscreenBadge}
                </span>
              </span>
              {waiting && (
                <button
                  type="button"
                  className="awr-frame__state"
                  title={L.appWaitingFocus}
                  onClick={focusPrompt}
                >
                  {L.appWaiting}
                </button>
              )}
            </div>
          ) : panel ? (
            <div className="awr-frame__label">
              <span className="awr-frame__titles">
                <span className="awr-frame__title">{L.appFrom(app.server)}</span>
                <span className="awr-frame__badges">
                  {badge} · {app.resourceUri}
                </span>
              </span>
              {waiting && (
                <button
                  type="button"
                  className="awr-frame__state"
                  title={L.appWaitingFocus}
                  onClick={focusPrompt}
                >
                  {L.appWaiting}
                </button>
              )}
            </div>
          ) : (
            <div className="awr-frame__label">
              <span className="awr-frame__title">{L.appFrom(app.server)}</span>
              <span className="awr-frame__badges">{badge}</span>
              {waiting && (
                <button
                  type="button"
                  className="awr-frame__state"
                  title={L.appWaitingFocus}
                  onClick={focusPrompt}
                >
                  {L.appWaiting}
                </button>
              )}
            </div>
          )}
          {fullscreen ? (
            exit
          ) : panel ? (
            <>
              <button
                type="button"
                className="awr-frame__btn"
                aria-label={L.appReload}
                title={L.appReload}
                onClick={doReload}
              >
                <ReloadIcon size={15} />
              </button>
              {onClosePanel && (
                <button
                  type="button"
                  className="awr-frame__btn"
                  aria-label={L.appClosePanel}
                  title={L.appClosePanel}
                  onClick={onClosePanel}
                >
                  <XIcon size={15} />
                </button>
              )}
            </>
          ) : (
            <>
              {onOpenPanel && (
                <button
                  type="button"
                  className="awr-frame__btn"
                  aria-label={L.appOpenPanel}
                  title={L.appOpenPanel}
                  onClick={onOpenPanel}
                >
                  <PanelIcon size={15} />
                </button>
              )}
              <button
                type="button"
                className={`awr-frame__btn${menu ? ' is-on' : ''}`}
                aria-label={L.appMenu}
                title={L.appMenu}
                aria-haspopup="menu"
                aria-expanded={menu}
                onClick={() => setMenu((m) => !m)}
              >
                <MoreIcon size={15} />
              </button>
            </>
          )}
        </div>
        {menu && !panel && !fullscreen && (
          <div className="awr-frame__menu" role="menu" ref={menuRef}>
            <button
              type="button"
              role="menuitem"
              className="awr-frame__menuitem"
              onClick={doReload}
            >
              <ReloadIcon size={14} /> {L.appReload}
            </button>
            {onOpenPanel && (
              <button
                type="button"
                role="menuitem"
                className="awr-frame__menuitem"
                onClick={() => {
                  setMenu(false)
                  onOpenPanel()
                }}
              >
                <PanelIcon size={14} /> {L.appOpenPanel}
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              className="awr-frame__menuitem"
              onClick={() => {
                setMenu(false)
                setCollapsed(true)
              }}
            >
              <EyeOffIcon size={14} /> {L.appHide}
            </button>
            <div className="awr-frame__menusep" />
            <p className="awr-frame__menunote">{L.appServedBy(app.server, app.resourceUri)}</p>
            {sandboxNote && <p className="awr-frame__menunote">{sandboxNote}</p>}
          </div>
        )}
        {hasPrompts && (
          <div
            ref={promptsRef}
            className="awr-frame__prompts"
            role="region"
            aria-label={L.appPromptsLabel(app.server)}
            tabIndex={-1}
            data-testid="app-prompts"
          >
            {prompts}
          </div>
        )}
        {body}
        {overflow && !panel && !fullscreen && (
          <div className="awr-frame__tall" data-testid="app-taller">
            <AlertIcon size={11} />
            <span className="awr-frame__footmeta">{L.appTaller}</span>
            {canFullscreen && (
              <button
                type="button"
                className="awr-btn awr-frame__show"
                onClick={() => enterRef.current?.()}
              >
                <ExpandIcon size={13} /> {L.appFullscreenEnter}
              </button>
            )}
            {onOpenPanel && (
              <button type="button" className="awr-btn awr-frame__show" onClick={onOpenPanel}>
                <PanelIcon size={13} /> {L.appOpenPanel}
              </button>
            )}
          </div>
        )}
        {panel ? (
          <div className="awr-frame__foot">
            <LockIcon size={11} />{' '}
            <span className="awr-frame__footmeta">{L.appPanelNote(app.server)}</span>
          </div>
        ) : showCalls && calls.length > 0 ? (
          <div className="awr-frame__foot">
            <ToolIcon size={11} />
            <span className="awr-frame__footmeta">
              {L.appRan(
                calls.map((c) => (c.ok ? c.name : `${c.name} (${L.appRefused})`)).join(' · '),
              )}
            </span>
          </div>
        ) : null}
        {fullscreen ? guard('exit') : null}
      </div>
    </>
  )
}

export interface McpAppLineProps {
  app: AppView
  /** What the line says after the title ("hidden", "open in the panel"). */
  note: ReactNode
  /** The button ("Show", "Bring back"). */
  action: ReactNode
  onAction: () => void
  labels?: AgentLabelsOverride
  className?: string
}

/** An app folded to one line: where it was, and the button that brings it back. */
export const McpAppLine = ({ app, note, action, onAction, labels, className }: McpAppLineProps) => {
  const L = useLabels(labels)
  return (
    <div
      className={['awr-frame awr-frame--app awr-frame--line', className].filter(Boolean).join(' ')}
      data-app={app.id}
    >
      <div className="awr-frame__head">
        <AppIcon size={14} className="awr-frame__icon" />
        <div className="awr-frame__label">
          <span className="awr-frame__title">{L.appFrom(app.server)}</span>
          <span className="awr-frame__badges">{note}</span>
        </div>
        <button type="button" className="awr-btn awr-frame__show" onClick={onAction}>
          {action}
        </button>
      </div>
    </div>
  )
}
