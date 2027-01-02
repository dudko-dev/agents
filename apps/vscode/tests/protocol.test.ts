// The messages between the webview and the host: what each side accepts. A message out of shape
// is dropped, never half-taken.
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  BRIDGE_BASE_URL,
  BRIDGE_LIMITS,
  CONTEXT_VALUE_CHARS,
  SETUP_KEY_CHARS,
  SPEECH_AUDIO_MAX_CHARS,
  TRANSCRIBE_AUDIO_MAX_CHARS,
  VOICE_PLAY_MAX_CHARS,
  DECIDE_CONTEXT_MAX_CHARS,
  DECIDE_QUESTION_MAX_CHARS,
  bridgePathOf,
  hostMessageOf,
  webviewMessageOf,
} from '../src/protocol.ts'
import { SPEAK_MAX_CHARS } from '../src/setup-names.ts'

const fetchMsg = (over: Record<string, unknown> = {}) => ({
  type: 'fetch',
  id: 'r1',
  method: 'POST',
  path: '/sessions',
  headers: [['content-type', 'application/json']],
  body: '{"message":"hi"}',
  ...over,
})

test('a fetch message in shape is taken, header names lower-cased', () => {
  assert.deepEqual(
    webviewMessageOf(fetchMsg({ headers: [['Content-Type', 'application/json']] })),
    {
      type: 'fetch',
      id: 'r1',
      method: 'POST',
      path: '/sessions',
      headers: [['content-type', 'application/json']],
      body: '{"message":"hi"}',
    },
  )
  assert.deepEqual(
    webviewMessageOf(
      fetchMsg({ method: 'GET', path: '/sessions/abc-1/events?after=1:1:3', body: undefined }),
    ),
    {
      type: 'fetch',
      id: 'r1',
      method: 'GET',
      path: '/sessions/abc-1/events?after=1:1:3',
      headers: [['content-type', 'application/json']],
    },
  )
})

test('guard: a fetch reaches only the gateway routes - no other path, scheme or traversal', () => {
  for (const path of [
    '/',
    '/etc/passwd',
    '//evil.example/sessions',
    'https://evil.example/sessions',
    '/sessions/../admin',
    '/sessions/./x',
    '/sessions/a\\b',
    '/sessions/a b',
    '/sessionsX',
    `/sessions/${'a'.repeat(BRIDGE_LIMITS.urlChars)}`,
  ]) {
    assert.equal(webviewMessageOf(fetchMsg({ path })), undefined, path)
  }
  assert.equal(bridgePathOf('https://evil.example/sessions'), undefined)
  assert.equal(bridgePathOf(`${BRIDGE_BASE_URL}.evil.example/sessions`), undefined)
  assert.equal(bridgePathOf(`${BRIDGE_BASE_URL}/sessions/x`), '/sessions/x')
})

test('guard: only GET and POST; a GET has no body; the body is a bounded string', () => {
  assert.equal(webviewMessageOf(fetchMsg({ method: 'DELETE' })), undefined)
  assert.equal(webviewMessageOf(fetchMsg({ method: 'GET' })), undefined)
  assert.equal(webviewMessageOf(fetchMsg({ body: { not: 'a string' } })), undefined)
  assert.equal(
    webviewMessageOf(fetchMsg({ body: 'x'.repeat(BRIDGE_LIMITS.bodyChars + 1) })),
    undefined,
  )
  assert.ok(webviewMessageOf(fetchMsg({ body: 'x'.repeat(BRIDGE_LIMITS.bodyChars) })))
})

test('guard: headers are pairs of bounded strings, no line breaks, at most a few', () => {
  assert.equal(webviewMessageOf(fetchMsg({ headers: [['x-a', 'b\r\nset-cookie: 1']] })), undefined)
  assert.equal(webviewMessageOf(fetchMsg({ headers: [['bad name', 'v']] })), undefined)
  assert.equal(webviewMessageOf(fetchMsg({ headers: [['a', 'b', 'c']] })), undefined)
  assert.equal(webviewMessageOf(fetchMsg({ headers: { a: 'b' } })), undefined)
  const many = Array.from({ length: BRIDGE_LIMITS.headers + 1 }, (_, i) => [`h${i}`, 'v'])
  assert.equal(webviewMessageOf(fetchMsg({ headers: many })), undefined)
  assert.equal(
    webviewMessageOf(fetchMsg({ headers: [['a', 'v'.repeat(BRIDGE_LIMITS.headerChars + 1)]] })),
    undefined,
  )
})

