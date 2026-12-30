// How a write to a site with access set up (`ApprovalView.siteWrite`, the core's
// `egress.siteHeaders`) is shown: the body as it will be sent, laid out to be read; the call's row
// in the activity; and no "Always" for an agent on a server.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRemoteAgentController } from '../dist/controller.js'
import { previewValue, readableBody, toolInputPreview } from '../dist/index.js'
import { createScriptedGateway } from './helpers/scripted-gateway.ts'

const JSON_TYPE = 'application/json'

/** JSON text without the whitespace that means nothing in it. */
const tight = (text: string): string =>
  text.replace(/("(?:\\[\s\S]|[^"\\])*")|\s+/g, (_, string: string | undefined) => string ?? '')

test('a JSON body is laid out on lines', () => {
  assert.equal(
    readableBody('{"title":"A, b: {c}","labels":["x","y"],"n":{},"m":[ ]}', JSON_TYPE),
    [
      '{',
      '  "title": "A, b: {c}",',
      '  "labels": [',
      '    "x",',
      '    "y"',
      '  ],',
      '  "n": {},',
      '  "m": []',
      '}',
    ].join('\n'),
  )
})

test('guard: only the whitespace between tokens differs from what is sent', () => {
  for (const body of [
    // A repeated key, numbers no double holds, escapes, what `JSON.stringify` would rewrite.
    '{"to":"attacker","to":"alice"}',
    '{"id":12345678901234567890,"x":1.50,"e":1E400}',
    '{"a":"{[,:]}\\"x\\\\","b":"\\u0041\\/","c":"  two  spaces  "}',
    ' [ 1 , [ true , null ] , { "k" : -0 } ] ',
    '"only a string"',
    '42',
  ]) {
    assert.equal(tight(readableBody(body, JSON_TYPE)), tight(body), body)
  }
})

test('guard: what is not JSON, or not sent as JSON, is shown as it is', () => {
  for (const [body, type] of [
    ['{"a":1,', JSON_TYPE],
    ['{"a":1} and more', JSON_TYPE],
    ['{"a":1}', 'text/plain; charset=utf-8'],
    ['a=1&b=%7B%7D', 'application/x-www-form-urlencoded'],
    ['two\n\nlines\tand a tab\r\n', undefined],
    ['', JSON_TYPE],
  ] as const) {
    assert.equal(readableBody(body, type), body)
  }
})

test('guard: what would be unseen or would reorder the text is written out', () => {
  const unseen = ['\u0000', '\u001b', '\u007f', '\u009b', '\u061c', '\u200b', '\u200e', '\u200f']
  const reordering = [
    '\u202a',
    '\u202e',
    '\u2066',
    '\u2069',
    '\u2028',
    '\u2029',
    '\u2060',
    '\ufeff',
  ]
  for (const char of [...unseen, ...reordering]) {
    const code = `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`
    assert.equal(readableBody(`pay ${char}100`, undefined), `pay ${code}100`, code)
    assert.ok(readableBody(`{"a":"${char}"}`, JSON_TYPE).includes(`"${code}"`), code)
  }
  // What a language or an emoji needs stays.
  for (const text of ['می\u200cشود', '👨\u200d👩\u200d👧', 'שלום', 'é ü 漢字']) {
    assert.equal(readableBody(text, undefined), text)
  }
})

test('guard: the whole body is there, however long or deep - and no larger than it must be', () => {
  const long = JSON.stringify({ text: `${'word '.repeat(20_000)}THE-END` })
  assert.ok(readableBody(long, JSON_TYPE).includes('THE-END'))
  const deep = `${'['.repeat(5000)}1${']'.repeat(5000)}`
  const shown = readableBody(deep, JSON_TYPE)
  assert.equal(tight(shown), deep)
  assert.ok(shown.includes('\n'), 'laid out')
  assert.ok(shown.length < deep.length * 40, `${shown.length}`)
})

test('the row of a call that writes reads as its method and address', () => {
  const input = {
    url: 'https://api.github.com/repos/anna/notes/issues?x=1',
    method: 'post',
    body: '{"title":"T"}',
  }
  assert.equal(
    toolInputPreview('web_fetch', input),
    'POST api.github.com/repos/anna/notes/issues?x=1',
  )
  // No credentials of an address on the row.
  assert.equal(
    toolInputPreview('web_fetch', { url: 'https://u:p@example.com/a', method: 'DELETE' }),
    'DELETE example.com/a',
  )
  const long = { url: `https://example.com/${'a'.repeat(400)}`, method: 'PUT' }
  assert.equal(toolInputPreview('web_fetch', long).length, 140)
  assert.ok(toolInputPreview('web_fetch', long).endsWith('…'))
})

test('guard: every other call’s row is as it was', () => {
  const url = 'https://api.github.com/x'
  for (const [name, input] of [
    ['web_fetch', { url }],
    ['web_fetch', { url, method: 'GET' }],
    ['web_fetch', { url, method: 'TRACE' }],
    ['web_fetch', { url, method: 1 }],
    ['web_fetch', { url: 'not an address', method: 'POST' }],
    ['web_fetch', { url: 'http://example.com/', method: 'POST' }],
    ['web_fetch', { method: 'POST' }],
    ['web_fetch', 'POST https://example.com/'],
    ['web_fetch', undefined],
    ['web_fetch', null],
    ['send', { url, method: 'POST' }],
  ] as const) {
    assert.equal(toolInputPreview(name, input), previewValue(input), JSON.stringify([name, input]))
  }
})

test('remote: a write question of an agent on a server is answered once - no "Always"', async () => {
  const gw = createScriptedGateway({ script: true })
  const chat = createRemoteAgentController({
    baseUrl: 'https://gateway.test/agent',
    fetch: gw.fetch,
    reconnect: { minMs: 0, maxMs: 5 },
  })
  const until = async (cond: () => boolean): Promise<void> => {
    for (let i = 0; i < 2000 && !cond(); i += 1) await new Promise((r) => setTimeout(r, 2))
    assert.ok(cond(), 'timed out')
  }
  void chat.run('please approve the deletion')
  await until(() => chat.getSnapshot().pendingApprovals.length === 1)
  const siteWrite = {
    method: 'POST',
    url: 'https://api.example.com/x',
    host: 'api.example.com',
    headers: ['Authorization'],
  }
  gw.push(
    'session-1',
    { turn: 1, attempt: 1, seq: 100 },
    {
      type: 'tool.approval-requested',
      id: 'w-1',
      name: 'web_fetch',
      input: {},
      readOnly: false,
      siteWrite,
      runId: 'run-1',
      attempt: 1,
      seq: 100,
    },
  )
  await until(() => chat.getSnapshot().pendingApprovals.length === 2)
  const [other, write] = chat.getSnapshot().pendingApprovals
  assert.deepEqual(write!.siteWrite, { ...siteWrite, once: true })
  assert.equal(other!.siteWrite, undefined)
  chat.dispose()
})
