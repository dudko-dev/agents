// What reaches Workers Logs (src/redact.ts): every log line of the Worker goes through
// `safeLogger` - text from outside (an error, a reason, the core's own messages) redacted and
// clipped, ids and numbers kept.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ILogger } from 'swarm-shared'
import { LOG_TEXT_MAX_CHARS, redact, safeLogger } from '../src/redact.ts'

const sink = () => {
  const lines: { message: string; fields?: Record<string, unknown> }[] = []
  const put = (message: string, fields?: Record<string, unknown>) => lines.push({ message, fields })
  const log: ILogger = { debug: put, info: put, warn: put, error: put }
  return { lines, log }
}

test('credentials are redacted wherever they appear', () => {
  const cases: [string, RegExp][] = [
    ['401: Authorization: Bearer abcdef0123456789xyz was refused', /Bearer abcdef/],
    ['Incorrect API key provided: sk-proj-AbCdEf0123456789', /sk-proj-AbCdEf/],
    ['key AIzaSyA0123456789abcdefghijklmnop rejected', /AIzaSyA0123/],
    ['token ghp_0123456789abcdefghijABCD', /ghp_0123/],
    ['{"headers":{"authorization":"tok-123456"},"api_key":"verysecret"}', /tok-123456|verysecret/],
    ['url?access_token=abc123def456&x=1', /abc123def456/],
    ['jwt eyJhbGciOiJIUzI1NiJ9abcdefgh.eyJzdWIiOiIxIn0abc.sIgNaTuRe123', /eyJzdWIi/],
  ]
  for (const [text, leak] of cases) {
    assert.doesNotMatch(redact(text), leak, text)
  }
})

test('a log line: the message and text fields redacted and clipped, ids kept as they are', () => {
  const { lines, log } = sink()
  const safe = safeLogger(log)
  const id = `sub-${'a1'.repeat(20)}`
  const long = `the model said: ${'x'.repeat(5000)}`
  safe.warn('turn failed: Bearer abcdefghijklmnop0123', {
    id,
    runId: 'run-0123456789abcdef0123456789abcdef',
    attempts: 3,
    error: `${long} sk-abcdefghijklmnop`,
  })
  const [line] = lines
  assert.doesNotMatch(line!.message, /abcdefghijklmnop0123/)
  assert.equal(line!.fields!.id, id, 'an id is not a secret')
  assert.equal(line!.fields!.runId, 'run-0123456789abcdef0123456789abcdef')
  assert.equal(line!.fields!.attempts, 3)
  const error = String(line!.fields!.error)
  assert.ok(error.length <= LOG_TEXT_MAX_CHARS, 'clipped')
  assert.ok(error.startsWith('the model said: '))
  // Redacted before it is clipped: a key cut in half would still be half a key.
  safe.error('x', { error: `${'y'.repeat(LOG_TEXT_MAX_CHARS - 12)} sk-abcdefghijklmnop` })
  assert.doesNotMatch(String(lines[1]!.fields!.error), /sk-abcdef/)
})