test('guard: ids, session ids and commands are from a closed set', () => {
  assert.equal(webviewMessageOf(fetchMsg({ id: '../x' })), undefined)
  assert.equal(webviewMessageOf(fetchMsg({ id: '' })), undefined)
  assert.deepEqual(webviewMessageOf({ type: 'abort', id: 'r9' }), { type: 'abort', id: 'r9' })
  assert.equal(webviewMessageOf({ type: 'abort', id: 7 }), undefined)
  assert.deepEqual(webviewMessageOf({ type: 'session', sessionId: null }), {
    type: 'session',
    sessionId: null,
  })
  assert.equal(webviewMessageOf({ type: 'session', sessionId: 'a/b' }), undefined)
  assert.deepEqual(webviewMessageOf({ type: 'command', command: 'setApiKey' }), {
    type: 'command',
    command: 'setApiKey',
  })
  assert.equal(
    webviewMessageOf({ type: 'command', command: 'workbench.action.terminal.new' }),
    undefined,
  )
  for (const raw of [null, 'ready', [], { type: 'eval' }, { type: 1 }]) {
    assert.equal(webviewMessageOf(raw), undefined)
  }
  assert.deepEqual(webviewMessageOf({ type: 'ready', extra: 1 }), { type: 'ready' })
})

test('host messages: checked the same way on the webview side', () => {
  assert.deepEqual(hostMessageOf({ type: 'init', lang: 'de', sessionId: 's-1' }), {
    type: 'init',
    lang: 'de',
    sessionId: 's-1',
  })
  assert.equal(hostMessageOf({ type: 'init', lang: 'de', sessionId: '<x>' }), undefined)
  assert.equal(hostMessageOf({ type: 'response', id: 'r1', status: 99, headers: [] }), undefined)
  assert.equal(hostMessageOf({ type: 'response', id: 'r1', status: 200.5, headers: [] }), undefined)
  assert.deepEqual(
    hostMessageOf({ type: 'response', id: 'r1', status: 200, headers: [['A', 'b']] }),
    {
      type: 'response',
      id: 'r1',
      status: 200,
      headers: [['a', 'b']],
    },
  )
  assert.equal(
    hostMessageOf({ type: 'chunk', id: 'r1', data: 'x'.repeat(BRIDGE_LIMITS.chunkChars + 1) }),
    undefined,
  )
  assert.equal(hostMessageOf({ type: 'fail', id: 'r1', message: 'm'.repeat(900) })?.type, 'fail')
  assert.equal(
    (hostMessageOf({ type: 'fail', id: 'r1', message: 'm'.repeat(900) }) as { message: string })
      .message.length,
    500,
  )
  assert.deepEqual(hostMessageOf({ type: 'new-chat' }), { type: 'new-chat' })
})

test('guard: a context message - known keys, string values, bounded; anything else dropped', () => {
  assert.deepEqual(hostMessageOf({ type: 'context', context: { file: 'a.ts', cursor: '1:2' } }), {
    type: 'context',
    context: { file: 'a.ts', cursor: '1:2' },
  })
  assert.deepEqual(hostMessageOf({ type: 'context', context: {} }), {
    type: 'context',
    context: {},
  })
  assert.equal(hostMessageOf({ type: 'context', context: { secret: 'x' } }), undefined)
  assert.equal(hostMessageOf({ type: 'context', context: { file: 1 } }), undefined)
  assert.equal(
    hostMessageOf({ type: 'context', context: { file: 'x'.repeat(CONTEXT_VALUE_CHARS + 1) } }),
    undefined,
  )
  assert.equal(hostMessageOf({ type: 'context', context: [] }), undefined)
  // The webview never sends one.
  assert.equal(webviewMessageOf({ type: 'context', context: {} }), undefined)
})

