/**
 * The element's inputs → `<AgentChat>`'s props, as pure functions: no React, no DOM, no clock.
 * `element.ts` keeps the inputs (properties and attributes) and `chat.tsx` draws them; everything
 * that decides WHAT is drawn is here, so it is tested without a browser (`tests/props.test.ts`).
 */

/** The colour schemes the chat knows (`<AgentChat theme>`). */
import {
  chatPresetIdOf,
  chatPresetLook,
  chatPresetOf,
  isThinkingChoice,
  thinkingLevelsOf,
  type AgentMotion,
  type AgentSkin,
  type ChatPresetId,
  type ThinkingChoice,
} from '@dudko.dev/agent-web-ui'

export type ElementTheme = 'auto' | 'light' | 'dark'

const THEMES: readonly ElementTheme[] = ['auto', 'light', 'dark']

/**
 * `theme="dark"` (or `data-awr-theme`, the stylesheet's own attribute) as the chat's theme. Only
 * the three names, any case, surrounding blanks ignored; anything else is `undefined` (the next
 * source decides, finally `'auto'`).
 */
export const parseTheme = (value: unknown): ElementTheme | undefined => {
  if (typeof value !== 'string') return undefined
  const theme = value.trim().toLowerCase()
  return (THEMES as readonly string[]).includes(theme) ? (theme as ElementTheme) : undefined
}

/**
 * A boolean attribute that may also say no: absent → `undefined`; `""`, `"true"`, `"on"`, `"yes"`
 * → true; `"false"`, `"off"`, `"no"`, `"0"` → false; anything else → `undefined`.
 */
export const parseSwitch = (value: string | null | undefined): boolean | undefined => {
  if (value === null || value === undefined) return undefined
  const v = value.trim().toLowerCase()
  if (v === '' || v === 'true' || v === 'on' || v === 'yes' || v === '1') return true
  if (v === 'false' || v === 'off' || v === 'no' || v === '0') return false
  return undefined
}

/**
 * The `thinking` attribute: one of the chat's levels (`auto`, `off`, `low`, `medium`, `high`;
 * any case, blanks around it), else `undefined`.
 */
export const parseThinking = (value: string | null | undefined): ThinkingChoice | undefined => {
  const v = value?.trim().toLowerCase()
  return isThinkingChoice(v) ? v : undefined
}

/**
 * The `thinking-levels` attribute: the levels the chat offers, separated by blanks or commas
 * (`"auto low high"`); unknown names left out. Absent, or none known: `undefined` (all of them).
 */
export const parseThinkingLevels = (
  value: string | null | undefined,
): ThinkingChoice[] | undefined => {
  if (value === null || value === undefined) return undefined
  const known = value
    .toLowerCase()
    .split(/[\s,]+/)
    .filter(isThinkingChoice)
  return known.length ? thinkingLevelsOf(known) : undefined
}

/** The collectors the `page-context` attribute may switch on (each `true`; finer settings: the property). */
export const PAGE_CONTEXT_SWITCHES = [
  'url',
  'path',
  'title',
  'language',
  'referrer',
  'focus',
  'selection',
  'geolocation',
  'viewport',
  'scroll',
  'headings',
  'time',
  'colorScheme',
  'device',
] as const

/**
 * The `page-context` attribute: the collectors to switch on, separated by spaces or commas
 * (`"path title selection"`). Unknown names are left out (and returned in `unknown`); an empty or
 * absent attribute is `undefined` - nothing shared. A form field's value is never switched on
 * from the markup (`focus` reads the element, not its value): that is the property's
 * `{ collect: { focus: { includeValues: true } } }`.
 */
export const parsePageContextAttribute = (
  value: string | null | undefined,
): { options?: { collect: Record<string, true> }; unknown: string[] } => {
  if (typeof value !== 'string') return { unknown: [] }
  const collect: Record<string, true> = {}
  const unknown: string[] = []
  for (const name of value.split(/[\s,]+/).filter(Boolean)) {
    if ((PAGE_CONTEXT_SWITCHES as readonly string[]).includes(name)) collect[name] = true
    else unknown.push(name)
  }
  return Object.keys(collect).length ? { options: { collect }, unknown } : { unknown }
}

