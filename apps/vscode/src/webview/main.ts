// The webview's script: `<dd-agent-chat>` in its "agent on a server" mode, every request carried
// to the extension host by `backendFetch` (`bridge.ts`). No model, no key, no file in here: the
// webview only draws the chat. The theme follows VS Code's (`webview.css` maps the chat's
// `--awr-*` tokens to the editor's colours).
import '@dudko.dev/agent-web-element'
import type { SpeakText } from '@dudko.dev/agent-web-ui'
import { createBridgeFetch } from '../bridge.ts'
import { REVIEW_COMMAND, REVIEW_DESCRIPTION } from '../review-command.ts'
import { BRIDGE_BASE_URL, hostMessageOf, type WebviewMessage } from '../protocol.ts'
import { testRunView } from '../test-run.ts'
import { createSetupUi } from './setup-ui.ts'
import { createChatsUi } from './chats-ui.ts'
import { createReadAloud } from './read-aloud.ts'
import { createVoice } from './voice.ts'
import { isThinkingSetting, thinkingLevelsFor, thinkingSettingOf } from '../thinking.ts'
import { applyVscodeTheme } from './theme.ts'

interface VsCodeApi {
  postMessage(message: WebviewMessage): void
}
declare const acquireVsCodeApi: () => VsCodeApi

interface ChatElement extends HTMLElement {
  backend?: string
  backendFetch?: typeof fetch
  session?: string | undefined
  reset?: () => void
  emptyState?: string
  placeholder?: string
  lang: string
  theme?: string
  pageContext?: { extra: () => Record<string, string> } | undefined
  composer?: unknown
  renderToolCard?: (call: { name: string; status: string; output?: unknown }) => Node | undefined
  run?: (goal: string) => Promise<unknown>
  options?: unknown
  thinking?: string
  thinkingLevels?: string[]
  voice?: unknown
  textOnly?: boolean
}

const vscode = acquireVsCodeApi()
const bridge = createBridgeFetch((message) => vscode.postMessage(message))
const setup = createSetupUi((message) => vscode.postMessage(message))
const chats = createChatsUi(
  (message) => vscode.postMessage(message),
  () => startNewChat(),
)

/** The theme VS Code draws: `vscode-light`, `vscode-dark`, `vscode-high-contrast(-light)`. */
const themeOf = (body: HTMLElement): 'light' | 'dark' =>
  body.classList.contains('vscode-light') || body.classList.contains('vscode-high-contrast-light')
    ? 'light'
    : 'dark'

let chat: ChatElement | undefined
/**
 * A new chat: the chat's own reset (a new session with the next message), and no past chat marked
 * open. What the panel's "New chat", the view's command and `/new` do.
 */
const startNewChat = (): void => {
  if (chat) {
    if (typeof chat.reset === 'function') chat.reset()
    else chat.session = undefined
  }
  chats.setCurrent(undefined)
}
/** The header: past chats and the gear (the models are in its settings panel). */
const header = (): HTMLElement => {
  const bar = document.createElement('div')
  bar.className = 'chat-bar'
  bar.append(chats.button, setup.gear)
  return bar
}

/**
 * `/review [what]`: sent as it is - the host sees `/review` at the start of the turn and runs that
 * turn alone on its read-only review agent (`review.ts`). The next message is the normal chat.
 */
const reviewCommand = {
  name: REVIEW_COMMAND,
  description: REVIEW_DESCRIPTION,
  group: 'Agent',
  kind: 'prefix' as const,
  transform: (args: string) => `/${REVIEW_COMMAND}${args.trim() ? ` ${args.trim()}` : ''}`,
}
/**
 * A test run under the answer: passed or failed, the counts, the first failure places - from the
 * tool's result, as text (`textContent`: the output is data, never markup). The chat's own
 * `awr-memory` card classes, so it follows the theme inside the chat's shadow root.
 */
const testRunCard = (output: unknown): Node | undefined => {
  const view = testRunView(output)
  if (!view) return undefined
  const card = document.createElement('div')
  card.className = 'awr-memory awr-testrun'
  card.dataset.state = view.state
  const body = document.createElement('div')
  body.className = 'awr-memory__body'
  const label = document.createElement('span')
  label.className = 'awr-memory__label'
  label.textContent = 'Test run'
  const head = document.createElement('span')
  head.className = 'awr-memory__text'
  head.textContent = `${view.state === 'passed' ? '✓' : '✗'} ${view.state[0]!.toUpperCase()}${view.state.slice(1)}${view.summary ? ` - ${view.summary}` : ''}`
  body.append(label, head)
  for (const place of view.failures) {
    const line = document.createElement('code')
    line.className = 'awr-memory__label'
    line.textContent = place
    body.append(line)
  }
  if (view.more) {
    const more = document.createElement('span')
    more.className = 'awr-memory__label'
    more.textContent = `and ${view.more} more`
    body.append(more)
  }
  card.append(body)
  return card
}