test('the chat has no mode message any more: dropped both ways; `review` only from the host', () => {
  for (const mode of ['write', 'fix-test', 'review', 'study']) {
    assert.equal(webviewMessageOf({ type: 'mode', mode }), undefined, mode)
    assert.equal(hostMessageOf({ type: 'mode', mode }), undefined, mode)
  }
  assert.deepEqual(hostMessageOf({ type: 'review', extra: 'x' }), { type: 'review' })
  assert.equal(webviewMessageOf({ type: 'review' }), undefined)
})

test("guard: setup messages from the webview - a known provider, a bounded one-line key, a model id, only the panel's switches", () => {
  assert.deepEqual(webviewMessageOf({ type: 'setup-key', provider: 'anthropic', key: 'sk-1' }), {
    type: 'setup-key',
    provider: 'anthropic',
    key: 'sk-1',
  })
  assert.deepEqual(
    webviewMessageOf({
      type: 'setup-key',
      provider: 'openai-compatible',
      key: '',
      baseUrl: 'http://localhost:1234/v1',
    }),
    {
      type: 'setup-key',
      provider: 'openai-compatible',
      key: '',
      baseUrl: 'http://localhost:1234/v1',
    },
  )
  for (const bad of [
    { type: 'setup-key', provider: 'evil', key: 'k' },
    { type: 'setup-key', provider: 'openai', key: 'x'.repeat(SETUP_KEY_CHARS + 1) },
    { type: 'setup-key', provider: 'openai', key: 'a\nb' },
    { type: 'setup-key', provider: 'openai', key: 42 },
    { type: 'list-models', provider: 'nope' },
    { type: 'set-model', role: 'main', provider: 'openai', model: '' },
    { type: 'set-model', role: 'boss', provider: 'openai', model: 'gpt-x' },
    { type: 'set-model', role: 'main', provider: 'openai', model: 'two words' },
    { type: 'set-pref', key: 'model.baseUrl', value: 'https://evil.example' },
    { type: 'set-pref', key: 'terminal.allowedCommands', value: true },
    { type: 'set-pref', key: 'approval.mode', value: 'yolo' },
    { type: 'set-pref', key: 'context.selection', value: 'true' },
    { type: 'remove-key', provider: 'all' },
  ]) {
    assert.equal(webviewMessageOf(bad), undefined, JSON.stringify(bad).slice(0, 80))
  }
  assert.deepEqual(
    webviewMessageOf({ type: 'set-model', role: 'planner', provider: 'openai', model: '' }),
    { type: 'set-model', role: 'planner', provider: 'openai', model: '' },
  )
  assert.deepEqual(webviewMessageOf({ type: 'set-pref', key: 'context.selection', value: true }), {
    type: 'set-pref',
    key: 'context.selection',
    value: true,
  })
  assert.deepEqual(webviewMessageOf({ type: 'list-models', provider: 'google', fresh: true }), {
    type: 'list-models',
    provider: 'google',
    fresh: true,
  })
})

