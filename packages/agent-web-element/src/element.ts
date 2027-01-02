/**
 * `@dudko.dev/agent-web-element/element` - the element's class and `defineAgentChat`, with NO side
 * effect: importing this file defines no tag. The package's main entry (`src/index.ts`) defines
 * `<dd-agent-chat>`.
 *
 * The element keeps what the page gives it - properties (objects, functions) and a few string
 * attributes - and draws the React package's `<AgentChat>` with them (`chat.tsx`). It holds no
 * agent logic of its own.
 */
import type { BrowserAgentConfig, RunResult } from '@dudko.dev/agent-web'
import {
  AGENT_MOTIONS,
  agentMotionOf,
  agentSkinOf,
  chatPresetIdOf,
  chatPresetLook,
  chatPresetOf,
  chatIdOf,
  defaultLabels,
  mergeLabels,
  type AgentLabelsOverride,
  type AgentMotion,
  type AgentSkin,
  type ChatMessage,
  type ChatPresetId,
  type PageContextOptions,
  type ThinkingChoice,
  type ToolCallView,
} from '@dudko.dev/agent-web-ui'
import { loadAgentLabels } from '@dudko.dev/agent-web-ui/locales'
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { RunGoalOptions, RunRefusal, UseAgentReturn } from '@dudko.dev/agent-web-react'
import {
  linkPolicyOf,
  markdownContent,
  markdownContentWith,
  markdownFileContent,
  parseLinkHosts,
} from '@dudko.dev/agent-web-react/markdown'
import type { RemoteAgentHeaders } from '@dudko.dev/agent-web-react'
import { ElementChat, type ElementAgentOptions, type HostContent } from './chat.js'
import type { ElementVoice } from './voice-layer.js'
import { AGENT_EVENTS, EVENT_INIT, type ChatChangeDetail } from './events.js'
import {
  chatPropsOf,
  parseBackend,
  parseCredentials,
  parseSessionId,
  parseSessionPersist,
  parseLang,
  parsePageContextAttribute,
  parseSwitch,
  parseText,
  parseTheme,
  parseThinking,
  parseThinkingLevels,
  sessionOfStorageChange,
  type ElementTheme,
  type SessionPersist,
} from './props.js'
import { adoptShadowStyles, adoptStyles } from './styles.js'

export * from './events.js'
// The saved chats' store, for the `history` property (`new ChatHistoryStore({ dbName })`, or a
// `ChatRecordStore` of your own): from the element, so a page on the browser build needs no second
// import.
export {
  ChatHistoryStore,
  type ChatRecordStore,
  type ChatHistoryStoreOptions,
} from '@dudko.dev/agent-web-ui'
// The chat-id rule and `#chat=<id>` (the `chat` attribute / property; a page's own binding).
export { chatFragment, chatIdOf, chatIdOfFragment, isChatId } from '@dudko.dev/agent-web-ui'
export {
  CHAT_OPTION_KEYS,
  COMPOSER_OPTION_KEYS,
  chatPropsOf,
  PAGE_CONTEXT_SWITCHES,
  parseBackend,
  parseCredentials,
  parsePageContextAttribute,
  parseSessionId,
  parseSessionPersist,
  parseLang,
  parseSwitch,
  parseText,
  parseTheme,
  parseThinking,
  parseThinkingLevels,
  pickOptions,
  sessionOfStorageChange,
  type ElementInputs,
  type ElementTheme,
  type SessionPersist,
} from './props.js'
export {
  CHAT_CSS,
  elementCss,
  shadowChatCss,
  shadowCss,
  hostSkinTokens,
  hostPresetTokens,
  presetTokens,
  skinTokens,
  ICON_SHAPES,
  RESET_TAGS,
  splitSelectors,
  topLevelRules,
} from './styles.js'
export type { ElementAgentOptions, ElementRemote, HostContent } from './chat.js'
export type { ElementVoice, ElementVoiceConversation, ElementVoiceTurns } from './voice-layer.js'

/** The tag `@dudko.dev/agent-web-element` defines. */
export const AGENT_CHAT_TAG = 'dd-agent-chat'

/** The places a page can put its own content: `<div slot="empty">…</div>` inside the element. */
export const SLOT_NAMES = [
  'empty',
  'header',
  'header-start',
  'header-end',
  'before-messages',
  'after-messages',
  'footer-start',
  'sidebar',
] as const
export type SlotName = (typeof SLOT_NAMES)[number]

/**
 * The attribute that keeps an element in the light DOM (no shadow root), read when it is first
 * connected: `<dd-agent-chat light-dom>`. `defineAgentChat(tag, { shadow: false })` does it for
 * every element of a tag.
 */
export const LIGHT_DOM_ATTRIBUTE = 'light-dom'

/** The attributes the element reads. */
export const OBSERVED_ATTRIBUTES = [
  'title',
  'chat-title',
  'lang',
  'theme',
  'data-awr-theme',
  'motion',
  'data-awr-motion',
  'skin',
  'data-awr-skin',
  'preset',
  'placeholder',
  'markdown',
  'link-hosts',
  'backend',
  'backend-credentials',
  'session',
  'session-storage',
  'session-persist',
  'chat',
  'text-only',
  'page-context',
  'thinking',
  'thinking-levels',
  'background-runs',
] as const

/** `useAgent`'s `backgroundRuns`. */
export type ElementBackgroundRuns = NonNullable<ElementAgentOptions['backgroundRuns']>

/** A tool call drawn by the page: a DOM node, a string (drawn as TEXT, never as HTML), or nothing. */
export type RenderToolCard = (call: ToolCallView, message: ChatMessage) => HostContent

// On a server (SSR) there is no HTMLElement: the class extends a stand-in, and nothing is defined.
const Base: typeof HTMLElement =
  typeof HTMLElement === 'undefined' ? (class {} as unknown as typeof HTMLElement) : HTMLElement

/**
 * `<dd-agent-chat>`: the chat of `@dudko.dev/agent-web-react` in a custom element. See the
 * README for every property, attribute, slot and event.
 */