/** The quick model chip as last given to the chat (JSON: set again only when it changed). */
let shownQuick = ''
/**
 * The composer: `/review`, and the quick model switch under the message box - the main model's
 * name, its menu the connected providers' models and "All models…" (`quick-model.ts`).
 */
const composerOf = () => {
  const quick = setup.quickModel()
  shownQuick = JSON.stringify(quick ?? null)
  return {
    commands: [reviewCommand],
    // The chat takes text: no files, no dictation of the browser's (a webview has no microphone).
    // Said here because voice turn by turn needs a message box that is not `textOnly`.
    attachments: false,
    speech: false,
    // `/new` is "New chat": the host keeps the chat left. Offered during a turn, as the button is.
    onNewChat: startNewChat,
    newChatDisabled: false,
    ...(quick ? { model: { ...quick, onSelect: (id: string) => setup.pickQuick(id) } } : {}),
  }
}

/**
 * The Thinking chip: the levels the chat's provider has (`thinkingLevelsFor`), at the level of
 * `dudkoAgent.thinking` - or Auto when that provider lacks it (nothing sent). Set from the host's
 * setup state, so a change in Settings (or ⚙) moves the chip; the chip's own change is written
 * back to the setting (`set-pref`, the person's user settings), so the pick sticks.
 */
const thinkingOf = () => {
  const state = setup.state()
  const levels = thinkingLevelsFor(state?.main?.provider)
  const wanted = thinkingSettingOf(state?.prefs.thinking)
  return { levels, level: levels.includes(wanted) ? wanted : 'auto' }
}
/** The levels the chat offers now (set on the live element when the chat's provider changes). */
let shownLevels = ''
/** The level the chip shows now (the setting's, as last applied or picked). */
let shownLevel = ''

/** The editor's context the host sent last (empty: nothing is shared). */
let editorContext: Record<string, string> = {}
const sharing = () => ({ extra: () => editorContext })

/** The chat's language. */
let chatLang = 'en'

/** The Listen button under the answers: this computer's voices, or the provider's. */
const readAloud = createReadAloud(
  (message) => vscode.postMessage(message),
  () => setup.state(),
  () => followReadAloud(),
)
/** What reads now, as last given to the chat (set again only when it changed). */
let shownSpeak: SpeakText | undefined
/** The element's other options: the Thinking chip, and read aloud when something can read. */
const optionsOf = () => {
  shownSpeak = readAloud.speaker()
  return {
    showThinking: true,
    ...(shownSpeak ? { readAloud: { speak: shownSpeak, lang: chatLang } } : {}),
  }
}
const followReadAloud = (): void => {
  if (chat && readAloud.speaker() !== shownSpeak) chat.options = optionsOf()
}

/**
 * The element's `voice`, and a message box that can show the waveform button (the element's
 * backend mode is `textOnly` unless told otherwise, and a text-only box has no voice mode).
 */
const applyVoice = (el: ChatElement): void => {
  const property = voice.property()
  el.voice = property
  el.textOnly = property === undefined
}

/** Voice turn by turn and the conversation, on the host's microphone and loudspeaker. */
const voice = createVoice({
  post: (message) => vscode.postMessage(message),
  lang: () => chatLang,
  workletUrl: new URL('./voice-detector.js', import.meta.url).href,
  onChange: () => {
    if (chat) applyVoice(chat)
  },
  onSettings: () => setup.gear.click(),
})