test('guard: setup messages from the host - a known shape only (a key never fits)', () => {
  const state = {
    keys: { anthropic: true },
    main: { provider: 'anthropic', model: 'claude-x' },
    ready: true,
    prefs: { 'context.selection': false, 'approval.mode': 'ask-writes' },
  }
  const got = hostMessageOf({ type: 'setup', state })
  assert.equal(got?.type, 'setup')
  assert.equal((got as { state: { keys: Record<string, boolean> } }).state.keys.openai, false)
  // A value that is not `true` is no key flag: read as false, never carried.
  assert.doesNotMatch(
    JSON.stringify(
      hostMessageOf({ type: 'setup', state: { ...state, keys: { anthropic: 'sk-secret' } } }),
    ),
    /sk-secret/,
  )
  const aside = hostMessageOf({ type: 'setup', state: { ...state, addressNotUsed: ['main'] } })
  assert.deepEqual((aside as { state: { addressNotUsed?: string[] } }).state.addressNotUsed, [
    'main',
  ])
  for (const bad of [
    { ...state, addressNotUsed: ['boss'] },
    { ...state, keys: { evil: true } },
    { ...state, main: { provider: 'anthropic', model: 'a b' } },
    { ...state, prefs: { 'model.baseUrl': 'https://x' } },
    { ...state, missing: 'everything' },
    { ...state, ready: 'yes' },
  ]) {
    assert.equal(hostMessageOf({ type: 'setup', state: bad }), undefined, JSON.stringify(bad))
  }
  assert.deepEqual(
    hostMessageOf({
      type: 'models',
      provider: 'openai',
      models: [{ id: 'gpt-x', label: 'GPT X' }],
      suggested: 'gpt-x',
    }),
    {
      type: 'models',
      provider: 'openai',
      models: [{ id: 'gpt-x', label: 'GPT X' }],
      suggested: 'gpt-x',
    },
  )
  assert.equal(
    hostMessageOf({ type: 'models', provider: 'openai', models: [{ id: '<script>', label: 'x' }] }),
    undefined,
  )
  assert.deepEqual(hostMessageOf({ type: 'setup-result', action: 'key', ok: false, error: 'no' }), {
    type: 'setup-result',
    action: 'key',
    ok: false,
    error: 'no',
  })
  assert.equal(hostMessageOf({ type: 'setup-result', action: 'rm -rf', ok: true }), undefined)
  assert.deepEqual(hostMessageOf({ type: 'show-settings' }), { type: 'show-settings' })
})

test('guard: chats and MCP messages - ids and names from a closed set, the commands a closed list', () => {
  assert.deepEqual(webviewMessageOf({ type: 'list-chats' }), { type: 'list-chats' })
  assert.deepEqual(webviewMessageOf({ type: 'open-chat', id: 'abc-1' }), {
    type: 'open-chat',
    id: 'abc-1',
  })
  assert.deepEqual(webviewMessageOf({ type: 'mcp-enable', name: 'files', enabled: false }), {
    type: 'mcp-enable',
    name: 'files',
    enabled: false,
  })
  assert.deepEqual(webviewMessageOf({ type: 'command', command: 'editMcpServers' }), {
    type: 'command',
    command: 'editMcpServers',
  })
  for (const bad of [
    { type: 'open-chat', id: '../x' },
    { type: 'delete-chat', id: '' },
    { type: 'mcp-enable', name: 'files', enabled: 'yes' },
    { type: 'mcp-enable', name: 'a b', enabled: true },
    { type: 'mcp-sign-in', name: 'x'.repeat(41) },
    { type: 'command', command: 'workbench.action.terminal.new' },
  ]) {
    assert.equal(webviewMessageOf(bad), undefined, JSON.stringify(bad))
  }
  assert.deepEqual(
    hostMessageOf({ type: 'chats', items: [{ id: 's1', title: 'Q', updatedAt: 1, turns: 2 }] }),
    { type: 'chats', items: [{ id: 's1', title: 'Q', updatedAt: 1, turns: 2 }] },
  )
  assert.equal(hostMessageOf({ type: 'chats', items: [{ id: '../s', title: 'Q' }] }), undefined)
  assert.deepEqual(hostMessageOf({ type: 'open-chat', sessionId: 's1' }), {
    type: 'open-chat',
    sessionId: 's1',
  })
  const server = {
    name: 'files',
    kind: 'stdio',
    enabled: true,
    label: 'npx -y server',
    consent: 'allowed',
    oauth: false,
    tools: 3,
  }
  assert.deepEqual(hostMessageOf({ type: 'mcp', servers: [server], skipped: ['x: why'] }), {
    type: 'mcp',
    servers: [server],
    skipped: ['x: why'],
  })
  assert.equal(
    hostMessageOf({ type: 'mcp', servers: [{ ...server, consent: 'maybe' }], skipped: [] }),
    undefined,
  )
  // A project's server: the file it came from and why it did not start, both text.
  const project = { ...server, enabled: false, file: '.mcp.json', problem: 'needs ${env:TOKEN}' }
  assert.deepEqual(hostMessageOf({ type: 'mcp', servers: [project], skipped: [] }), {
    type: 'mcp',
    servers: [project],
    skipped: [],
  })
  assert.equal(
    hostMessageOf({ type: 'mcp', servers: [{ ...server, file: 42 }], skipped: [] }),
    undefined,
  )
})