export class AgentChatElement extends Base {
  static get observedAttributes(): string[] {
    return [...OBSERVED_ATTRIBUTES]
  }

  /**
   * Whether an element of this class puts the stylesheets where its chat is: its shadow root, or
   * (in the light DOM) its document (`defineAgentChat`).
   */
  static adoptsStyles = true

  /**
   * Whether an element of this class draws its chat in an open shadow root (`defineAgentChat`;
   * the `light-dom` attribute keeps one element out of it).
   */
  static shadow = true

  #config: BrowserAgentConfig | undefined
  #configVersion = 0
  #agentOptions: ElementAgentOptions | undefined
  #labels: AgentLabelsOverride | undefined
  #theme: ElementTheme | undefined
  #motion: AgentMotion | undefined
  #skin: AgentSkin | undefined
  /** The custom state the host carries for its skin (`skin-<name>`), to take off at a change. */
  #skinState: string | undefined
  #preset: ChatPresetId | undefined
  /** The custom state the host carries for its preset (`preset-<id>`), to take off at a change. */
  #presetState: string | undefined
  #chatTitle: string | undefined
  #placeholder: string | undefined
  #markdown: boolean | undefined
  #linkHosts: string[] | undefined
  // The answers' renderer for the link allowlist in force (made again only when it changes).
  #content: { hosts: string; render: typeof markdownContent } | undefined
  #emptyState: HostContent
  #history: unknown
  #files: unknown
  #composer: unknown
  #options: unknown
  #renderToolCard: RenderToolCard | undefined
  #voice: ElementVoice | undefined
  #backend: string | undefined
  #backendHeaders: RemoteAgentHeaders | undefined
  #backendCredentials: RequestCredentials | undefined
  #backendFetch: typeof fetch | undefined
  // The gateway session: `undefined` - not set (the attribute, then `session-storage`, decide);
  // `null` - none (forgotten, or a new chat).
  #session: string | null | undefined
  #sessionPersist: SessionPersist | undefined
  // The saved chat (local mode): `undefined` - not set (the attribute decides); `null` - none (a
  // new chat). Kept up to date with the chat shown, so the getter reads it.
  #chat: string | null | undefined
  // The session the chat was last drawn on (the getter may already read another tab's new one).
  #drawnSession: string | undefined
  // A chat is on screen (since the last connect): a new language then keeps it, and its words
  // change when they arrive - drawing nothing meanwhile would unmount the chat, and with it the
  // agent, the run under way and the conversation.
  #drawn = false
  // The `storage` listener while connected (another tab's change of the kept session).
  #storageListener: ((event: StorageEvent) => void) | undefined
  #textOnly: boolean | undefined
  #backgroundRuns: ElementBackgroundRuns | undefined
  #thinking: ThinkingChoice | undefined
  #thinkingLevels: ThinkingChoice[] | undefined
  #pageContext: PageContextOptions | undefined

  // The labels of `lang`: loaded on demand; `undefined` while none is needed or loading.
  #langLabels: { lang: string; labels: AgentLabelsOverride } | undefined
  #langWanted: string | undefined

  #root: Root | undefined
  #mount: HTMLDivElement | undefined
  // Where the chat is drawn, decided when the element is first connected and kept for its life (a
  // shadow root cannot be taken off again).
  #inShadow: boolean | undefined
  #internals: ElementInternals | undefined
  #slots = new Map<SlotName, Node[]>()
  #observer: MutationObserver | undefined
  #controller: UseAgentReturn | undefined
  #scheduled = false
  #warned = new Set<string>()

  // ── Properties ──────────────────────────────────────────────────────────────────────────────