/**
 * The language the chat's labels are loaded in: the element's `lang` (an attribute, or the
 * built-in `lang` property, which reflects it); `undefined` when it has none (English, the
 * package's own words). A tag is passed on as written - `loadAgentLabels` picks the nearest of its
 * 33 languages, English for an unknown one - but only a plausible BCP-47 shape is: letters,
 * digits and hyphens, at most 35 characters.
 */
export const parseLang = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined
  const lang = value.trim()
  return /^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$/.test(lang) && lang.length <= 35 ? lang : undefined
}

/** A string attribute as text: trimmed, `undefined` when empty or absent. */
export const parseText = (value: string | null | undefined): string | undefined => {
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  return text ? text : undefined
}

/**
 * The `<AgentChat>` props a host may set through the element's `options` property: the ones that
 * are DATA - booleans, numbers, strings, plain objects and functions that return data, the core's
 * objects (a workspace, an MCP Apps connection), a DOM element (`appPanel`). React render props
 * (`render*`), slots, swappable `components`, `controller`, `style` and every other key are not
 * taken: a page without React cannot give them, and the element has its own ways for what they do
 * (slots, `renderToolCard` returning a DOM node or text, `labels`, CSS).
 */
export const CHAT_OPTION_KEYS = [
  'showActivity',
  'showToolCalls',
  'showUsage',
  'showThoughts',
  'showNotes',
  'showLearned',
  'showTiers',
  'showReplanFailed',
  'showDecisions',
  'showSearchResults',
  'showSubagents',
  'showMedia',
  'showFileChips',
  'showNamedFiles',
  'showToolCards',
  'htmlPreview',
  'stoppableSubagents',
  'showTotalUsage',
  'showStatus',
  'showApprovalMode',
  'showContext',
  'activityOpen',
  'showElicitation',
  'showQuestions',
  'showSkillPreview',
  'showSiteNote',
  'showPageContext',
  'showThinking',
  'showOtherTabs',
  'showUnsaved',
  'showChatNotHere',
  'showChatActivity',
  'confirmDeleteAnswering',
  'showCardChat',
  'showStopAll',
  'showRunRefusal',
  'showChatSearch',
  'showFileSearch',
  'chatSearch',
  'fileSearch',
  'defaultHistoryOpen',
  'defaultFilesOpen',
  'narrowWidth',
  'showFilesPanel',
  'showFilesMenu',
  'showFilesNote',
  'fileFolders',
  'openFolders',
  'onOpenFoldersChange',
  'resizableHistory',
  'resizableFiles',
  'historyWidth',
  'filesWidth',
  'onHiddenDrafts',
  'onHistoryWidthChange',
  'onFilesWidthChange',
  'readAloud',
  'imageViewer',
  'classNames',
  'className',
  'mcpApps',
  'showApps',
  'appSandbox',
  'appFullscreen',
  'appDownloads',
  'appSampling',
  'appsCollapsed',
  'appPanel',
  'onAppPanel',
  'elicitations',
  'onElicitationAnswer',
  'textOnly',
  'allowRemember',
  'hostSettings',
  'showHostChanges',
] as const

/** The composer's options a host may set through the element's `composer` property (data only). */
export const COMPOSER_OPTION_KEYS = [
  'placeholder',
  'model',
  'thinking',
  'commands',
  'builtinCommands',
  'onNewChat',
  'newChatDisabled',
  'skillCommands',
  'showCommands',
  'attachments',
  'convertFile',
  'convert',
  'dropZone',
  'speech',
  'voiceMessage',
  'showTimer',
  'showAgents',
  'showApprovalMode',
  'showNotices',
  'steering',
  'showQueued',
  'compactWidth',
  'longText',
  'showInputCounter',
  'disabled',
  'draft',
  'textOnly',
] as const

/**
 * The keys of `value` that are in `allowed`, with their values; every other key is left out and
 * named in `dropped` (the element warns about them once). A value that is not a plain object
 * gives `{}`.
 */