test('guard: speak messages are checked both ways', () => {
  assert.deepEqual(webviewMessageOf({ type: 'speak', id: 'a1', text: 'line\none' }), {
    type: 'speak',
    id: 'a1',
    text: 'line\none',
  })
  for (const bad of [
    { type: 'speak', id: '../a', text: 'x' },
    { type: 'speak', id: 'a1', text: '' },
    { type: 'speak', id: 'a1', text: 5 },
    { type: 'speak', id: 'a1', text: 'a\0b' },
    { type: 'speak', id: 'a1', text: 'x'.repeat(SPEAK_MAX_CHARS + 1) },
    { type: 'speak-cancel', id: '' },
  ]) {
    assert.equal(webviewMessageOf(bad), undefined, JSON.stringify(bad).slice(0, 60))
  }
  // The page cannot name a provider, a model or a voice.
  assert.deepEqual(
    webviewMessageOf({ type: 'speak', id: 'a1', text: 'x', provider: 'openai', model: 'm' }),
    { type: 'speak', id: 'a1', text: 'x' },
  )
  assert.deepEqual(
    hostMessageOf({ type: 'speech', id: 'a1', audio: 'AAAA', mediaType: 'audio/mpeg' }),
    { type: 'speech', id: 'a1', audio: 'AAAA', mediaType: 'audio/mpeg' },
  )
  assert.equal(hostMessageOf({ type: 'speech', id: 'a1', error: 'e'.repeat(900) })?.type, 'speech')
  for (const bad of [
    { type: 'speech', id: 'a1' },
    { type: 'speech', id: 'a1', audio: 'AAAA', mediaType: 'text/html' },
    { type: 'speech', id: 'a1', audio: '<svg>', mediaType: 'audio/mpeg' },
    {
      type: 'speech',
      id: 'a1',
      audio: 'A'.repeat(SPEECH_AUDIO_MAX_CHARS + 1),
      mediaType: 'audio/wav',
    },
  ]) {
    assert.equal(hostMessageOf(bad), undefined, bad.mediaType)
  }
})