  /**
   * The agent's configuration: what `createAgent` of `@dudko.dev/agent-web` takes (`model`,
   * `credentials`, `tools`, `memory`, `toolApproval`, …). Until it (or `backend`) is set the
   * element draws nothing; with `backend` it is not used. A NEW object builds a new agent; the
   * same object set again changes nothing.
   */
  get config(): BrowserAgentConfig | undefined {
    return this.#config
  }
  set config(value: BrowserAgentConfig | undefined) {
    if (value === this.#config) return
    this.#config = value ?? undefined
    this.#configVersion += 1
    this.#update()
  }

  /**
   * `useAgent`'s options (`maxEvents`, `approvals`, `questions`, `watch`, `appToolGrants`, …):
   * read when the agent is built. `deps`, `onEvent` and `autoStart` are the element's own.
   */
  get agentOptions(): ElementAgentOptions | undefined {
    return this.#agentOptions
  }
  set agentOptions(value: ElementAgentOptions | undefined) {
    this.#agentOptions = value ?? undefined
    this.#update()
  }

  /** Any of the chat's words (`AgentLabelsOverride`), over the language's (`lang`). */
  get labels(): AgentLabelsOverride | undefined {
    return this.#labels
  }
  set labels(value: AgentLabelsOverride | undefined) {
    this.#labels = value ?? undefined
    this.#update()
  }

  /**
   * `'auto'` (the device's scheme), `'light'` or `'dark'`. Wins over the attributes; with a
   * `preset` and neither, the preset's.
   */
  get theme(): ElementTheme {
    return this.#look().theme
  }
  set theme(value: ElementTheme | undefined) {
    this.#theme = parseTheme(value)
    this.#update()
  }

  /**
   * How the chat moves: `'auto'` (soft; a short fade without movement when the device asks for
   * reduced motion), `'reduced'` (that fade always) or `'none'`. Wins over the attributes.
   */
  get motion(): AgentMotion {
    return this.#motion ?? this.#motionAttribute() ?? 'auto'
  }
  set motion(value: AgentMotion | undefined) {
    this.#motion = agentMotionOf(value)
    this.#update()
  }

  /**
   * The chat's look as a whole: `'default'`, `'glass'` or a name of the page's own (its CSS
   * styles `dd-agent-chat[skin='name']`). Switched at run time; wins over the attributes.
   */
  get skin(): AgentSkin {
    return this.#look().skin
  }
  set skin(value: AgentSkin | undefined) {
    this.#skin = agentSkinOf(value)
    this.#update()
  }

  /**
   * A whole look in one word: a preset of `CHAT_PRESETS` (`'graphite'`, `'paper'`, `'liquid'`,
   * `'frost'`, `'terminal'`, `'contrast'`, `'orchid'`) - its tokens, and its theme and skin unless
   * `theme` / `skin` are set. A base to tweak: the page's own `--awr-*` on the element win over
   * its tokens. Wins over the `preset` attribute (an unknown id, a warning, or `undefined` leave
   * it to the attribute).
   */
  get preset(): ChatPresetId | undefined {
    return this.#preset ?? this.#presetAttribute()
  }
  set preset(value: ChatPresetId | undefined) {
    this.#preset = chatPresetIdOf(value)
    if (!this.#preset && typeof value === 'string' && value.trim()) this.#warnPreset(value)
    this.#update()
  }

  /** The chat's title (text). Wins over the `chat-title` and `title` attributes. */
  get chatTitle(): string | undefined {
    return this.#chatTitle ?? this.#titleAttribute()
  }
  set chatTitle(value: string | undefined) {
    this.#chatTitle = typeof value === 'string' ? value : undefined
    this.#update()
  }

  /** The message box's placeholder (text). Wins over the `placeholder` attribute. */
  get placeholder(): string | undefined {
    return this.#placeholder ?? parseText(this.getAttribute('placeholder'))
  }
  set placeholder(value: string | undefined) {
    this.#placeholder = typeof value === 'string' ? value : undefined
    this.#update()
  }

  /** Answers (and `.md` files) as Markdown: true by default; false draws them as plain text. */
  get markdown(): boolean {
    return this.#markdown ?? parseSwitch(this.getAttribute('markdown')) ?? true
  }
  set markdown(value: boolean | undefined) {
    this.#markdown = typeof value === 'boolean' ? value : undefined
    this.#update()
  }

  /**
   * The hosts an answer may link to (`host` or `host/path`, e.g. `github.com/dudko-dev`): any
   * other link is drawn as its words and its address, as text. Unset (the default): every safe
   * link is a link. A malformed entry keeps NO link (never every link). Wins over `link-hosts`
   * (the same list, separated by blanks or commas).
   */
  get linkHosts(): string[] | undefined {
    return this.#linkHosts ?? parseLinkHosts(this.getAttribute('link-hosts'))
  }
  set linkHosts(value: readonly string[] | undefined) {
    this.#linkHosts = Array.isArray(value)
      ? parseLinkHosts(value.filter((v) => typeof v === 'string').join(' '))
      : undefined
    this.#update()
  }

  // The answers' renderer: with a link allowlist, the React package's markdownContentWith.
  #renderContent(): typeof markdownContent {
    const hosts = this.linkHosts
    if (!hosts) return markdownContent
    const key = hosts.join(' ')
    if (this.#content?.hosts !== key) {
      this.#content = {
        hosts: key,
        render: markdownContentWith({ linkAllowed: linkPolicyOf(hosts) }),
      }
    }
    return this.#content.render
  }

  /**
   * What the chat shows before the first message: text, or a DOM node of the page's (the `empty`
   * slot wins over it).
   */
  get emptyState(): HostContent {
    return this.#emptyState
  }
  set emptyState(value: HostContent) {
    this.#emptyState = value
    this.#update()
  }

  /**
   * Saved chats: `true` (the default: IndexedDB, with the Chats panel), `false` (none), or a
   * `ChatHistoryStore` of `@dudko.dev/agent-web-ui` (any `ChatRecordStore` takes its place).
   */
  get history(): unknown {
    return this.#history
  }
  set history(value: unknown) {
    this.#history = value
    this.#update()
  }

  /** The workspace: the core's `VirtualFileSystem` (the Files panel, file chips, attachments). */
  get files(): unknown {
    return this.#files
  }
  set files(value: unknown) {
    this.#files = value
    this.#update()
  }

  /**
   * The message box: `false` hides it; an object gives its options (`commands`, `model`,
   * `thinking`, `attachments`, `convertFile`, `speech`, `longText`, …: data and
   * plain functions - see `COMPOSER_OPTION_KEYS`).
   */
  get composer(): unknown {
    return this.#composer
  }
  set composer(value: unknown) {
    this.#composer = value
    this.#update()
  }

  /**
   * The rest of `<AgentChat>`'s props that are data (`showUsage`, `htmlPreview`, `mcpApps`,
   * `appSandbox`, `readAloud`, `narrowWidth`, …: see `CHAT_OPTION_KEYS`). Other keys are ignored,
   * with a warning in the console.
   */
  get options(): unknown {
    return this.#options
  }
  set options(value: unknown) {
    this.#options = value
    this.#update()
  }

  /**
   * A tool call as a card in the answer: return a DOM node (a NEW one each call), a string (drawn
   * as text) or `null` for the calls you do not draw.
   */
  get renderToolCard(): RenderToolCard | undefined {
    return this.#renderToolCard
  }
  set renderToolCard(value: RenderToolCard | undefined) {
    this.#renderToolCard = typeof value === 'function' ? value : undefined
    this.#update()
  }

  /**
   * Voice in the chat: `{ turns, conversation }` - voice turn by turn (the waveform button of the
   * message box) and / or a conversation by voice, each on an engine YOUR page makes inside the
   * person's tap (`createVoiceTurns` / `createVoiceChat` of
   * `@dudko.dev/agent-web-ui/voice-session`, with your microphone, transcription and voice; the
   * chat to drive is handed to `create`). Unset: no voice, and none of its code is loaded. Local
   * and `backend` alike. A property only.
   */
  get voice(): ElementVoice | undefined {
    return this.#voice
  }
  set voice(value: ElementVoice | undefined) {
    this.#voice = value && typeof value === 'object' ? value : undefined
    this.#update()
  }

