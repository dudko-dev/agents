// The webview's script: `<dd-agent-chat>` in its "agent on a server" mode, every request carried
// to the extension host by `backendFetch` (`bridge.ts`). No model, no key, no file in here: the
// webview only draws the chat. The theme follows VS Code's (`webview.css` maps the chat's
// `--awr-*` tokens to the editor's colours).
import '@dudko.dev/agent-web-element'
import { createBridgeFetch } from '../bridge.ts'
import { MODE_HINTS, MODE_LABELS, WORK_MODES, isWorkMode, type WorkMode } from '../mode-names.ts'
import { BRIDGE_BASE_URL, hostMessageOf, type WebviewMessage } from '../protocol.ts'
import { testRunView } from '../test-run.ts'
import { createSetupUi } from './setup-ui.ts'
import { createChatsUi } from './chats-ui.ts'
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
}

const vscode = acquireVsCodeApi()
const bridge = createBridgeFetch((message) => vscode.postMessage(message))
const setup = createSetupUi((message) => vscode.postMessage(message))
const chats = createChatsUi(
  (message) => vscode.postMessage(message),
  () => {
    newConversation()
    chats.setCurrent(undefined)
  },
)

/** The theme VS Code draws: `vscode-light`, `vscode-dark`, `vscode-high-contrast(-light)`. */
const themeOf = (body: HTMLElement): 'light' | 'dark' =>
  body.classList.contains('vscode-light') || body.classList.contains('vscode-high-contrast-light')
    ? 'light'
    : 'dark'

let chat: ChatElement | undefined
/** A new conversation: the chat's own reset (a new session with the next message). */
const newConversation = (): void => {
  if (!chat) return
  if (typeof chat.reset === 'function') chat.reset()
  else chat.session = undefined
}
/** The chat's mode as the host last said (the picker shows it; a pick goes to the host). */
let mode: WorkMode = 'write'
let picker: HTMLSelectElement | undefined

const pickMode = (next: WorkMode): void => {
  mode = next
  if (picker) picker.value = next
  vscode.postMessage({ type: 'mode', mode: next })
}

/** The header: the model chip, the mode picker (the host decides what each mode may do), the gear. */
const header = (): HTMLElement => {
  const bar = document.createElement('div')
  bar.className = 'mode-bar'
  const label = document.createElement('label')
  label.htmlFor = 'mode'
  label.className = 'visually-hidden'
  label.textContent = 'Mode'
  const select = document.createElement('select')
  select.id = 'mode'
  for (const m of WORK_MODES) {
    const option = document.createElement('option')
    option.value = m
    option.textContent = MODE_LABELS[m]
    option.title = MODE_HINTS[m]
    select.append(option)
  }
  select.value = mode
  select.title = MODE_HINTS[mode]
  select.addEventListener('change', () => {
    if (isWorkMode(select.value)) {
      select.title = MODE_HINTS[select.value]
      pickMode(select.value)
    }
  })
  picker = select
  bar.append(chats.button, setup.chip, label, select, setup.gear)
  return bar
}

/** `/mode <name>`: the same pick from the message box. */
const modeCommand = {
  name: 'mode',
  description: `Switch the mode: ${WORK_MODES.join(' | ')}`,
  group: 'Agent',
  run: (args: string) => {
    const want = args.trim().toLowerCase()
    const found = WORK_MODES.find(
      (m) => m === want || MODE_LABELS[m].toLowerCase() === want || m.split('-')[0] === want,
    )
    if (found) pickMode(found)
  },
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

/** The editor's context the host sent last (empty: nothing is shared). */
let editorContext: Record<string, string> = {}
const sharing = () => ({ extra: () => editorContext })

const mount = (lang: string, sessionId: string | undefined): void => {
  if (chat) return
  const el = document.createElement('dd-agent-chat') as ChatElement
  el.id = 'chat'
  el.lang = lang
  el.setAttribute('theme', themeOf(document.body))
  el.emptyState =
    'Ask about this project, or ask for a change: every change is shown in a diff and asked here first.'
  el.placeholder = 'Ask about this project…'
  el.backendFetch = bridge.fetch
  // What the person is looking at in the editor, as the host gives it (each piece a switch of the
  // settings, all off by default): the chat's "Sharing" chip shows it before a message goes.
  el.pageContext = sharing()
  el.composer = { commands: [modeCommand] }
  el.renderToolCard = (call) =>
    call.name === 'run_tests' && call.status === 'done' ? testRunCard(call.output) : undefined
  if (sessionId) el.session = sessionId
  el.addEventListener('dd-agent-session', (event) => {
    const id = (event as CustomEvent<{ sessionId?: string }>).detail?.sessionId
    vscode.postMessage({ type: 'session', sessionId: id ?? null })
    chats.setCurrent(id)
  })
  chats.setCurrent(sessionId)
  el.backend = BRIDGE_BASE_URL
  document.getElementById('root')!.append(header(), setup.panel, chats.panel, setup.card, el)
  applyVscodeTheme(el)
  // Not set up yet (no key, no model): the setup card in the chat's place, never a message
  // telling the person to run a command.
  const show = (ready: boolean) => {
    el.hidden = !ready
    setup.card.hidden = ready
  }
  setup.onChange(show)
  show(setup.state()?.ready ?? true)
  chat = el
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
    // A new object: the chat draws the chip again.
    if (chat) chat.pageContext = sharing()
  } else if (message.type === 'mode') {
    mode = message.mode
    if (picker) {
      picker.value = mode
      picker.title = MODE_HINTS[mode]
    }
  } else if (message.type === 'new-chat') {
    newConversation()
    chats.setCurrent(undefined)
  } else if (message.type === 'chats') {
    chats.receive(message)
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