export const pickOptions = <K extends string>(
  value: unknown,
  allowed: readonly K[],
): { picked: Partial<Record<K, unknown>>; dropped: string[] } => {
  if (!isPlainObject(value)) return { picked: {}, dropped: [] }
  const picked: Partial<Record<K, unknown>> = {}
  const dropped: string[] = []
  for (const [key, v] of Object.entries(value)) {
    if ((allowed as readonly string[]).includes(key)) {
      // `dropZone` may only be one of the composer's own words here: a React ref is not data.
      if (key === 'dropZone' && v !== 'self' && v !== 'window') {
        dropped.push(key)
        continue
      }
      picked[key as K] = v
    } else dropped.push(key)
  }
  return { picked, dropped }
}

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/**
 * `backend-credentials`: `fetch`'s `credentials` for the gateway - `'include'` (a cookie sent
 * cross-site), `'same-origin'` or `'omit'`; anything else is `undefined` (the default,
 * `'same-origin'`).
 */
export const parseCredentials = (value: unknown): RequestCredentials | undefined => {
  if (typeof value !== 'string') return undefined
  const v = value.trim().toLowerCase()
  return v === 'include' || v === 'same-origin' || v === 'omit' ? v : undefined
}

/**
 * `backend`: the gateway's base URL - `http(s)` (absolute, or relative to the page, resolved
 * against `base`); anything else (`javascript:`, `data:`, a blank) is `undefined`, and the element
 * stays as it is without one.
 */
export const parseBackend = (value: unknown, base?: string): string | undefined => {
  if (typeof value !== 'string' || !value.trim()) return undefined
  try {
    const url = new URL(value.trim(), base)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined
    if (url.username || url.password) return undefined
    return url.href.replace(/(?<!\/)\/+$/, '')
  } catch {
    return undefined
  }
}

/**
 * `session`: the id of a gateway session to continue - the gateway's id shape
 * (`[A-Za-z0-9_-]{1,64}`), else `undefined`.
 */
export const parseSessionId = (value: unknown): string | undefined =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value.trim()) ? value.trim() : undefined

/**
 * Where `session-storage` keeps the session's id: `'tab'` - `sessionStorage`, this tab only (the
 * default); `'browser'` - `localStorage`, every tab of the site, followed across tabs.
 */
export type SessionPersist = 'tab' | 'browser'

/** `session-persist`: `tab` | `browser` (any case, trimmed), else `undefined`. */
export const parseSessionPersist = (value: unknown): SessionPersist | undefined => {
  if (typeof value !== 'string') return undefined
  const v = value.trim().toLowerCase()
  return v === 'tab' || v === 'browser' ? v : undefined
}

/**
 * Another tab changed the storage (a `storage` event): what it means for the session kept under
 * `key`. `undefined` - nothing of ours (another key); `{ sessionId }` - the session to be on now
 * (`undefined`: none - the key removed, the storage cleared, or a value that is no session id).
 */
export const sessionOfStorageChange = (
  change: { key: string | null; newValue: string | null },
  key: string,
): { sessionId: string | undefined } | undefined => {
  // `key: null`: the whole storage cleared (`localStorage.clear()`).
  if (change.key !== null && change.key !== key) return undefined
  return { sessionId: change.key === null ? undefined : parseSessionId(change.newValue) }
}

/** What the element holds, read by {@link chatPropsOf}. */
export interface ElementInputs {
  /**
   * The chat talks to an agent on a server (`backend`): then by default text only, no saved chats,
   * no consent-mode chip, no context meter and no "Always allow" - each given explicitly wins.
   */
  remote?: boolean
  /** `text-only` / `textOnly`: the chat's `textOnly` (default: true for `remote`, else false). */
  textOnly?: boolean
  /** The chat's title: the `chatTitle` property, else the `title` attribute. */
  title?: string
  /** The placeholder of the message box: the `placeholder` attribute / property. */
  placeholder?: string
  /** The `theme` property, else the `theme` attribute, else `data-awr-theme`. */
  theme?: ElementTheme
  /** The `motion` property, else the `motion` attribute, else `data-awr-motion`. */
  motion?: AgentMotion
  /** The `skin` property, else the `skin` attribute, else `data-awr-skin`. */
  skin?: AgentSkin
  /**
   * The `preset` property, else the `preset` attribute: its tokens (`data-awr-preset`), and its
   * theme and skin where `theme` / `skin` are not given.
   */
  preset?: ChatPresetId
  /** Markdown answers (default true). */
  markdown?: boolean
  /** `options` (only {@link CHAT_OPTION_KEYS} are read). */
  options?: unknown
  /** `composer`: `false` hides it; an object gives its options ({@link COMPOSER_OPTION_KEYS}). */
  composer?: unknown
  /** `history`: `true` / `false` / a `ChatHistoryStore` (or any `ChatRecordStore`). Default true: saved chats. */
  history?: unknown
  /** `files`: the core's `VirtualFileSystem` (the files panel, the chips, attachments). */
  files?: unknown
  /** `pageContext` (the property), else the `page-context` attribute's switches. */
  pageContext?: unknown
}

