// The guard of autopilot in a conversation, branch by branch, and the words around it: what is
// read aloud of a call, and which utterances count as a phrase.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ApprovalView } from '../dist/index.js'
import {
  DEFAULT_VOICE_CHAT_WORDS as words,
  describeVoiceCall,
  hasVoicePhrase,
  isVoicePhrase,
  VOICE_UNDOABLE_TOOLS,
  voiceAutopilotStep,
  type VoiceAutopilotContext,
} from '../dist/voice-session.js'

const call = (over: Partial<ApprovalView> = {}): ApprovalView => ({
  id: 'a',
  name: 'mail__send',
  input: {},
  readOnly: false,
  status: 'pending',
  ...over,
})
const on: VoiceAutopilotContext = {
  autopilot: true,
  mode: 'autopilot',
  undoable: true,
  earlier: false,
  announce: true,
}
const step = (context: Partial<VoiceAutopilotContext> = {}, over: Partial<ApprovalView> = {}) =>
  voiceAutopilotStep(call(over), { ...on, ...context })

test('on autopilot what can be undone runs, what cannot is announced', () => {
  assert.equal(step(), 'run')
  assert.equal(step({ undoable: false }), 'announce')
  assert.equal(step({ mode: 'ask-writes' }), 'run')
  assert.equal(step({ mode: 'ask-writes', undoable: false }), 'announce')
})

test('by default nothing is announced: on autopilot a call runs, undoable or not', () => {
  for (const announce of [undefined, false]) {
    assert.equal(step({ announce }), 'run')
    assert.equal(step({ announce, undoable: false }), 'run')
    assert.equal(step({ announce, undoable: false, mode: 'ask-writes' }), 'run')
    // What a person decides is asked all the same.
    for (const context of [
      { autopilot: false },
      { earlier: true },
      { mode: 'ask-all' as const },
      { mode: 'read-only' as const },
    ])
      assert.equal(step({ announce, undoable: false, ...context }), 'ask')
    for (const over of [{ rule: 'mail__*' }, { readOnly: true }, { mcpSkills: ['s/n'] }])
      assert.equal(step({ announce, undoable: false }, over), 'ask', JSON.stringify(over))
  }
})

test('off, from before the conversation, or a stricter chat: asked', () => {
  assert.equal(step({ autopilot: false }), 'ask')
  assert.equal(step({ earlier: true }), 'ask')
  assert.equal(step({ mode: 'ask-all' }), 'ask')
  assert.equal(step({ mode: 'read-only' }), 'ask')
  assert.equal(step({ mode: 'something new' as never }), 'ask')
})

test('what a person has to decide is asked, undoable or not', () => {
  const change = { kind: 'setting', id: 's', label: 'Model' } as ApprovalView['change']
  const cases: Partial<ApprovalView>[] = [
    { change },
    { change: { kind: 'action', id: 'x', label: 'Delete the chat' } as ApprovalView['change'] },
    { app: { server: 's', tool: 't', resourceUri: 'ui://x' } },
    { skill: { server: 's', name: 's/n' } as ApprovalView['skill'] },
    { rule: 'mail__*' },
    { mcpSkills: ['s/n'] },
    { readOnly: true },
  ]
  for (const over of cases) {
    assert.equal(step({}, over), 'ask', JSON.stringify(over))
    assert.equal(step({ undoable: false }, over), 'ask', JSON.stringify(over))
  }
  assert.equal(step({ undoable: false }, { mcpSkills: [] }), 'announce')
})

test('only the workspace’s file tools count as undoable by default', () => {
  assert.deepEqual([...VOICE_UNDOABLE_TOOLS], ['fs_write', 'fs_delete'])
})