  /**
   * An agent on a SERVER instead of one built here: the swarm gateway's base URL (`http(s)`,
   * absolute or relative to the page). Wins over the `backend` attribute. With it the element
   * needs no `config`: no model, no key in the page. See the README's "An agent on a server".
   */
  get backend(): string | undefined {
    return this.#backend ?? parseBackend(this.getAttribute('backend'), this.#baseUri())
  }
  set backend(value: string | undefined) {
    this.#backend = parseBackend(value, this.#baseUri())
    this.#update()
  }

  /**
   * Headers for every request to the gateway: an object, or a function called before each request
   * (one that returns `{ authorization: 'Bearer <a signed visitor token>' }`). A property only - never
   * an attribute (a token in the markup would be in the page's HTML).
   */
  get backendHeaders(): RemoteAgentHeaders | undefined {
    return this.#backendHeaders
  }
  set backendHeaders(value: RemoteAgentHeaders | undefined) {
    this.#backendHeaders =
      typeof value === 'function' || (typeof value === 'object' && value !== null)
        ? value
        : undefined
    this.#update()
  }

  /**
   * The `fetch` the chat reaches the gateway with (default the page's own): a function with
   * `fetch`'s signature - one that carries each request over another channel (a VS Code webview's
   * `postMessage` to its extension host, a worker, a test double). It gets the full URL under
   * `backend`, the method, the headers and the body, and answers a `Response` (the events as a
   * streamed `text/event-stream` body). A property only; anything but a function is ignored.
   */
  get backendFetch(): typeof fetch | undefined {
    return this.#backendFetch
  }
  set backendFetch(value: typeof fetch | undefined) {
    this.#backendFetch = typeof value === 'function' ? value : undefined
    this.#update()
  }

  /**
   * `fetch`'s `credentials` for the gateway: `'include'` sends a cookie cross-site (an anonymous
   * visitor cookie), `'same-origin'` (the default) or `'omit'`. Wins over `backend-credentials`.
   */
  get backendCredentials(): RequestCredentials | undefined {
    return this.#backendCredentials ?? parseCredentials(this.getAttribute('backend-credentials'))
  }
  set backendCredentials(value: RequestCredentials | undefined) {
    this.#backendCredentials = parseCredentials(value)
    this.#update()
  }

