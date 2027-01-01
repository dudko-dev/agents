// The guard of autopilot in a conversation, branch by branch, and the words around it: what is
// read aloud of a call, and which utterances count as a phrase.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ApprovalView } from '../dist/index.js'
import {
  DEFAULT_VOICE_CHAT_WORDS as words,
  describeVoiceCall,
  hasVoicePhrase,
  isMadeOfVoicePhrases,
  isVoicePhrase,
  VOICE_UNDOABLE_TOOLS,
  voiceAutopilotStep,
  voiceNeedsPress,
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

test('guard: what a host leaves to a press, the autopilot leaves', () => {
  // A request only a press allows is asked, in the chat's own autopilot too.
  for (const mode of ['autopilot', 'ask-writes'] as const) {
    assert.equal(step({ mode, needsPress: true }), 'ask')
    assert.equal(step({ mode, needsPress: true, undoable: false, announce: false }), 'ask')
  }
})

test('guard: a host’s press predicate that throws keeps the press', () => {
  assert.equal(voiceNeedsPress({}, call()), false)
  assert.equal(voiceNeedsPress({ needsPress: () => false }, call()), false)
  assert.equal(voiceNeedsPress({ needsPress: () => true }, call()), true)
  assert.equal(
    voiceNeedsPress(
      {
        needsPress: () => {
          throw new Error('broken')
        },
      },
      call(),
    ),
    true,
  )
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
    { beyondGrant: true },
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

test('what is said of a call is short: what, the one telling argument, that there is more', () => {
  const describe = words.describe
  assert.equal(
    describe(call({ input: { body: 'hi', subject: 'News', to: 'bob@files.example' } })),
    'use send of mail: bob@files.example, details on the screen',
  )
  // Recipient, file, address, title: the first there is. A list is said, its names as they are.
  assert.equal(describe(call({ input: { to: ['ann', 'bob'] } })), 'use send of mail: ann, bob')
  assert.equal(
    describe(call({ name: 'docs__read', input: { max: 3, filePath: '/a.md' } })),
    'use read of docs: /a.md, details on the screen',
  )
  assert.equal(
    describe(call({ name: 'docs__add', input: { subject: 'News', url: 'https://a.example' } })),
    'use add of docs: https://a.example, details on the screen',
  )
  // Nothing telling: no value is read out, and it is said that there is something.
  for (const input of [{ body: 'hi' }, { to: { name: 'bob' } }, { to: '' }])
    assert.equal(describe(call({ input })), 'use send of mail, details on the screen')
  assert.equal(describe(call({ name: 'run_js', input: undefined })), 'use run js')
  assert.equal(describe(call({ name: 'run_js', input: {} })), 'use run js')
  // The tool's own title, cut, in place of its name.
  assert.equal(
    describe(call({ input: { to: 'bob' } }), { title: 'Send\u202e an e-mail' }),
    'use Send an e-mail of mail: bob',
  )
  assert.ok(describe(call(), { title: 'T'.repeat(500) }).length < 100)
  assert.equal(
    describe(call({ name: 'fs_write', summary: 'notes.md, 3 lines' })),
    'use fs write: notes.md, 3 lines',
  )
  assert.equal(
    describe(
      call({
        name: 'web_fetch',
        input: { url: 'https://api.example/v1', method: 'POST', body: '{}' },
        siteWrite: {
          method: 'POST',
          url: 'https://api.example/v1',
          host: 'api.example',
          body: '{}',
          headers: [],
        },
      }),
    ),
    'use web fetch: POST https://api.example/v1, details on the screen',
  )
  // Nothing that hides or reorders the words, and no endless value.
  const long = describe(call({ input: { to: `a\n\u202eb ${'x'.repeat(400)}` } }))
  assert.match(long, /^use send of mail: a b x+, details on the screen$/)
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
  const connect = call({
    change: {
      kind: 'action',
      id: 'connect',
      label: 'Connect a server',
      lines: [{ label: 'Name', value: 'Docs' }],
      url: 'https://example.com/mcp',
    },
  })
  assert.equal(
    describe(connect),
    'do "Connect a server", at https://example.com/mcp, details on the screen',
  )
  assert.equal(
    describe(connect, { full: true }),
    'do "Connect a server", Name Docs, at https://example.com/mcp',
  )
  assert.equal(
    describe(call({ skill: { server: 'docs', name: 'docs/pdf' } as ApprovalView['skill'] })),
    'read the skill "docs/pdf" of the server docs',
  )
})

test('in full, for a card: every argument, uncut, under the tool’s own name', () => {
  const full = (over: Partial<ApprovalView>) =>
    words.describe(call(over), { full: true, title: 'A friendly title' })
  assert.equal(
    full({ input: { to: 'bob', body: 'x'.repeat(400) } }),
    `use send of mail: to bob, body ${'x'.repeat(400)}`,
  )
  assert.equal(
    full({ name: 'fs_write', input: { path: 'notes.md', content: 'hi' } }),
    'use fs write: path notes.md, content hi',
  )
  assert.equal(
    full({ name: 'fs_delete', input: { path: 'notes.md' } }),
    'use fs delete: path notes.md',
  )
  assert.equal(
    full({ name: 'fs_write', summary: '3 lines', input: { path: 'a.md', content: 'x' } }),
    'use fs write: 3 lines. path a.md, content x',
  )
  // Even here not without an end, and said to be cut.
  assert.match(full({ input: { body: 'x'.repeat(20_000) } }), /and more, on the screen$/)
})

test('guard: on a card code and text keep their lines; said aloud they are one', () => {
  const run = call({
    name: 'page_run_js',
    input: { tabId: 5, code: '// read the title\nfetch(x)' },
  })
  assert.equal(
    words.describe(run, { full: true }),
    'use page run js:\ntabId 5\ncode\n  // read the title\n  fetch(x)',
  )
  assert.equal(words.describe(run), 'use page run js, details on the screen')
  assert.equal(
    words.describe(call({ input: { subject: '// read the title\nfetch(x)' } })),
    'use send of mail: // read the title fetch(x)',
  )
  // Each way a script ends a line. What hides or reorders text still goes.
  for (const end of ['\r\n', '\r', '\u2028', '\u2029'])
    assert.equal(
      words.describe(call({ input: { code: `// a${end}b()\u202e\u200b\u0000;` } }), { full: true }),
      'use send of mail:\ncode\n  // a\n  b() ;',
    )
  // A line of a value is set in: it does not read as an argument of the call.
  assert.equal(
    words.describe(
      call({ input: { text: 'hi\nurl https://a.example', url: 'https://b.example' } }),
      {
        full: true,
      },
    ),
    'use send of mail:\ntext\n  hi\n  url https://a.example\nurl https://b.example',
  )
  // A tool's own summary of the call, as the core keeps it: lines and all.
  assert.equal(
    words.describe(
      call({ name: 'page_type', summary: 'Type on the page\nText: “a\nb”', input: { tabId: 5 } }),
      { full: true },
    ),
    'use page type:\nType on the page\nText: “a\nb”\ntabId 5',
  )
  // Blank lines before and after say nothing.
  assert.equal(
    words.describe(call({ input: { body: '\n \n  one\n\n' } }), { full: true }),
    'use send of mail: body one',
  )
  // A change of the app: its lines, and what follows them on lines of their own.
  const action = call({
    change: {
      kind: 'action',
      id: 'x',
      label: 'Remember',
      lines: [{ label: 'Note', value: 'one\ntwo' }],
      note: 'Kept here',
    },
  })
  assert.equal(
    words.describe(action, { full: true }),
    'do "Remember"\nNote\n  one\n  two\nKept here',
  )
  // A tool's own sentence is one line: not for a card of a value of several.
  const say = describeVoiceCall({
    skill: String,
    setting: String,
    action: String,
    address: String,
    tool: (tool) => tool,
    more: 'more',
    on: 'on',
    off: 'off',
    tools: { run: ({ code }) => `run ${code}` },
  })
  const own = call({ name: 'run', input: { code: '// a\nb()' } })
  assert.equal(say(own), 'run // a b()')
  assert.equal(say(own, { full: true }), 'run:\ncode\n  // a\n  b()')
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
  assert.equal(say(call({ input: { to: 'bob' } })), 'инструмент send из mail: bob')
  const write = call({ name: 'fs_write', input: { path: '/a\u202e.md', content: 'x' } })
  // Said whole, and that there is more; on a card, only when nothing is left out of it.
  assert.equal(say(write), 'записать файл /a .md, и ещё на экране')
  assert.equal(say(write, { full: true }), 'инструмент fs write: path /a .md, content x')
  assert.equal(
    say(call({ name: 'fs_write', input: { path: '/a.md' } }), { full: true }),
    'записать файл /a.md',
  )
  // Cut, and said to be; a tool it has no words for, and one that gives none, are said as any.
  assert.match(
    say(call({ name: 'fs_write', input: { path: 'p'.repeat(400) } })),
    /p и ещё на экране$/,
  )
  assert.equal(
    say(call({ name: 'fs_write', input: { content: 'x' } })),
    'инструмент fs write, и ещё на экране',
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

test('only yes: one or several of the allow phrases, and nothing else', () => {
  const allow = words.allowPhrases
  for (const said of ['Yes', 'yes, send it!', 'OK. Go ahead, please', 'Sure, do it'])
    assert.ok(isMadeOfVoicePhrases(said, allow), said)
  for (const said of [
    'yes, but not now',
    'send it to Bob',
    'do not send it',
    'no',
    'yesterday',
    '',
    'please',
  ])
    assert.ok(!isMadeOfVoicePhrases(said, allow), said)
  // Scripts without spaces, and letters written without their accents.
  assert.ok(isMadeOfVoicePhrases('はい、どうぞ', ['はい', 'どうぞ']))
  assert.ok(isMadeOfVoicePhrases('si, envia-lo', ['sí', 'envia lo']))
})
