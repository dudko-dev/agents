// egress.ts (security boundary): a visitor never gets an internal error's text.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cleanFrame, cleanResponse, GENERIC_ERROR, scrubErrors } from '../src/egress.ts'

const SECRET = 'AnthropicError 401 at 10.0.0.7: invalid x-api-key sk-ant-123'

test('guard: a 5xx body is replaced; CORS and Retry-After kept', async () => {
  const res = await cleanResponse(
    new Response(JSON.stringify({ error: { code: 'misconfigured', message: SECRET } }), {
      status: 503,
      headers: {
        'content-type': 'application/json',
        'access-control-allow-origin': 'https://agent.dudko.dev',
        'access-control-allow-credentials': 'true',
        'retry-after': '2',
        'x-internal': 'yes',
      },
    }),
  )
  assert.equal(res.status, 503)
  const text = await res.text()
  assert.doesNotMatch(text, /sk-ant|10\.0\.0\.7|misconfigured/)
  assert.match(text, new RegExp(GENERIC_ERROR.replace('.', '\\.')))
  assert.equal(res.headers.get('access-control-allow-origin'), 'https://agent.dudko.dev')
  assert.equal(res.headers.get('retry-after'), '2')
  assert.equal(res.headers.get('x-internal'), null)
  const plain500 = await cleanResponse(new Response(SECRET, { status: 502 }))
  assert.equal(plain500.status, 500)
  assert.doesNotMatch(await plain500.text(), /sk-ant/)
})

test("guard: a session state's errors are the fixed text; a flag stays a flag", () => {
  const out = scrubErrors({
    turns: [
      { status: 'failed', error: SECRET },
      { status: 'completed', text: 'fine' },
    ],
    event: { type: 'error', error: { name: 'APICallError', message: SECRET } },
    step: { error: true },
  }) as { turns: unknown[]; step: { error: unknown } }
  assert.doesNotMatch(JSON.stringify(out), /sk-ant/)
  assert.deepEqual(out.turns[0], { status: 'failed', error: GENERIC_ERROR })
  assert.deepEqual(out.turns[1], { status: 'completed', text: 'fine' })
  assert.equal(out.step.error, true)
})

test('guard: an event stream - errors cleaned frame by frame, log events dropped, ids kept', async () => {
  const frames = [
    'retry: 2000',
    `id: 1:1:1\ndata: {"cursor":"1:1:1","turn":1,"event":{"type":"run.start","goal":"hi"}}`,
    `id: 1:1:2\ndata: {"cursor":"1:1:2","turn":1,"event":{"type":"log","level":"warn","message":"${SECRET}"}}`,
    `id: 1:1:3\ndata: {"cursor":"1:1:3","turn":1,"event":{"type":"error","phase":"run","error":{"name":"E","message":"${SECRET}"}}}`,
    `id: 1:1:4\ndata: {"cursor":"1:1:4","turn":1,"event":{"type":"turn.ended","status":"failed","error":"${SECRET}"}}`,
    ': keep-alive',
  ]
  const text = `${frames.join('\n\n')}\n\n`
  const bytes = new TextEncoder().encode(text)
  // Delivered in awkward pieces: a frame split across chunks.
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      for (let i = 0; i < bytes.length; i += 7) c.enqueue(bytes.slice(i, i + 7))
      c.close()
    },
  })
  const res = await cleanResponse(
    new Response(body, { headers: { 'content-type': 'text/event-stream; charset=utf-8' } }),
  )
  const out = await res.text()
  assert.doesNotMatch(out, /sk-ant|10\.0\.0\.7/)
  assert.doesNotMatch(out, /"type":"log"/)
  assert.match(out, /id: 1:1:1\n/)
  assert.match(out, /id: 1:1:3\ndata: .*"message":"Something went wrong/)
  assert.match(out, /"type":"turn\.ended","status":"failed","error":"Something went wrong/)
  assert.match(out, /^retry: 2000\n\n/)
  assert.match(out, /: keep-alive\n\n$/)
})

test('a frame that is not JSON is dropped; one without data is passed', () => {
  assert.equal(cleanFrame('id: 1\ndata: {broken'), undefined)
  assert.equal(cleanFrame(': comment'), ': comment')
})

test('4xx and other answers pass as they are', async () => {
  const r = await cleanResponse(
    Response.json(
      { error: { code: 'rate_limited', message: 'too many messages: try again later' } },
      { status: 429 },
    ),
  )
  assert.equal(r.status, 429)
  assert.match(await r.text(), /too many messages/)
})