// Voice: the microphone's frames, the sound to play, what was said and what it was heard as.
const DECIDE = {
  type: 'voice-decide',
  id: 'd1',
  question: 'Were the words said to the assistant?\nOne person is the ordinary case.',
  options: [{ id: 'addressed', description: 'Said to it.' }, { id: 'not' }],
  context: 'The new words (JSON): "hello"',
}
test('guard: voice messages from the webview are checked', () => {
  const pcm = Buffer.alloc(640).toString('base64')
  assert.deepEqual(webviewMessageOf({ type: 'voice-open', session: 'v1', extra: 1 }), {
    type: 'voice-open',
    session: 'v1',
  })
  assert.deepEqual(webviewMessageOf({ type: 'voice-close', session: 'v1' }), {
    type: 'voice-close',
    session: 'v1',
  })
  assert.deepEqual(
    webviewMessageOf({ type: 'voice-play', session: 'v1', clip: 3, rate: 24_000, pcm }),
    {
      type: 'voice-play',
      session: 'v1',
      clip: 3,
      rate: 24_000,
      pcm,
    },
  )
  assert.deepEqual(webviewMessageOf({ type: 'voice-silence', session: 'v1' }), {
    type: 'voice-silence',
    session: 'v1',
  })
  assert.deepEqual(webviewMessageOf({ type: 'voice-silence', session: 'v1', fadeMs: 80 }), {
    type: 'voice-silence',
    session: 'v1',
    fadeMs: 80,
  })
  assert.deepEqual(webviewMessageOf({ type: 'transcribe', id: 'h1', audio: pcm, lang: 'pt-BR' }), {
    type: 'transcribe',
    id: 'h1',
    audio: pcm,
    lang: 'pt-BR',
  })
  assert.deepEqual(webviewMessageOf({ type: 'transcribe-cancel', id: 'h1' }), {
    type: 'transcribe-cancel',
    id: 'h1',
  })
  assert.deepEqual(webviewMessageOf({ type: 'speak', id: 's1', text: 'hi', voice: true }), {
    type: 'speak',
    id: 's1',
    text: 'hi',
    voice: true,
  })
  assert.deepEqual(webviewMessageOf({ type: 'voice-alive', session: 'v1', model: 'x' }), {
    type: 'voice-alive',
    session: 'v1',
  })
  assert.deepEqual(webviewMessageOf({ ...DECIDE, model: 'x' }), DECIDE)
  assert.deepEqual(webviewMessageOf({ type: 'voice-decide-cancel', id: 'd1' }), {
    type: 'voice-decide-cancel',
    id: 'd1',
  })
  // Anything but `true` is not the voice mode's.
  assert.deepEqual(webviewMessageOf({ type: 'speak', id: 's1', text: 'hi', voice: 'openai' }), {
    type: 'speak',
    id: 's1',
    text: 'hi',
  })
  for (const bad of [
    { type: 'voice-play', session: 'v1', clip: -1, rate: 24_000, pcm },
    { type: 'voice-play', session: 'v1', clip: 1.5, rate: 24_000, pcm },
    { type: 'voice-play', session: 'v1', clip: 1, rate: 7999, pcm },
    { type: 'voice-play', session: 'v1', clip: 1, rate: 96_000, pcm },
    { type: 'voice-play', session: 'v1', clip: 1, rate: 24_000, pcm: '' },
    { type: 'voice-play', session: 'v1', clip: 1, rate: 24_000, pcm: 'not base64!' },
    {
      type: 'voice-play',
      session: 'v1',
      clip: 1,
      rate: 24_000,
      pcm: 'A'.repeat(VOICE_PLAY_MAX_CHARS + 4),
    },
    { type: 'voice-play', session: 'v1', clip: 1, rate: 24_000, pcm: 5 },
    { type: 'voice-silence', session: 'v1', fadeMs: -1 },
    { type: 'voice-silence', session: 'v1', fadeMs: 2001 },
    { type: 'voice-silence', session: 'v1', fadeMs: '80' },
    { type: 'voice-open' },
    { type: 'voice-open', session: '../x' },
    { type: 'voice-close' },
    { type: 'voice-alive' },
    { type: 'voice-alive', session: 7 },
    { type: 'voice-play', clip: 1, rate: 24_000, pcm },
    { type: 'voice-silence', fadeMs: 80 },
    { type: 'voice-decide-cancel', id: '' },
    { ...DECIDE, id: 'bad id' },
    { ...DECIDE, question: '' },
    { ...DECIDE, question: 'q'.repeat(DECIDE_QUESTION_MAX_CHARS + 1) },
    { ...DECIDE, context: 'c'.repeat(DECIDE_CONTEXT_MAX_CHARS + 1) },
    { ...DECIDE, context: 'a\0b' },
    { ...DECIDE, options: 'addressed' },
    { ...DECIDE, options: [{ id: 'addressed' }] },
    { ...DECIDE, options: [{ id: 'addressed' }, { id: 'addressed' }] },
    { ...DECIDE, options: [{ id: 'addressed' }, { id: 'No, run it' }] },
    { ...DECIDE, options: [{ id: 'addressed' }, null] },
    { ...DECIDE, options: [{ id: 'not' }, { id: 'yes', description: 'd'.repeat(501) }] },
    { ...DECIDE, options: [...'abcdefghi'].map((id) => ({ id })) },
    { type: 'transcribe', id: '../x', audio: pcm },
    { type: 'transcribe', id: 'h1', audio: 'A'.repeat(TRANSCRIBE_AUDIO_MAX_CHARS + 4) },
    { type: 'transcribe', id: 'h1', audio: pcm, lang: 'en; drop' },
    { type: 'transcribe', id: 'h1' },
    { type: 'transcribe-cancel', id: '' },
  ]) {
    assert.equal(webviewMessageOf(bad), undefined, JSON.stringify(bad).slice(0, 80))
  }
})