test('what is said of a call', () => {
  const describe = words.describe
  assert.equal(
    describe(call({ input: { to: 'bob', body: 'hi' } })),
    'use send of mail: to bob, body hi',
  )
  assert.equal(describe(call({ name: 'run_js', input: undefined })), 'use run js')
  assert.equal(
    describe(call({ name: 'fs_write', summary: 'notes.md, 3 lines' })),
    'use fs write: notes.md, 3 lines',
  )
  // Nothing that hides or reorders the words, and no endless value.
  const long = describe(call({ input: { body: `a\n\u202eb ${'x'.repeat(400)}` } }))
  assert.match(long, /^use send of mail: body a b x+ and more, on the screen$/)
  assert.ok(long.length < 180)
  assert.equal(
    describe(
      call({
        change: {
          kind: 'setting',
          id: 'autopilot',
          label: 'Theme',
          from: { value: 'light' },
          to: { value: 'dark', text: 'Dark' },
        },
      }),
    ),
    'change the setting "Theme" from light to Dark',
  )
  assert.equal(
    describe(
      call({
        change: {
          kind: 'setting',
          id: 'x',
          label: 'Search',
          from: { value: false },
          to: { value: true },
          note: 'It costs more',
        },
      }),
    ),
    'change the setting "Search" from off to on. It costs more',
  )
  assert.equal(
    describe(
      call({
        change: {
          kind: 'action',
          id: 'connect',
          label: 'Connect a server',
          lines: [{ label: 'Name', value: 'Docs' }],
          url: 'https://example.com/mcp',
        },
      }),
    ),
    'do "Connect a server", Name Docs, at https://example.com/mcp',
  )
  assert.equal(
    describe(call({ skill: { server: 'docs', name: 'docs/pdf' } as ApprovalView['skill'] })),
    'read the skill "docs/pdf" of the server docs',
  )
})

test('a host’s phrases: the same cleaning and cutting, and tools it says whole', () => {
  const say = describeVoiceCall({
    skill: (name, server) => `навык ${name} (${server})`,
    setting: (label, from, to) => `настройка ${label}: ${from} → ${to}`,
    action: (label) => `действие ${label}`,
    address: (url) => `на ${url}`,
    tool: (tool, server) => `инструмент ${tool}${server ? ` из ${server}` : ''}`,
    more: 'и ещё на экране',
    on: 'вкл',
    off: 'выкл',
    tools: { fs_write: ({ path }) => path && `записать файл ${path}` },
  })
  assert.equal(say(call({ input: { to: 'bob' } })), 'инструмент send из mail: to bob')
  assert.equal(
    say(call({ name: 'fs_write', input: { path: '/a\u202e.md', content: 'x' } })),
    'записать файл /a .md',
  )
  // Cut, and said to be; a tool it has no words for, and one that gives none, are said as any.
  assert.match(
    say(call({ name: 'fs_write', input: { path: 'p'.repeat(400) } })),
    /p и ещё на экране$/,
  )
  assert.equal(
    say(call({ name: 'fs_write', input: { content: 'x' } })),
    'инструмент fs write: content x',
  )
  assert.equal(say(call({ name: 'constructor', input: {} })), 'инструмент constructor')
  const change = {
    kind: 'setting' as const,
    id: 'x',
    label: 'Поиск',
    from: { value: false },
    to: { value: true },
  }
  assert.equal(say(call({ change })), 'настройка Поиск: выкл → вкл')
})

test('the announcement, the question with its code, the model’s question', () => {
  assert.equal(words.mayI('use run js'), 'May I use run js?')
  assert.equal(words.mayI('use run js', '42'), 'May I use run js? To allow it, say yes and 42.')
  assert.equal(words.question('Which?', ['a', 'b']), 'Which? The options are: a, b.')
  assert.equal(words.question('What name?', []), 'What name?')
})

test('a phrase is all of an utterance for stop, a part of it for autopilot off', () => {
  const stop = words.stopPhrases
  assert.ok(isVoicePhrase('Stop!', stop))
  assert.ok(isVoicePhrase('  please, stop the task. ', stop))
  assert.ok(!isVoicePhrase('do not stop', stop))
  assert.ok(!isVoicePhrase('stop by the shop', stop))
  assert.ok(!isVoicePhrase('', stop))
  assert.ok(!isVoicePhrase('…', ['', '.']))
  const off = words.autopilotOffPhrases
  assert.ok(hasVoicePhrase('OK, turn off the autopilot now', off))
  assert.ok(hasVoicePhrase('Please ask me first', off))
  assert.ok(!hasVoicePhrase('the autopilot is offline', off))
  assert.ok(!hasVoicePhrase('turn autopilot on', off))
  assert.ok(!hasVoicePhrase('anything', ['']))
  // Letters of any language, not only of English.
  assert.ok(isVoicePhrase('Стоп.', ['стоп']))
})
