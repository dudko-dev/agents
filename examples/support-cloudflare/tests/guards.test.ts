// guards.ts: text only (security boundary) - every refusal a test.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { HttpError } from 'swarm-shared'
import { BODY_MAX_BYTES, checkWrite, CONTEXT_VALUE_MAX, writeRouteOf } from '../src/guards.ts'

const req = (body: string, type = 'application/json', path = '/sessions') =>
  new Request(`https://support.example${path}`, {
    method: 'POST',
    headers: { 'content-type': type, origin: 'https://agent.dudko.dev' },
    body,
  })

const refused = async (p: Promise<unknown>, status: number, code?: string): Promise<void> => {
  await assert.rejects(p, (err: unknown) => {
    assert.ok(err instanceof HttpError, String(err))
    assert.equal(err.status, status)
    if (code) assert.equal(err.code, code)
    return true
  })
}

test('the write routes: POST /sessions and /sessions/:id/messages only', () => {
  assert.equal(writeRouteOf('POST', '/sessions'), 'create')
  assert.equal(writeRouteOf('POST', '/sessions/abc/messages'), 'message')
  assert.equal(writeRouteOf('GET', '/sessions'), undefined)
  assert.equal(writeRouteOf('POST', '/sessions/abc/answers/x'), undefined)
  assert.equal(writeRouteOf('POST', '/sessions/abc/stop'), undefined)
})

test('a text message passes, as the same text', async () => {
  const body = '{"message":"How do I install @dudko.dev/agent?","id":"m1"}'
  const r = await checkWrite(req(body), 'create', 2000)
  assert.equal(await r.text(), body)
  assert.equal(r.headers.get('origin'), 'https://agent.dudko.dev')
  const m = await checkWrite(
    req('{"text":"and the element?"}', 'application/json; charset=utf-8', '/sessions/s/messages'),
    'message',
    2000,
  )
  assert.equal(await m.text(), '{"text":"and the element?"}')
  // A create with no message (the session first) is a text create too.
  assert.equal(await (await checkWrite(req('{}'), 'create', 2000)).text(), '{}')
})

test('guard: not JSON is refused (a form, a file upload, plain text)', async () => {
  await refused(
    checkWrite(req('message=hi', 'application/x-www-form-urlencoded'), 'create', 2000),
    415,
    'text_only',
  )
  await refused(
    checkWrite(req('--b\r\n', 'multipart/form-data; boundary=b'), 'create', 2000),
    415,
    'text_only',
  )
  await refused(checkWrite(req('hi', 'text/plain'), 'create', 2000), 415)
  await refused(checkWrite(req('\x89PNG', 'image/png'), 'create', 2000), 415)
})

test('guard: an attachment, file, image or any other field is refused', async () => {
  for (const extra of [
    '"attachments":[{"name":"a.png"}]',
    '"files":[]',
    '"images":["x"]',
    '"content":[{"type":"image"}]',
    '"parts":[]',
    '"answers":{}',
  ]) {
    await refused(checkWrite(req(`{"message":"hi",${extra}}`), 'create', 2000), 415, 'text_only')
  }
  // The other route's field is another field too.
  await refused(
    checkWrite(
      req('{"text":"hi","message":"x"}', 'application/json', '/sessions/s/messages'),
      'message',
      2000,
    ),
    415,
  )
  // A message that is not a string (an object of parts) is not text.
  await refused(checkWrite(req('{"message":{"type":"image","data":"x"}}'), 'create', 2000), 415)
  await refused(checkWrite(req('{"message":["a"]}'), 'create', 2000), 415)
})

test('guard: a data: URL or a long base64 run in the text is a file, refused', async () => {
  for (const text of [
    'look: data:image/png;base64,iVBORw0KGgo=',
    'DATA:text/html,<b>x</b>',
    'data:;base64,AAAA',
    'data:,hello',
    `blob ${'QUJD'.repeat(80)}`,
  ]) {
    await refused(
      checkWrite(req(JSON.stringify({ message: text })), 'create', 2000),
      415,
      'text_only',
    )
  }
  // Words that merely say "data:" are words.
  await checkWrite(req(JSON.stringify({ message: 'my data: a list, and more' })), 'create', 2000)
  await checkWrite(
    req(
      JSON.stringify({
        message: 'sha256: e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      }),
    ),
    'create',
    2000,
  )
})

test('guard: over the message limit is 413; over the body limit 413 without reading on', async () => {
  await refused(
    checkWrite(req(JSON.stringify({ message: 'x '.repeat(1000) + 'y' })), 'create', 2000),
    413,
    'message_too_long',
  )
  await checkWrite(req(JSON.stringify({ message: 'x '.repeat(1000) })), 'create', 2000)
  // A declared length over the cap: refused before the body is read.
  const big = new Request('https://support.example/sessions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'content-length': String(BODY_MAX_BYTES + 1) },
    body: '{}',
  })
  await refused(checkWrite(big, 'create', 2000), 413, 'too_large')
  // A body that says nothing of its length and is longer: cut off while read.
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(new TextEncoder().encode(`{"message":"${'a'.repeat(BODY_MAX_BYTES)}"}`))
      c.close()
    },
  })
  const chunked = new Request('https://support.example/sessions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: stream,
    duplex: 'half',
  } as RequestInit)
  await refused(checkWrite(chunked, 'create', 100_000), 413, 'too_large')
})