test('guard: voice messages from the host are checked', () => {
  const pcm = Buffer.alloc(640).toString('base64')
  assert.deepEqual(
    hostMessageOf({
      type: 'voice',
      available: true,
      recognition: 'OpenAI',
      speech: 'Google',
      bargeIn: 'off',
      key: 'sk-x',
    }),
    { type: 'voice', available: true, recognition: 'OpenAI', speech: 'Google', bargeIn: 'off' },
  )
  assert.deepEqual(
    hostMessageOf({ type: 'voice', available: false, reason: 'No.', bargeIn: 'auto' }),
    { type: 'voice', available: false, reason: 'No.', bargeIn: 'auto' },
  )
  assert.deepEqual(hostMessageOf({ type: 'voice-frame', session: 'v1', pcm }), {
    type: 'voice-frame',
    session: 'v1',
    pcm,
  })
  assert.deepEqual(
    hostMessageOf({ type: 'voice-position', session: 'v1', clip: 2, playedMs: 10.5, queuedMs: 0 }),
    {
      type: 'voice-position',
      session: 'v1',
      clip: 2,
      playedMs: 10.5,
      queuedMs: 0,
    },
  )
  assert.deepEqual(
    hostMessageOf({ type: 'voice-state', session: 'v1', state: 'started', input: 'Mic' }),
    {
      type: 'voice-state',
      session: 'v1',
      state: 'started',
      input: 'Mic',
    },
  )
  assert.deepEqual(
    hostMessageOf({
      type: 'voice-state',
      session: 'v1',
      state: 'failed',
      kind: 'busy',
      error: 'Held.',
    }),
    { type: 'voice-state', session: 'v1', state: 'failed', kind: 'busy', error: 'Held.' },
  )
  assert.deepEqual(hostMessageOf({ type: 'transcript', id: 'h1', text: '' }), {
    type: 'transcript',
    id: 'h1',
    text: '',
  })
  assert.deepEqual(hostMessageOf({ type: 'transcript', id: 'h1', error: 'No.' }), {
    type: 'transcript',
    id: 'h1',
    error: 'No.',
  })
  for (const choice of [undefined, 'addressed']) {
    const decided = { type: 'voice-decided', id: 'd1', ...(choice ? { choice } : {}) }
    assert.deepEqual(hostMessageOf(decided), decided)
  }
  for (const bad of [
    { type: 'voice', available: 'yes', bargeIn: 'off' },
    { type: 'voice', available: true, bargeIn: 'always' },
    { type: 'voice', available: true, bargeIn: 'off', reason: 5 },
    { type: 'voice-frame', session: 'v1', pcm: 'A'.repeat(2000) },
    { type: 'voice-frame', session: 'v1', pcm: '<b>' },
    { type: 'voice-position', session: 'v1', clip: 1, playedMs: -1, queuedMs: 0 },
    { type: 'voice-position', session: 'v1', clip: 1, playedMs: Number.NaN, queuedMs: 0 },
    { type: 'voice-state', session: 'v1', state: 'open' },
    { type: 'voice-state', state: 'started' },
    { type: 'voice-frame', pcm },
    { type: 'voice-position', clip: 1, playedMs: 1, queuedMs: 0 },
    { type: 'voice-decided', choice: 'not' },
    { type: 'voice-decided', id: 'd1', choice: '<b>' },
    { type: 'transcript', id: 'h1' },
    { type: 'transcript', id: 'h1', text: 'a\0b' },
    { type: 'transcript', id: 'bad id', text: 'x' },
  ]) {
    assert.equal(hostMessageOf(bad), undefined, JSON.stringify(bad).slice(0, 80))
  }
})