/** One `<dd-agent-chat>` on the gateway through the bridge, on the session given. */
const makeChat = (sessionId: string | undefined): ChatElement => {
  const el = document.createElement('dd-agent-chat') as ChatElement
  el.id = 'chat'
  el.lang = chatLang
  el.setAttribute('theme', themeOf(document.body))
  el.emptyState =
    'Ask about this project, or ask for a change: every change is shown in a diff and asked here first.'
  el.placeholder = 'Ask about this project…'
  el.backendFetch = bridge.fetch
  // What the person is looking at in the editor, as the host gives it (each piece a switch of the
  // settings, all off by default): the chat's "Sharing" chip shows it before a message goes.
  el.pageContext = sharing()
  el.composer = composerOf()
  // The Thinking chip under the message box (the element's own, off unless asked for): the
  // levels before the level (a level not offered is ignored), both before `backend`.
  el.options = optionsOf()
  applyVoice(el)
  const t = thinkingOf()
  el.thinkingLevels = t.levels
  el.thinking = t.level
  shownLevels = JSON.stringify(t.levels)
  shownLevel = t.level
  el.addEventListener('dd-agent-thinking-change', (event) => {
    const level = (event as CustomEvent<{ thinking?: unknown }>).detail?.thinking
    if (!isThinkingSetting(level)) return
    // The setting holds it next: the setup state that says so finds the chip already there.
    shownLevel = level
    vscode.postMessage({ type: 'set-pref', key: 'thinking', value: level })
  })
  el.renderToolCard = (call) =>
    call.name === 'run_tests' && call.status === 'done' ? testRunCard(call.output) : undefined
  if (sessionId) el.session = sessionId
  el.addEventListener('dd-agent-session', (event) => {
    const id = (event as CustomEvent<{ sessionId?: string }>).detail?.sessionId
    vscode.postMessage({ type: 'session', sessionId: id ?? null })
    chats.setCurrent(id)
  })
  el.backend = BRIDGE_BASE_URL
  return el
}

/** Not set up yet (no key, no model): the setup card in the chat's place. */
const showChat = (ready: boolean): void => {
  if (chat) chat.hidden = !ready
  setup.card.hidden = ready
}

/**
 * The chip follows the setup. New LEVELS (the chat's provider changed): set on the LIVE chat - the
 * element offers them at once, nothing remounted (the draft, the transcript and the session stay);
 * a level no longer offered becomes Auto there. Then a new level: set on the chat.
 */
const followThinking = (): void => {
  if (!chat) return
  const t = thinkingOf()
  const levels = JSON.stringify(t.levels)
  if (levels !== shownLevels) {
    shownLevels = levels
    chat.thinkingLevels = t.levels
  }
  if (t.level === shownLevel && chat.thinking === t.level) return
  shownLevel = t.level
  chat.thinking = t.level
}

const mount = (lang: string, sessionId: string | undefined): void => {
  if (chat) return
  chatLang = lang
  chat = makeChat(sessionId)
  chats.setCurrent(sessionId)
  document.getElementById('root')!.append(header(), setup.panel, chats.panel, setup.card, chat)
  applyVscodeTheme(chat)
  // Never a message telling the person to run a command: the card.
  setup.onChange(showChat)
  // The quick model switch follows the host's setup (⚙ → Models changes it too), and so does the
  // Thinking chip (the setting, and the levels of the chat's provider).
  setup.onChange(() => {
    followReadAloud()
    followThinking()
    const next = JSON.stringify(setup.quickModel() ?? null)
    if (next === shownQuick || !chat) return
    chat.composer = composerOf()
  })
  showChat(setup.state()?.ready ?? true)
  new MutationObserver(() => {
    chat?.setAttribute('theme', themeOf(document.body))
  }).observe(document.body, { attributes: true, attributeFilter: ['class'] })
}

window.addEventListener('message', (event: MessageEvent<unknown>) => {
  const message = hostMessageOf(event.data)
  if (!message) return
  if (message.type === 'init') mount(message.lang, message.sessionId)
  else if (message.type === 'context') {
    if (JSON.stringify(message.context) === JSON.stringify(editorContext)) return
    editorContext = message.context
    // A new object: the chat draws its "Sharing" chip again.
    if (chat) chat.pageContext = sharing()
  } else if (message.type === 'review') {
    // "Agent: Review Changes": the same as typing `/review`.
    void chat?.run?.(`/${REVIEW_COMMAND}`)
  } else if (message.type === 'new-chat') {
    startNewChat()
  } else if (message.type === 'chats') {
    chats.receive(message)
  } else if (
    message.type === 'voice' ||
    message.type === 'voice-state' ||
    message.type === 'voice-frame' ||
    message.type === 'voice-position' ||
    message.type === 'voice-decided' ||
    message.type === 'transcript'
  ) {
    voice.receive(message)
  } else if (message.type === 'speech') {
    if (!voice.receive(message)) readAloud.receive(message)
  } else if (message.type === 'open-chat') {
    if (chat) chat.session = message.sessionId
    chats.setCurrent(message.sessionId)
  } else if (
    message.type === 'mcp' ||
    message.type === 'setup' ||
    message.type === 'models' ||
    message.type === 'setup-result' ||
    message.type === 'show-settings'
  ) {
    setup.receive(message)
  } else bridge.receive(message)
})

vscode.postMessage({ type: 'ready' })