test('guard: bad JSON, not an object, control characters, invalid UTF-8 are 400', async () => {
  await refused(checkWrite(req('{"message":'), 'create', 2000), 400)
  await refused(checkWrite(req('["hi"]'), 'create', 2000), 400)
  await refused(checkWrite(req('null'), 'create', 2000), 400)
  await refused(checkWrite(req('{"message":"a\\u0000b"}'), 'create', 2000), 400, 'invalid_message')
  await refused(checkWrite(req('{"message":"a\\u001bb"}'), 'create', 2000), 400)
  await refused(checkWrite(req('{"message":"hi","id":5}'), 'create', 2000), 400, 'invalid_id')
  await refused(
    checkWrite(req('{}', 'application/json', '/sessions/s/messages'), 'message', 2000),
    400,
  )
  const bad = new Request('https://support.example/sessions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: new Uint8Array([0x7b, 0xff, 0x7d]),
  })
  await refused(checkWrite(bad, 'create', 2000), 400)
  // Tabs and new lines are text.
  await checkWrite(req(JSON.stringify({ message: 'a\tb\nc\r\nd' })), 'create', 2000)
})

test('guard: a page context passes only as { path, title } of short strings', async () => {
  const ok = await checkWrite(
    req('{"message":"hi","context":{"path":"/docs/browser/providers/","title":"Providers"}}'),
    'create',
    2000,
  )
  assert.ok(ok instanceof Request)
  for (const context of [
    '{"selection":"x"}',
    '{"path":{"a":1}}',
    '{"path":3}',
    '"/docs/"',
    '["/docs/"]',
    `{"title":"${'t'.repeat(CONTEXT_VALUE_MAX + 1)}"}`,
  ]) {
    await refused(
      checkWrite(req(`{"message":"hi","context":${context}}`), 'create', 2000),
      415,
      'text_only',
    )
  }
  await refused(
    checkWrite(req('{"message":"hi","context":{"title":"a\\u0007b"}}'), 'create', 2000),
    400,
  )
})

test('guard: a message that asks to steer the running turn is refused (it would pass the classifier by)', async () => {
  await refused(
    checkWrite(
      req('{"text":"hi","steer":true}', 'application/json', '/sessions/s/messages'),
      'message',
      2000,
    ),
    415,
    'text_only',
  )
  await refused(checkWrite(req('{"message":"hi","steer":true}'), 'create', 2000), 415, 'text_only')
})

test("guard: a visitor's thinking level is taken off - create, message - and the rest handed on", async () => {
  const c = await checkWrite(req('{"message":"hi","id":"m1","thinking":"max"}'), 'create', 2000)
  assert.deepEqual(JSON.parse(await c.text()), { message: 'hi', id: 'm1' })
  const m = await checkWrite(
    req('{"text":"hi","thinking":"high"}', 'application/json', '/sessions/s/messages'),
    'message',
    2000,
  )
  assert.deepEqual(JSON.parse(await m.text()), { text: 'hi' })
  // Any value, valid or not, goes the same way: nothing of it reaches the gateway.
  const odd = await checkWrite(req('{"thinking":{"level":"max"}}'), 'create', 2000)
  assert.deepEqual(JSON.parse(await odd.text()), {})
  // A steer with a level is still refused, for the steer.
  await refused(
    checkWrite(
      req(
        '{"text":"hi","steer":true,"thinking":"max"}',
        'application/json',
        '/sessions/s/messages',
      ),
      'message',
      2000,
    ),
    415,
    'text_only',
  )
})

test('guard: the Worker hands the swarm steer: false (the gateway refuses it too, behind this check)', () => {
  // index.ts needs the Worker's bindings to load: its options are pinned in its source (as
  // page-context.test.ts pins the context's); swarm-cloudflare's tests/worker.test.ts drives the
  // option itself.
  const index = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8')
  assert.match(index, /^  steer: false,$/m)
})