  /**
   * The gateway session the chat is on: set it to continue one (its transcript is replayed);
   * reads the current one (the first message starts a session). Else the `session` attribute,
   * else what `session-storage` kept (in `sessionPersist`'s storage).
   */
  get session(): string | undefined {
    if (this.#session !== undefined) return this.#session ?? undefined
    return parseSessionId(this.getAttribute('session')) ?? parseSessionId(this.#storedSession())
  }
  set session(value: string | undefined) {
    this.#session = parseSessionId(value) ?? null
    this.#update()
  }

  /**
   * The saved chat shown (saved chats in this browser, without `backend`): set it - or the `chat`
   * attribute - to open that chat; a chat not saved here is said in words and nothing is created.
   * Only a chat id is taken (a lower-case UUID, or `chat-…`); anything else is ignored. Reads the
   * chat shown (`undefined`: a new chat, not saved yet); `dd-agent-chat-change` tells every change.
   * The element never changes the page's address: the page binds it, if it wants to.
   */
  get chat(): string | undefined {
    if (this.#chat !== undefined) return this.#chat ?? undefined
    return chatIdOf(this.getAttribute('chat'))
  }
  set chat(value: string | undefined) {
    if (value === undefined || value === null || value === '') this.#chat = null
    else {
      const id = chatIdOf(value)
      // Not a chat id: ignored, as the attribute's.
      if (id === undefined) return
      this.#chat = id
    }
    this.#update()
  }

  /**
   * Where `session-storage` keeps the session's id: `'tab'` (the default: `sessionStorage` - each
   * tab its own conversation) or `'browser'` (`localStorage` - every tab of the site on one
   * conversation: another tab's new session, or its "new chat", is followed here at once, without a
   * reload). Wins over the `session-persist` attribute.
   */
  get sessionPersist(): SessionPersist {
    return (
      this.#sessionPersist ?? parseSessionPersist(this.getAttribute('session-persist')) ?? 'tab'
    )
  }
  set sessionPersist(value: SessionPersist | undefined) {
    this.#sessionPersist = parseSessionPersist(value)
    this.#update()
  }

  /**
   * Text only (no "+", no paste or drop of files, no dictation, no voice). Default: true
   * with `backend`, else false. Wins over the `text-only` attribute.
   */
  get textOnly(): boolean {
    return this.#textOnly ?? parseSwitch(this.getAttribute('text-only')) ?? Boolean(this.backend)
  }
  set textOnly(value: boolean | undefined) {
    this.#textOnly = typeof value === 'boolean' ? value : undefined
    this.#update()
  }

  /**
   * Let a chat go on answering after another is opened (`useAgent`'s `backgroundRuns`: `true`, or
   * `{ maxRuns }`, default 3): the list marks each chat, a run over the limit is refused and the
   * message stays in the box, "Stop all" stops them all. Off by default, and with `backend`. Wins
   * over the `background-runs` attribute, which wins over `agentOptions`.
   */
  get backgroundRuns(): ElementBackgroundRuns {
    return this.#backgroundRunsInput() ?? this.#agentOptions?.backgroundRuns ?? false
  }
  set backgroundRuns(value: ElementBackgroundRuns | undefined) {
    this.#backgroundRuns =
      typeof value === 'boolean' || (typeof value === 'object' && value) ? value : undefined
    this.#update()
  }

  /**
   * What the person is looking at, read when a message is sent and passed with it (every collector
   * OFF unless switched on: `{ collect: { path: true, title: true }, extra, include, exclude,
   * maxChars }`). Wins over the `page-context` attribute (its simple switches,
   * `page-context="path title"`). With `backend` it goes to the server as the message's `context`.
   */
  get pageContext(): PageContextOptions | undefined {
    if (this.#pageContext) return this.#pageContext
    const parsed = parsePageContextAttribute(this.getAttribute('page-context'))
    for (const name of parsed.unknown)
      this.#warnOnce(
        `page-context:${name}`,
        `<${this.localName}>: page-context "${name}" is unknown`,
      )
    return parsed.options
  }
  set pageContext(value: PageContextOptions | undefined) {
    this.#pageContext = value && typeof value === 'object' ? value : undefined
    this.#update()
  }

  /**
   * The thinking level for the NEXT run: `'auto'` (nothing sent: the agent's config decides - the
   * default), `'off'`, `'low'`, `'medium'` or `'high'`. Reads the chat's level (the person may
   * have changed it: `dd-agent-thinking-change`); set it, or the `thinking` attribute, to change
   * it - a level the chat does not offer (`thinkingLevels`) is ignored. Local and `backend` alike
   * (there it is each message's `thinking`). The chip that lets the person change it is
   * `options.showThinking` (off by default).
   */
  get thinking(): ThinkingChoice {
    return (
      (this.#controller?.thinking as ThinkingChoice | undefined) ??
      this.#thinking ??
      parseThinking(this.getAttribute('thinking')) ??
      'auto'
    )
  }
  set thinking(value: ThinkingChoice | undefined) {
    const level = parseThinking(value)
    if (value !== undefined && value !== null && !level) {
      this.#warnOnce(
        `thinking:${String(value)}`,
        `<${this.localName}>: thinking "${String(value)}" is unknown`,
      )
      return
    }
    this.#thinking = level
    if (level) this.#controller?.setThinking(level)
    this.#update()
  }

  /**
   * The thinking levels the chat offers (default all: `auto`, `off`, `low`, `medium`, `high`);
   * the `thinking-levels` attribute is the same list separated by blanks. Set either on a LIVE
   * chat (a model or provider changed) and the chat offers the new levels at once - nothing is
   * remounted or rebuilt, the person's draft and the conversation stay, local and `backend` alike;
   * a level no longer offered becomes `'auto'` (nothing sent until the next message).
   */
  get thinkingLevels(): ThinkingChoice[] {
    return (
      (this.#controller?.thinkingLevels as ThinkingChoice[] | undefined) ??
      this.#thinkingLevels ??
      parseThinkingLevels(this.getAttribute('thinking-levels')) ??
      // None given: every level (the ui package's default offer).
      parseThinkingLevels('auto off low medium high xhigh max')!
    )
  }
  set thinkingLevels(value: readonly ThinkingChoice[] | undefined) {
    this.#thinkingLevels = Array.isArray(value) ? parseThinkingLevels(value.join(' ')) : undefined
    this.#offerThinkingLevels()
    this.#update()
  }

  // ── What the page can read and call ─────────────────────────────────────────────────────────

  /** The core's `Agent`, once built (`undefined` before, and after the element is removed). */
  get agent(): unknown {
    return this.#controller?.agent
  }

  /** `'idle'` | `'initializing'` | `'ready'` | `'running'` | `'error'`. */
  get status(): string {
    return this.#controller?.status ?? 'idle'
  }

  /**
   * Run a goal, as if the person had sent it (it shows in the transcript). Resolves with the
   * core's `RunResult`, or `undefined` when the agent is not ready or already running.
   */
  run(goal: string, options?: RunGoalOptions): Promise<RunResult | undefined> {
    return this.#controller?.run(goal, options) ?? Promise.resolve(undefined)
  }

  /** Stop the run of the chat on screen. */
  stop(): void {
    this.#controller?.stop()
  }

  /** Stop the run of every chat, shown or not (`backgroundRuns`). */
  stopAll(): void {
    this.#controller?.stopAll()
  }

  /** Stop the run of the chat `sessionId`, shown or not: before you delete it, say. */
  stopChat(sessionId: string): void {
    this.#controller?.stopChat(sessionId)
  }

  /**
   * Why a limit would refuse a run of the chat on screen now (`backgroundRuns`); `undefined`: no
   * limit does. Ask before you clear a box of your own.
   */
  runRefusal(of?: 'run' | 'compact' | 'sampling'): RunRefusal | undefined {
    return this.#controller?.runRefusal(of)
  }

  /**
   * Clear the conversation: the view, and the agent's memory of it (with `backend`: the session
   * is forgotten). With saved chats (`history`) it does not start a new one: the session id and
   * its saved chat stay, and what is sent next is saved into that chat.
   */
  reset(): void {
    this.#controller?.reset()
  }

  // ── Lifecycle ───────────────────────────────────────────────────────────────────────────────

  /**
   * The chat in a shadow root (the default), or in the element itself (`light-dom`,
   * `defineAgentChat(tag, { shadow: false })`).
   */
  get shadowMode(): boolean {
    return (
      this.#inShadow ??
      ((this.constructor as typeof AgentChatElement).shadow &&
        !this.hasAttribute(LIGHT_DOM_ATTRIBUTE))
    )
  }

  connectedCallback(): void {
    const cls = this.constructor as typeof AgentChatElement
    this.#inShadow ??= this.shadowMode
    // A shadow root the element already has (one it attached before, or the page's declarative
    // one) is used as it is.
    const shadow = this.#inShadow ? (this.shadowRoot ?? this.attachShadow({ mode: 'open' })) : null
    if (cls.adoptsStyles) {
      if (shadow) adoptShadowStyles(shadow)
      else adoptStyles(this.ownerDocument, this.localName)
    }
    if (this.#mount) {
      // Moved within the page in one go (removed and put back before the unmount ran): the same
      // chat goes on.
      return
    }
    this.#collectSlots()
    this.#observer = new MutationObserver(() => {
      if (this.#collectSlots()) this.#update()
    })
    this.#observer.observe(this, { childList: true })
    this.#listenStorage()
    const mount = this.ownerDocument.createElement('div')
    mount.className = 'awr-element__root'
    this.#mount = mount
    ;(shadow ?? this).appendChild(mount)
    this.#root = createRoot(mount)
    this.#loadLang()
    this.#render()
  }

  disconnectedCallback(): void {
    // Unmounted once the current task is over: an element only MOVED (removed and inserted
    // again at once, as a framework reordering a list does) keeps its chat.
    queueMicrotask(() => {
      if (this.isConnected) return
      this.#unmount()
    })
  }

  attributeChangedCallback(name: string, before: string | null, after: string | null): void {
    if (before === after) return
    if (name === 'lang') this.#loadLang()
    if (name === 'thinking' && this.#thinking === undefined) {
      const level = parseThinking(after)
      if (level) this.#controller?.setThinking(level)
    }
    if (name === 'thinking-levels' && this.#thinkingLevels === undefined)
      this.#offerThinkingLevels()
    if (name === 'chat') {
      // A value that is no chat id is ignored; any other change of the attribute names the chat
      // again (over the one shown since).
      if (after !== null && after !== '' && chatIdOf(after) === undefined) return
      this.#chat = undefined
    }
    this.#update()
  }

  // ── Internals ───────────────────────────────────────────────────────────────────────────────

  #unmount(): void {
    this.#observer?.disconnect()
    this.#observer = undefined
    if (this.#storageListener)
      this.ownerDocument.defaultView?.removeEventListener('storage', this.#storageListener)
    this.#storageListener = undefined
    // React's cleanup: the run aborted, consent requests settled, listeners gone; the slotted
    // nodes go back into the element (chat.tsx), where the page put them.
    this.#root?.unmount()
    this.#root = undefined
    this.#drawn = false
    this.#mount?.remove()
    this.#mount = undefined
    this.#controller = undefined
    // In the light DOM the slotted nodes were moved into the chat: back into the element. In a
    // shadow root they never left it (a `<slot>` shows them where they are).
    if (!this.#inShadow)
      for (const nodes of this.#slots.values()) for (const node of nodes) this.appendChild(node)
  }

  /**
   * In a shadow root the theme tokens are the host's (`:host`, so a page's rule on the element
   * wins): the element's theme is told to the sheet as a custom state (`:host(:state(dark))`).
   */
  #showTheme(theme: ElementTheme): void {
    if (!this.#inShadow) return
    try {
      this.#internals ??= this.attachInternals()
      const states = this.#internals.states
      for (const name of ['light', 'dark'] as const) {
        if (theme === name) states.add(name)
        else states.delete(name)
      }
    } catch {
      // No custom states in this browser: the `theme` / `data-awr-theme` attributes still apply.
    }
  }

  /** The same for motion: `:host(:state(motion-none))` … (`shadowChatCss`). */
  #showMotion(motion: AgentMotion): void {
    if (!this.#inShadow) return
    try {
      this.#internals ??= this.attachInternals()
      const states = this.#internals.states
      for (const name of AGENT_MOTIONS) {
        if (motion === name) states.add(`motion-${name}`)
        else states.delete(`motion-${name}`)
      }
    } catch {
      // No custom states in this browser: the `motion` / `data-awr-motion` attributes still apply.
    }
  }

  /**
   * The same for the skin: `:host(:state(skin-glass))` (`shadowChatCss` moves the skins' tokens
   * onto the host; without custom states it falls back to the `skin` / `data-awr-skin` attributes).
   */
  #showSkin(skin: AgentSkin): void {
    if (!this.#inShadow) return
    const state = `skin-${skin}`
    if (state === this.#skinState) return
    try {
      this.#internals ??= this.attachInternals()
      const states = this.#internals.states
      if (this.#skinState) states.delete(this.#skinState)
      states.add(state)
      this.#skinState = state
    } catch {
      // No custom states in this browser: the `skin` / `data-awr-skin` attributes still apply.
    }
  }

  /**
   * The same for the preset: `:host(:state(preset-paper))` (`shadowChatCss` moves the presets'
   * tokens onto the host, after the theme's and the skins'; without custom states it falls back
   * to the `preset` attribute).
   */
  #showPreset(preset: ChatPresetId | undefined): void {
    if (!this.#inShadow) return
    const state = preset ? `preset-${preset}` : undefined
    if (state === this.#presetState) return
    try {
      this.#internals ??= this.attachInternals()
      const states = this.#internals.states
      if (this.#presetState) states.delete(this.#presetState)
      if (state) states.add(state)
      this.#presetState = state
    } catch {
      // No custom states in this browser: the `preset` attribute still applies.
    }
  }

  #baseUri(): string | undefined {
    return typeof document === 'undefined' ? undefined : (this.ownerDocument?.baseURI ?? undefined)
  }

  /**
   * The `session-storage` attribute: the key the session's id is kept under (in `sessionStorage`,
   * or `localStorage` with `session-persist="browser"`).
   */
  #storageKey(): string | undefined {
    return parseText(this.getAttribute('session-storage'))
  }
  /** The storage `session-storage` uses; `undefined` where there is none (a private window, a sandboxed frame). */
  #store(): Storage | undefined {
    try {
      const view = this.ownerDocument.defaultView
      return (
        (this.sessionPersist === 'browser' ? view?.localStorage : view?.sessionStorage) ?? undefined
      )
    } catch {
      return undefined
    }
  }
  #storedSession(): string | undefined {
    const key = this.#storageKey()
    if (!key) return undefined
    try {
      return this.#store()?.getItem(key) ?? undefined
    } catch {
      return undefined
    }
  }

  /**
   * With `session-persist="browser"`: another tab of the site changed the kept session (started
   * one, or a new chat removed it) - this element follows it, as if the page had set `session`.
   * A `storage` event never fires in the tab that wrote, so nothing goes round in a loop.
   */
  #listenStorage(): void {
    const view = this.ownerDocument.defaultView
    if (!view || this.#storageListener) return
    this.#storageListener = (event: StorageEvent) => {
      if (this.sessionPersist !== 'browser') return
      const key = this.#storageKey()
      if (!key) return
      try {
        if (event.storageArea !== view.localStorage) return
      } catch {
        return
      }
      const change = sessionOfStorageChange(event, key)
      if (!change || change.sessionId === this.#drawnSession) return
      this.#session = change.sessionId ?? null
      this.dispatchEvent(
        new CustomEvent(AGENT_EVENTS.session, {
          ...EVENT_INIT,
          detail: { sessionId: change.sessionId },
        }),
      )
      this.#update()
    }
    view.addEventListener('storage', this.#storageListener)
  }

  /** The saved chat shown changed: kept (the getter reads it) and told. */
  #chatChanged(id: string | undefined, cause: ChatChangeDetail['cause']): void {
    this.#chat = id ?? null
    // Drawn with it, so the chat names what it shows: a later `chat` set to an earlier value
    // (Back) is a change again.
    this.#update()
    this.dispatchEvent(
      new CustomEvent(AGENT_EVENTS.chatChange, { ...EVENT_INIT, detail: { chatId: id, cause } }),
    )
  }

  /** The gateway's session changed: kept, stored (`session-storage`) and told. */
  #sessionChanged(id: string | undefined): void {
    this.#session = id ?? null
    this.#drawnSession = id
    const key = this.#storageKey()
    if (key) {
      try {
        const store = this.#store()
        if (id) store?.setItem(key, id)
        else store?.removeItem(key)
      } catch {
        // No storage here (a private window, a sandboxed frame): the page has the event.
      }
    }
    this.dispatchEvent(
      new CustomEvent(AGENT_EVENTS.session, { ...EVENT_INIT, detail: { sessionId: id } }),
    )
  }

  #themeAttribute(): ElementTheme | undefined {
    return parseTheme(this.getAttribute('theme')) ?? parseTheme(this.getAttribute('data-awr-theme'))
  }

  #motionAttribute(): AgentMotion | undefined {
    return (
      agentMotionOf(this.getAttribute('motion')) ??
      agentMotionOf(this.getAttribute('data-awr-motion'))
    )
  }

  #skinAttribute(): AgentSkin | undefined {
    return agentSkinOf(this.getAttribute('skin')) ?? agentSkinOf(this.getAttribute('data-awr-skin'))
  }

  #presetAttribute(): ChatPresetId | undefined {
    const value = this.getAttribute('preset')
    const id = chatPresetIdOf(value)
    if (!id && value !== null && value.trim() !== '') this.#warnPreset(value)
    return id
  }

  #warnPreset(value: unknown): void {
    this.#warnOnce(
      `preset:${String(value)}`,
      `<${this.localName}> preset="${String(value)}": not a preset (CHAT_PRESETS); ignored`,
    )
  }

