import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'
import { CHAT_OPTION_KEYS, chatPropsOf } from '../dist/element.js'

// Every prop of the React package's <AgentChat> is one of three things here: a key of the
// element's `options`, a prop the element gives from an input of its own, or left out on purpose
// with its reason. A new prop of the chat fails this test until it is put in one of them.
// The bindings for Vue, Svelte and Angular draw no chat: their chat is this element.

/** Given to the chat from an input of the element's own (not through `options`). */
const OWN_INPUT: Record<string, string> = {
  title: 'chatTitle, chat-title, title',
  theme: 'theme',
  motion: 'motion',
  skin: 'skin',
  preset: 'preset',
  history: 'history',
  files: 'files',
  pageContext: 'pageContext, page-context',
  composer: 'composer, placeholder',
  renderContent: 'markdown, linkHosts',
  renderFileContent: 'markdown',
  controller: 'made by the element from config or backend',
  labels: 'labels, lang',
  emptyState: 'emptyState, the empty slot',
  slots: 'the named slots',
  renderToolCard: 'renderToolCard (a DOM node or text)',
  chatId: 'chat',
  onChatChange: 'dd-agent-chat-change',
}

/** Not given by the element, and why. */
const LEFT_OUT: Record<string, string> = {
  placeholder: 'deprecated: the element puts its placeholder into composer.placeholder',
  renderChatActivity: 'returns React nodes',
  renderRunRefusal: 'returns React nodes',
  renderMessage: 'returns React nodes',
  renderAttachment: 'returns React nodes',
  renderToolCall: 'returns React nodes',
  renderSubagent: 'returns React nodes',
  renderMedia: 'returns React nodes',
  renderFile: 'returns React nodes',
  renderApproval: 'returns React nodes',
  renderElicitation: 'returns React nodes',
  renderQuestion: 'returns React nodes',
  renderImageViewer: 'returns React nodes',
  renderApp: 'returns React nodes',
  renderAppRequest: 'returns React nodes',
  renderGraph: 'returns React nodes',
  showGraph: 'draws nothing without renderGraph',
  components: 'React components',
  style: 'the page styles the element with CSS',
  voice: "the result of a React hook (useVoiceChat of the React package's ./voice)",
  voiceTurns: "the result of a React hook (useVoiceTurns of the React package's ./voice)",
}

/** The members of an interface in a source file of the React package. */
const membersOf = (file: string, name: string): string[] => {
  const url = new URL(`../../agent-web-react/src/${file}`, import.meta.url)
  const source = ts.createSourceFile(file, readFileSync(url, 'utf8'), ts.ScriptTarget.Latest, true)
  const found = source.statements
    .filter(ts.isInterfaceDeclaration)
    .find((node) => node.name.text === name)
  assert.ok(found, `${name} is in ${file}`)
  // An `extends` would add props this reads past.
  assert.equal(found.heritageClauses?.length ?? 0, 0, `${name} extends nothing`)
  return found.members.map((member) => member.name!.getText(source))
}

const PROPS = membersOf('components/AgentChat.tsx', 'AgentChatProps')
const OPTIONS: readonly string[] = CHAT_OPTION_KEYS

test('every prop of <AgentChat> is taken by the element, or left out on purpose', () => {
  assert.ok(PROPS.length > 80, `read the props: ${PROPS.length}`)
  const missing = PROPS.filter(
    (prop) => !OPTIONS.includes(prop) && !(prop in OWN_INPUT) && !(prop in LEFT_OUT),
  )
  assert.deepEqual(
    missing,
    [],
    'a new prop: add it to CHAT_OPTION_KEYS (data) or give it a reason in LEFT_OUT',
  )
})

test('the lists name only props the chat has, each in one place', () => {
  const all = [...OPTIONS, ...Object.keys(OWN_INPUT), ...Object.keys(LEFT_OUT)]
  assert.deepEqual(
    all.filter((prop) => !PROPS.includes(prop)),
    [],
  )
  // `textOnly` is an option only here: the element's `text-only` wins over it.
  assert.deepEqual(
    all.filter((prop, at) => all.indexOf(prop) !== at),
    [],
  )
  assert.deepEqual(
    OPTIONS.filter((key) => key.startsWith('render') || key === 'components' || key === 'slots'),
    [],
  )
})

test('what is called an input of the element’s own is given to the chat', () => {
  const given = chatPropsOf(
    {
      title: 'T',
      placeholder: 'p',
      theme: 'dark',
      motion: 'none',
      skin: 'glass',
      preset: 'paper',
      history: true,
      files: {},
      pageContext: {},
    },
    { renderContent: 1, renderFileContent: 2 },
  ).props
  // The rest is written where the element mounts the chat (src/chat.tsx).
  const mounted = readFileSync(new URL('../src/chat.tsx', import.meta.url), 'utf8')
  const jsx = mounted.slice(mounted.indexOf('<AgentChat\n'))
  const element = jsx.slice(0, jsx.indexOf('/>'))
  for (const prop of Object.keys(OWN_INPUT))
    assert.ok(prop in given || new RegExp(`\\b${prop}\\b`).test(element), `${prop} is given`)
})