/** The Markdown renderers, given by the caller (the React package's `./markdown`). */
export interface MarkdownRenderers<C, F> {
  renderContent: C
  renderFileContent: F
}

/**
 * The data props of `<AgentChat>` for the element's inputs. React nodes (the empty state, slots,
 * a tool card) are added by `chat.tsx`; labels are given to the chat's provider there.
 *
 * - `title` and `placeholder` are text (the chat draws them as text nodes).
 * - `theme` is one of the three names; default `'auto'`. So is `motion` (`'auto'`, `'reduced'`,
 *   `'none'`), and `skin` a skin's name (default `'default'`). A `preset` (a known id only) gives
 *   its theme and skin where those are not given, and is passed on (`data-awr-preset`).
 * - Markdown is ON unless `markdown` is false: then answers are plain text, as `<AgentChat>`'s own
 *   default.
 * - `history` defaults to `true` (saved chats in IndexedDB), as a chat on a page is expected to
 *   keep its conversations; `false` turns it off. With `remote` it defaults to `false`: the
 *   conversation is the server's session.
 * - With `remote`: `textOnly`, no consent-mode chip, no context meter, no "Always allow" - unless
 *   `options` (or `text-only`) say otherwise.
 * - The composer's `placeholder` attribute wins over `composer.placeholder`.
 */
export const chatPropsOf = <C, F>(
  inputs: ElementInputs,
  markdown: MarkdownRenderers<C, F>,
): { props: Record<string, unknown>; dropped: string[] } => {
  const options = pickOptions(inputs.options, CHAT_OPTION_KEYS)
  // An agent on a server: what makes no sense there is off unless the page turns it on.
  const props: Record<string, unknown> = {
    ...(inputs.remote
      ? { showApprovalMode: false, showContext: false, allowRemember: false, textOnly: true }
      : {}),
    ...options.picked,
  }
  if (inputs.textOnly !== undefined) props.textOnly = inputs.textOnly
  const dropped = options.dropped.map((key) => `options.${key}`)

  if (inputs.title !== undefined) props.title = inputs.title
  // A preset: its id on the chat, its theme and skin under the page's own.
  const preset = chatPresetIdOf(inputs.preset)
  const look = chatPresetLook(preset ? chatPresetOf(preset) : undefined, inputs)
  if (preset) props.preset = preset
  props.theme = look.theme
  props.motion = inputs.motion ?? 'auto'
  props.skin = look.skin
  if (inputs.markdown !== false) {
    props.renderContent = markdown.renderContent
    props.renderFileContent = markdown.renderFileContent
  }
  props.history = inputs.history === undefined ? !inputs.remote : inputs.history
  if (inputs.files !== undefined) props.files = inputs.files
  if (inputs.pageContext && typeof inputs.pageContext === 'object') {
    props.pageContext = inputs.pageContext
  }

  if (inputs.composer === false) props.composer = false
  else {
    const composer = pickOptions(inputs.composer, COMPOSER_OPTION_KEYS)
    dropped.push(...composer.dropped.map((key) => `composer.${key}`))
    const picked: Record<string, unknown> = { ...composer.picked }
    if (inputs.placeholder !== undefined) picked.placeholder = inputs.placeholder
    props.composer = picked
  }
  return { props, dropped }
}

/**
 * Whether two `config` values are the same agent's: the same object. A NEW object - even with the
 * same fields - builds a new agent (the element cannot tell that a function or a store inside it is
 * "the same" by value); setting the very object it has again changes nothing.
 */
export const sameConfig = (a: unknown, b: unknown): boolean => a === b