  /** The theme and the skin drawn: the page's own (property, attributes) over the preset's. */
  #look(): { theme: ElementTheme; skin: AgentSkin } {
    const id = this.preset
    return chatPresetLook(id ? chatPresetOf(id) : undefined, {
      theme: this.#theme ?? this.#themeAttribute(),
      skin: this.#skin ?? this.#skinAttribute(),
    })
  }

  #titleAttribute(): string | undefined {
    return parseText(this.getAttribute('chat-title')) ?? parseText(this.getAttribute('title'))
  }

  /** The element's children with a known `slot`: taken into the chat. True when they changed. */
  #collectSlots(): boolean {
    let changed = false
    for (const child of [...this.children]) {
      const name = child.getAttribute('slot') as SlotName | null
      if (!name || child === this.#mount) continue
      if (!(SLOT_NAMES as readonly string[]).includes(name)) {
        this.#warnOnce(`slot:${name}`, `<${this.localName}>: no slot named "${name}"`)
        continue
      }
      const nodes = this.#slots.get(name) ?? []
      if (!nodes.includes(child)) {
        nodes.push(child)
        this.#slots.set(name, nodes)
        changed = true
      }
    }
    // A slotted node the page took out of the element (and not into the chat) is forgotten.
    for (const [name, nodes] of this.#slots) {
      const kept = nodes.filter((n) => n.parentNode === this || this.contains(n))
      if (kept.length !== nodes.length) {
        changed = true
        if (kept.length) this.#slots.set(name, kept)
        else this.#slots.delete(name)
      }
    }
    return changed
  }

  #loadLang(): void {
    const lang = parseLang(this.getAttribute('lang'))
    // English is the labels the chat has: nothing to load, nothing to wait for (`#render` waits
    // while `#langWanted` is set and not loaded - an `en` left here drew nothing, ever).
    if (!lang || /^en(-|$)/i.test(lang)) {
      this.#langWanted = undefined
      this.#langLabels = undefined
      return
    }
    this.#langWanted = lang
    if (this.#langLabels?.lang === lang) return
    void loadAgentLabels(lang).then(
      (labels) => {
        if (this.#langWanted !== lang) return
        this.#langLabels = { lang, labels }
        this.#update()
      },
      (err: unknown) => {
        if (this.#langWanted !== lang) return
        this.#warnOnce(`lang:${lang}`, `<${this.localName}>: the labels of "${lang}" failed`, err)
        this.#langLabels = { lang, labels: {} }
        this.#update()
      },
    )
  }

  /** Re-render once per task, whatever number of properties changed in it. */
  #update(): void {
    if (this.#scheduled || !this.#root) return
    this.#scheduled = true
    queueMicrotask(() => {
      this.#scheduled = false
      this.#render()
    })
  }

  #render(): void {
    const root = this.#root
    if (!root) return
    const config = this.#config
    const backend = this.backend
    // A language still loading before the first chat: nothing yet (no flash of English words).
    // Once a chat is drawn, it stays, in the words it has, until the new ones arrive.
    const waiting = this.#langWanted && this.#langLabels?.lang !== this.#langWanted
    if (!config && !backend) {
      root.render(null)
      this.#drawn = false
      return
    }
    if (waiting && !this.#langLabels && !this.#drawn) {
      root.render(null)
      return
    }
    this.#drawn = true
    const { props, dropped } = chatPropsOf(
      {
        title: this.chatTitle,
        placeholder: this.placeholder,
        theme: this.theme,
        motion: this.motion,
        skin: this.skin,
        preset: this.preset,
        markdown: this.markdown,
        options: this.#options,
        composer: this.#composer,
        history: this.#history,
        files: this.#files,
        remote: Boolean(backend),
        textOnly: this.#textOnly ?? parseSwitch(this.getAttribute('text-only')),
        pageContext: this.pageContext,
      },
      { renderContent: this.#renderContent(), renderFileContent: markdownFileContent },
    )
    const session = backend ? this.session : undefined
    this.#drawnSession = session
    for (const key of dropped)
      this.#warnOnce(`option:${key}`, `<${this.localName}>: "${key}" is not taken (not data)`)
    this.#showTheme(this.theme)
    this.#showMotion(this.motion)
    this.#showSkin(this.skin)
    this.#showPreset(this.preset)
    const lang = this.#langLabels?.labels
    const labels =
      lang || this.#labels ? mergeLabels(mergeLabels(defaultLabels, lang), this.#labels) : undefined
    root.render(
      createElement(ElementChat, {
        host: this,
        shadow: Boolean(this.#inShadow),
        ...(config && !backend ? { config } : {}),
        ...(backend
          ? {
              remote: {
                baseUrl: backend,
                ...(session ? { sessionId: session } : {}),
                ...(this.#backendHeaders !== undefined ? { headers: this.#backendHeaders } : {}),
                ...(this.backendCredentials ? { credentials: this.backendCredentials } : {}),
                ...(this.#backendFetch !== undefined ? { fetch: this.#backendFetch } : {}),
                onSessionId: (id: string | undefined) => this.#sessionChanged(id),
              },
            }
          : {}),
        ...(backend
          ? {}
          : {
              chat: {
                id: this.chat,
                onChange: (id: string | undefined, change: { cause: ChatChangeDetail['cause'] }) =>
                  this.#chatChanged(id, change.cause),
              },
            }),
        configVersion: this.#configVersion,
        agentOptions: this.#agentOptions,
        ...this.#thinkingInputs(),
        ...(this.#backgroundRunsInput() !== undefined
          ? { backgroundRuns: this.#backgroundRunsInput() }
          : {}),
        labels,
        chatProps: props,
        emptyState: this.#emptyState,
        slots: new Map(this.#slots),
        renderToolCard: this.#renderToolCard,
        ...(this.#voice ? { voice: this.#voice } : {}),
        emit: (name, detail) =>
          this.dispatchEvent(new CustomEvent(name, { ...EVENT_INIT, detail })),
        onController: (controller) => {
          this.#controller = controller
        },
      }),
    )
  }

  // New levels on the live chat, at once (the getter reads them back); the render that follows
  // hands the same levels to the chat's hook, which then changes nothing. None given: the
  // `agentOptions`' (as the chat is made with), else every level.
  #offerThinkingLevels(): void {
    const levels = this.#thinkingInputs().thinkingLevels ?? this.#agentOptions?.thinkingLevels
    this.#controller?.setThinkingLevels?.(levels ?? [])
  }

  // The property over the attribute; neither: `agentOptions` decides.
  #backgroundRunsInput(): ElementBackgroundRuns | undefined {
    return this.#backgroundRuns ?? parseSwitch(this.getAttribute('background-runs'))
  }

  // The thinking the chat is made with: the properties over the attributes.
  #thinkingInputs(): { thinking?: ThinkingChoice; thinkingLevels?: ThinkingChoice[] } {
    const thinking = this.#thinking ?? parseThinking(this.getAttribute('thinking'))
    const thinkingLevels =
      this.#thinkingLevels ?? parseThinkingLevels(this.getAttribute('thinking-levels'))
    return {
      ...(thinking ? { thinking } : {}),
      ...(thinkingLevels ? { thinkingLevels } : {}),
    }
  }

  #warnOnce(key: string, message: string, err?: unknown): void {
    if (this.#warned.has(key)) return
    this.#warned.add(key)
    console.warn(message, ...(err === undefined ? [] : [err]))
  }
}

/** Options of {@link defineAgentChat}. */
export interface DefineAgentChatOptions {
  /**
   * Put the chat's stylesheet and the element's rules where the chat is when an element connects
   * (default true): its shadow root, or in the light DOM its document. False: the page brings the
   * styles itself - in a shadow root by adopting a sheet into `el.shadowRoot` (the page's own CSS
   * does not reach in), in the light DOM by loading `@dudko.dev/agent-web-ui/styles.css` (the
   * protection from the page's tag rules is then the page's to add).
   */
  styles?: boolean
  /**
   * Draw the chat in an open shadow root (default true): the page's CSS stays out of it, its own
   * CSS out of the page. False: in the element itself (light DOM, scoped CSS) - for a page that
   * must style the chat's parts with its own selectors. One element can opt out with the
   * `light-dom` attribute.
   */
  shadow?: boolean
}

/**
 * Define the element under `tagName` (default `dd-agent-chat`) and return its class. A tag that is
 * already defined is NEVER redefined: its class is returned as it is (and a warning given when it
 * is not this element). Each name gets a class of its own (a class can be defined once per page).
 * Does nothing on a server (no `customElements`).
 */
export const defineAgentChat = (
  tagName: string = AGENT_CHAT_TAG,
  options: DefineAgentChatOptions = {},
): typeof AgentChatElement | undefined => {
  if (typeof customElements === 'undefined') return undefined
  const existing = customElements.get(tagName)
  if (existing) {
    if (!(existing.prototype instanceof AgentChatElement) && existing !== AgentChatElement)
      console.warn(`<${tagName}> is already defined by another element; left as it is`)
    return existing as typeof AgentChatElement
  }
  class DefinedAgentChat extends AgentChatElement {
    static override adoptsStyles = options.styles !== false
    static override shadow = options.shadow !== false
  }
  customElements.define(tagName, DefinedAgentChat)
  return DefinedAgentChat
}
