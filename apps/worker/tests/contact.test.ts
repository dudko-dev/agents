import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test, { mock } from 'node:test'
import {
  CONTACT_KINDS,
  CONTACT_LIMITS,
  CONTACT_PATH,
  CONTACT_PRODUCTS,
  contactSubject,
  createContactHandler,
  encodeHeaderWords,
  firstWords,
  TURNSTILE_ACTION,
  TURNSTILE_TEST_SECRET,
  TURNSTILE_VERIFY_URL,
  type ContactDeps,
  type ContactEnv,
} from '../src/contact.ts'

// The contact form's endpoint (POST /api/contact): a public endpoint that holds a secret and
// sends e-mail - a security boundary. A test per guard, with Turnstile and the e-mail binding
// faked: what was verified, what was sent, and that nothing was when a guard says no.

const SITE = 'https://agent.dudko.dev'
const SECRET = 'real-secret-for-tests'

interface Sent {
  from: string
  to: string
  raw: string
}

interface Rig {
  env: ContactEnv
  sent: Sent[]
  verified: URLSearchParams[]
  limited: string[]
  deps: ContactDeps
  /** What Turnstile answers next. */
  verdict: Record<string, unknown> | 'network-error' | 'http-500'
  /** How many messages the rate limiter still lets through. */
  budget: number
}

const rig = (overrides: Partial<ContactEnv> = {}): Rig => {
  const r: Rig = {
    sent: [],
    verified: [],
    limited: [],
    verdict: { success: true, hostname: 'agent.dudko.dev', action: TURNSTILE_ACTION },
    budget: 100,
    env: {},
    deps: {},
  }
  r.env = {
    TURNSTILE_SECRET: SECRET,
    CONTACT_FROM: 'noreply@dudko.dev',
    CONTACT_TO: 'support@dudko.dev',
    CONTACT_HOSTNAME: 'agent.dudko.dev',
    CONTACT_PLUS_ADDRESSING: 'false',
    CONTACT_EMAIL: {
      send: async (message) => {
        r.sent.push(message as Sent)
      },
    },
    CONTACT_RATE_LIMITER: {
      limit: async ({ key }) => {
        r.limited.push(key)
        r.budget -= 1
        return { success: r.budget >= 0 }
      },
    },
    ...overrides,
  }
  r.deps = {
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      assert.equal(String(input), TURNSTILE_VERIFY_URL)
      assert.equal(init?.method, 'POST')
      r.verified.push(new URLSearchParams(init?.body as URLSearchParams))
      if (r.verdict === 'network-error') throw new TypeError('fetch failed')
      if (r.verdict === 'http-500') return new Response('oops', { status: 500 })
      return Response.json(r.verdict)
    }) as typeof fetch,
    makeMessage: (from, to, raw) => ({ from, to, raw }),
    now: () => Date.UTC(2026, 11, 16, 10, 30, 0),
    messageId: () => 'fixed-id-1',
  }
  return r
}

const FIELDS = {
  name: 'Ann Example',
  email: 'ann@example.com',
  product: 'app-ios',
  kind: 'bug',
  message: 'The app crashes when I open the settings on my iPad, every time since the update.',
  'cf-turnstile-response': 'token-1',
}

const post = (
  body: unknown,
  o: { origin?: string | null; type?: string; headers?: Record<string, string> } = {},
): Request => {
  const headers: Record<string, string> = {
    'content-type': o.type ?? 'application/json',
    'cf-connecting-ip': '203.0.113.7',
    'user-agent': 'Mozilla/5.0 (iPad) TestBrowser/1.0',
    ...o.headers,
  }
  if (o.origin !== null) headers.origin = o.origin ?? SITE
  return new Request(`${SITE}${CONTACT_PATH}`, {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

const call = async (r: Rig, request: Request) => {
  const res = await createContactHandler(r.deps).fetch(request, r.env)
  const json = (await res.json()) as { ok: boolean; error?: string }
  assert.match(res.headers.get('content-type') ?? '', /^application\/json/)
  return { status: res.status, json, res }
}

/** The message's headers (unfolded) and its decoded body. */
const parseMime = (raw: string) => {
  assert.ok(!/(?<!\r)\n/.test(raw), 'a bare LF in the message')
  const [head, body] = raw.split('\r\n\r\n') as [string, string]
  const headers = new Map<string, string[]>()
  for (const line of head.replace(/\r\n /g, ' ').split('\r\n')) {
    const at = line.indexOf(': ')
    const name = line.slice(0, at).toLowerCase()
    headers.set(name, [...(headers.get(name) ?? []), line.slice(at + 2)])
  }
  for (const line of body.trim().split('\r\n')) {
    assert.ok(line.length <= 76, 'a body line over 76 characters')
  }
  const text = Buffer.from(body.replace(/\r\n/g, ''), 'base64').toString('utf8')
  return { headers, text, head }
}

const decodeWords = (value: string): string =>
  value
    .split(' ')
    .map((w) => {
      const m = /^=\?UTF-8\?B\?([A-Za-z0-9+/=]*)\?=$/.exec(w)
      assert.ok(m, `not an encoded word: ${w}`)
      return Buffer.from(m[1]!, 'base64').toString('utf8')
    })
    .join('')

const assertNothingSent = (r: Rig) => assert.deepEqual(r.sent, [])

test('success: one e-mail, a correct MIME message with Reply-To, product tag and headers', async () => {
  const r = rig()
  const { status, json } = await call(r, post(FIELDS))
  assert.equal(status, 200)
  assert.deepEqual(json, { ok: true })
  assert.equal(r.sent.length, 1)
  const { from, to, raw } = r.sent[0]!
  assert.equal(from, 'noreply@dudko.dev')
  assert.equal(to, 'support@dudko.dev')
  const { headers, text } = parseMime(raw)
  assert.deepEqual(headers.get('from'), ['agent.dudko.dev contact form <noreply@dudko.dev>'])
  assert.deepEqual(headers.get('to'), ['<support@dudko.dev>'])
  assert.deepEqual(headers.get('reply-to'), ['<ann@example.com>'])
  assert.deepEqual(headers.get('date'), ['Wed, 16 Dec 2026 10:30:00 +0000'])
  assert.deepEqual(headers.get('message-id'), ['<fixed-id-1@dudko.dev>'])
  assert.deepEqual(headers.get('x-contact-product'), ['app-ios'])
  assert.deepEqual(headers.get('x-contact-kind'), ['bug'])
  assert.deepEqual(headers.get('mime-version'), ['1.0'])
  assert.deepEqual(headers.get('content-type'), ['text/plain; charset=utf-8'])
  assert.deepEqual(headers.get('content-transfer-encoding'), ['base64'])
  const subject = headers.get('subject')![0]!
  assert.equal(
    decodeWords(subject),
    '[agent.dudko.dev][app-ios] Bug: The app crashes when I open the settings…',
  )
  // The product and the kind first, then who wrote, then the message.
  const lines = text.split('\n')
  assert.equal(lines[0], 'Product: AI Agent app on iPhone / iPad (app-ios)')
  assert.equal(lines[1], 'Kind: Bug (bug)')
  assert.ok(text.includes('Name: Ann Example'))
  assert.ok(text.includes('E-mail: ann@example.com'))
  assert.ok(text.includes('User agent: Mozilla/5.0 (iPad) TestBrowser/1.0'))
  assert.ok(text.includes(FIELDS.message))
  // Turnstile was asked with the secret, the token and the visitor's IP.
  assert.equal(r.verified.length, 1)
  assert.equal(r.verified[0]!.get('secret'), SECRET)
  assert.equal(r.verified[0]!.get('response'), 'token-1')
  assert.equal(r.verified[0]!.get('remoteip'), '203.0.113.7')
  assert.deepEqual(r.limited, ['203.0.113.7'])
})

test('a urlencoded form is accepted as JSON is; no kind means no X-Contact-Kind', async () => {
  const r = rig()
  const { kind: _kind, ...rest } = FIELDS
  const body = new URLSearchParams({ ...rest, product: 'vscode', name: '' }).toString()
  const { status } = await call(r, post(body, { type: 'application/x-www-form-urlencoded' }))
  assert.equal(status, 200)
  const { headers, text } = parseMime(r.sent[0]!.raw)
  assert.equal(headers.get('x-contact-kind'), undefined)
  assert.deepEqual(headers.get('x-contact-product'), ['vscode'])
  assert.match(decodeWords(headers.get('subject')![0]!), /^\[agent\.dudko\.dev\]\[vscode\] The app/)
  assert.ok(text.startsWith('Product: VS Code extension (vscode)\nKind: not given\n'))
  assert.ok(text.includes('Name: not given'))
})

test('guard: POST only (405)', async () => {
  const r = rig()
  const res = await createContactHandler(r.deps).fetch(
    new Request(`${SITE}${CONTACT_PATH}`, { headers: { origin: SITE } }),
    r.env,
  )
  assert.equal(res.status, 405)
  assert.equal(res.headers.get('allow'), 'POST')
  assertNothingSent(r)
})

test('guard: another origin, or none, is refused (403) before anything else', async () => {
  for (const origin of ['https://evil.example', 'http://agent.dudko.dev', 'null', null]) {
    const r = rig()
    const { status, json } = await call(r, post(FIELDS, { origin }))
    assert.equal(status, 403, String(origin))
    assert.equal(json.error, 'forbidden_origin')
    assertNothingSent(r)
    assert.deepEqual(r.verified, [])
    assert.deepEqual(r.limited, [], 'not even counted')
  }
})

test('guard: a missing secret, binding or address is 503 "unavailable"', async () => {
  for (const missing of [
    { TURNSTILE_SECRET: undefined },
    { TURNSTILE_SECRET: '' },
    { CONTACT_EMAIL: undefined },
    { CONTACT_RATE_LIMITER: undefined },
    { CONTACT_FROM: undefined },
    { CONTACT_TO: undefined },
    { CONTACT_TO: 'not an address' },
    { CONTACT_HOSTNAME: undefined },
  ] as Partial<ContactEnv>[]) {
    const r = rig(missing)
    const { status, json } = await call(r, post(FIELDS))
    assert.equal(status, 503, JSON.stringify(missing))
    assert.deepEqual(json, { ok: false, error: 'unavailable' })
    assertNothingSent(r)
    assert.deepEqual(r.verified, [])
  }
})

test('guard: the rate limit per IP (429), before the body is read', async () => {
  const r = rig()
  r.budget = 2
  assert.equal((await call(r, post(FIELDS))).status, 200)
  assert.equal((await call(r, post(FIELDS))).status, 200)
  const third = await call(r, post(FIELDS))
  assert.equal(third.status, 429)
  assert.equal(third.json.error, 'rate_limited')
  assert.equal(third.res.headers.get('retry-after'), '60')
  assert.equal(r.sent.length, 2)
  assert.equal(r.verified.length, 2, 'Turnstile is not asked once limited')
  // A limiter that throws refuses too.
  const broken = rig({
    CONTACT_RATE_LIMITER: {
      limit: async () => {
        throw new Error('down')
      },
    },
  })
  assert.equal((await call(broken, post(FIELDS))).status, 429)
  assertNothingSent(broken)
})

test('guard: JSON or a urlencoded form only (415)', async () => {
  for (const type of ['text/plain', 'multipart/form-data; boundary=x', 'application/xml', '']) {
    const r = rig()
    const { status, json } = await call(r, post(FIELDS, { type }))
    assert.equal(status, 415, type)
    assert.equal(json.error, 'unsupported_type')
    assertNothingSent(r)
  }
})

test('guard: the body is bounded before it is parsed (413), declared or streamed', async () => {
  const big = { ...FIELDS, message: 'x'.repeat(CONTACT_LIMITS.requestBytes) }
  const r = rig()
  const declared = await call(r, post(big))
  assert.equal(declared.status, 413)
  assert.equal(declared.json.error, 'too_large')
  // A declared length over the limit is refused before a byte is read (the request as a Worker
  // gets it: a Request made here would compute its own Content-Length).
  let pulled = 0
  const lying = {
    method: 'POST',
    url: `${SITE}${CONTACT_PATH}`,
    headers: new Headers({
      origin: SITE,
      'content-type': 'application/json',
      'content-length': String(CONTACT_LIMITS.requestBytes + 1),
    }),
    body: new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          pulled += 1
          controller.enqueue(new TextEncoder().encode(JSON.stringify(FIELDS)))
          controller.close()
        },
      },
      { highWaterMark: 0 },
    ),
  } as unknown as Request
  const early = await call(r, lying)
  assert.equal(early.status, 413)
  assert.equal(pulled, 0, 'the body was read')
  // A chunked body with no Content-Length: cut off while it is read.
  const chunk = new TextEncoder().encode('x'.repeat(4096))
  let sentChunks = 0
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      sentChunks += 1
      if (sentChunks > 100) controller.close()
      else controller.enqueue(chunk)
    },
  })
  const streamed = await call(
    r,
    new Request(`${SITE}${CONTACT_PATH}`, {
      method: 'POST',
      headers: { origin: SITE, 'content-type': 'application/json' },
      body: stream,
      duplex: 'half',
    } as RequestInit),
  )
  assert.equal(streamed.status, 413)
  assert.ok(sentChunks < 20, `read ${sentChunks} chunks of a body it refused`)
  assertNothingSent(r)
})

test('guard: a body that is not a JSON object is 400', async () => {
  for (const body of ['{', '[]', '"text"', 'null', '42']) {
    const r = rig()
    const { status, json } = await call(r, post(body))
    assert.equal(status, 400, body)
    assert.equal(json.error, 'bad_request')
    assertNothingSent(r)
  }
})

test('guard: a filled honeypot answers success and sends nothing, asks nothing', async () => {
  const r = rig()
  const { status, json } = await call(r, post({ ...FIELDS, website: 'http://spam.example' }))
  assert.equal(status, 200)
  assert.deepEqual(json, { ok: true })
  assertNothingSent(r)
  assert.deepEqual(r.verified, [])
  // An empty honeypot is a person.
  const person = rig()
  assert.equal((await call(person, post({ ...FIELDS, website: '' }))).status, 200)
  assert.equal(person.sent.length, 1)
})

const refused = async (fields: Record<string, unknown>, error: string, why: string) => {
  const r = rig()
  const { status, json } = await call(r, post(fields))
  assert.equal(status, 400, why)
  assert.equal(json.error, error, why)
  assertNothingSent(r)
  assert.deepEqual(r.verified, [], `${why}: Turnstile asked for a refused message`)
}

test('guard: the e-mail - required, its syntax, its length, no CR / LF (header injection)', async () => {
  const bad = [
    undefined,
    '',
    '   ',
    42,
    'ann',
    'ann@',
    '@example.com',
    'ann@example',
    'ann example@example.com',
    'Ann <ann@example.com>',
    'ann@exa_mple.com',
    'ann@example.com\r\nBcc: victim@example.org',
    'ann@example.com\nBcc: victim@example.org',
    'ann@example.com\r',
    'ann\u2028@example.com',
    `${'a'.repeat(250)}@example.com`,
  ]
  for (const email of bad)
    await refused({ ...FIELDS, email }, 'invalid_email', JSON.stringify(email))
  // Spaces around a good address are trimmed, not refused.
  const r = rig()
  assert.equal((await call(r, post({ ...FIELDS, email: '  ann@example.com ' }))).status, 200)
  assert.deepEqual(parseMime(r.sent[0]!.raw).headers.get('reply-to'), ['<ann@example.com>'])
})

test('guard: the name - optional, bounded, no CR / LF or other control characters', async () => {
  for (const name of [
    'Ann\r\nBcc: victim@example.org',
    'Ann\nX',
    'Ann\u0000',
    'Ann\u0085',
    'a'.repeat(CONTACT_LIMITS.name + 1),
    42,
  ])
    await refused({ ...FIELDS, name }, 'invalid_name', JSON.stringify(name))
  for (const name of [undefined, '', 'a'.repeat(CONTACT_LIMITS.name), 'Анна Ü']) {
    const r = rig()
    assert.equal((await call(r, post({ ...FIELDS, name }))).status, 200, String(name))
  }
})

test('guard: the product - required, one of the fixed slugs only', async () => {
  for (const product of [undefined, '', 'app', 'APP-IOS', 'app-ios ', 'toString', '__proto__', 1])
    await refused({ ...FIELDS, product }, 'invalid_product', JSON.stringify(product))
  for (const product of Object.keys(CONTACT_PRODUCTS)) {
    const r = rig()
    assert.equal((await call(r, post({ ...FIELDS, product }))).status, 200, product)
    assert.deepEqual(parseMime(r.sent[0]!.raw).headers.get('x-contact-product'), [product])
  }
})

test('guard: the kind - optional, one of the fixed slugs only', async () => {
  for (const kind of ['Bug', 'spam', 'constructor', 'bug\r\nX-Evil: 1', 3, true])
    await refused({ ...FIELDS, kind }, 'invalid_kind', JSON.stringify(kind))
  for (const kind of [...Object.keys(CONTACT_KINDS), '', undefined, null]) {
    const r = rig()
    assert.equal((await call(r, post({ ...FIELDS, kind }))).status, 200, String(kind))
  }
})

test('guard: the message - required, at most 5000 characters, no control characters', async () => {
  for (const message of [
    undefined,
    '',
    ' \n\t ',
    'x'.repeat(CONTACT_LIMITS.message + 1),
    'hi\u0000there',
    'hi\u001bthere',
    ['hi'],
  ])
    await refused(
      { ...FIELDS, message },
      'invalid_message',
      String(JSON.stringify(message)).slice(0, 40),
    )
  // Line breaks and tabs are text; exactly the limit passes.
  for (const message of ['line one\r\nline two\n\ttabbed', 'x'.repeat(CONTACT_LIMITS.message)]) {
    const r = rig()
    assert.equal((await call(r, post({ ...FIELDS, message }))).status, 200)
  }
})

test('guard: the Turnstile token is required and bounded', async () => {
  const { 'cf-turnstile-response': _t, ...noToken } = FIELDS
  await refused(noToken, 'missing_token', 'none')
  await refused({ ...noToken, 'cf-turnstile-response': '' }, 'missing_token', 'empty')
  await refused(
    { ...noToken, 'cf-turnstile-response': 'x'.repeat(CONTACT_LIMITS.token + 1) },
    'missing_token',
    'long',
  )
})

test('guard: Turnstile - a failure, a wrong hostname, a wrong action, an error: 403, nothing sent', async () => {
  const verdicts: Rig['verdict'][] = [
    { success: false, 'error-codes': ['invalid-input-response'] },
    { success: 'true', hostname: 'agent.dudko.dev', action: TURNSTILE_ACTION },
    { success: true, hostname: 'evil.example', action: TURNSTILE_ACTION },
    { success: true, hostname: 'agent.dudko.dev.evil.example', action: TURNSTILE_ACTION },
    { success: true, action: TURNSTILE_ACTION },
    { success: true, hostname: 'agent.dudko.dev', action: 'login' },
    { success: true, hostname: 'agent.dudko.dev' },
    'network-error',
    'http-500',
  ]
  for (const verdict of verdicts) {
    const r = rig()
    r.verdict = verdict
    const { status, json } = await call(r, post(FIELDS))
    assert.equal(status, 403, JSON.stringify(verdict))
    assert.equal(json.error, 'turnstile_failed')
    assertNothingSent(r)
  }
})

test("guard: the test secret's answers (no action) pass only on its own hostname", async () => {
  // Cloudflare's test secret answers with hostname example.com and no action.
  const test = { success: true, hostname: 'example.com' }
  const local = rig({ TURNSTILE_SECRET: TURNSTILE_TEST_SECRET, CONTACT_HOSTNAME: 'example.com' })
  local.verdict = test
  assert.equal((await call(local, post(FIELDS))).status, 200)
  // Deployed with the test secret by mistake: the hostname check refuses everything.
  const deployed = rig({ TURNSTILE_SECRET: TURNSTILE_TEST_SECRET })
  deployed.verdict = test
  assert.equal((await call(deployed, post(FIELDS))).status, 403)
  // A real secret's answer without an action is refused.
  const real = rig({ CONTACT_HOSTNAME: 'example.com' })
  real.verdict = test
  assert.equal((await call(real, post(FIELDS))).status, 403)
})

test('the binding refusing the message is 502 "send_failed"', async () => {
  const r = rig({
    CONTACT_EMAIL: {
      send: async () => {
        throw new Error('destination address not verified')
      },
    },
  })
  const { status, json } = await call(r, post(FIELDS))
  assert.equal(status, 502)
  assert.deepEqual(json, { ok: false, error: 'send_failed' })
})

test('plus addressing: support+<product>@ when CONTACT_PLUS_ADDRESSING is "true", only then', async () => {
  for (const [flag, to] of [
    ['true', 'support+chrome@dudko.dev'],
    ['false', 'support@dudko.dev'],
    [undefined, 'support@dudko.dev'],
    ['1', 'support@dudko.dev'],
  ] as const) {
    const r = rig({ CONTACT_PLUS_ADDRESSING: flag })
    await call(r, post({ ...FIELDS, product: 'chrome' }))
    assert.equal(r.sent[0]!.to, to, String(flag))
    assert.deepEqual(parseMime(r.sent[0]!.raw).headers.get('to'), [`<${to}>`])
  }
})

test('the Subject: RFC 2047 words of at most 75 characters, any script, no CR / LF from the text', async () => {
  const r = rig()
  const message =
    'Привет! Приложение падает при запуске\r\nSubject: injected\r\n\r\nbody 🙂 '.repeat(3)
  await call(r, post({ ...FIELDS, kind: 'question', message }))
  const { head, headers } = parseMime(r.sent[0]!.raw)
  assert.equal(headers.get('subject')!.length, 1)
  assert.doesNotMatch(head, /injected/)
  const raw = /^Subject: ([\s\S]*?)\r\n(?! )/m.exec(head)![1]!
  for (const word of raw.split(/\r\n /)) assert.ok(word.length <= 75, word)
  assert.equal(
    decodeWords(headers.get('subject')![0]!),
    `[agent.dudko.dev][app-ios] Question: ${firstWords(message)}`,
  )
  assert.doesNotMatch(firstWords(message), /[\r\n]/)
  // The pieces on their own.
  assert.equal(firstWords('one two'), 'one two')
  assert.equal(firstWords('a b c d e f g h i j'), 'a b c d e f g h…')
  assert.equal(firstWords('x'.repeat(100)), `${'x'.repeat(60)}…`)
  assert.equal(
    contactSubject({ product: 'site', kind: undefined, message: 'Hello' }),
    '[agent.dudko.dev][site] Hello',
  )
  assert.equal(
    decodeWords(encodeHeaderWords('ü'.repeat(40)).replace(/\r\n /g, ' ')),
    'ü'.repeat(40),
  )
})

test('the user agent in the body is cut and holds no control character', async () => {
  const r = rig()
  await call(
    r,
    post(FIELDS, { headers: { 'user-agent': `UA\tx${'y'.repeat(CONTACT_LIMITS.userAgent)}` } }),
  )
  const line = parseMime(r.sent[0]!.raw)
    .text.split('\n')
    .find((l) => l.startsWith('User agent:'))!
  assert.equal(line.length, 'User agent: '.length + CONTACT_LIMITS.userAgent)
  assert.doesNotMatch(line, /\t/)
})

test('nothing is logged: not the message, not the address, not the errors', async () => {
  const methods = ['log', 'info', 'warn', 'error', 'debug'] as const
  const spies = methods.map((name) => mock.method(console, name, () => {}))
  try {
    await call(rig(), post({ ...FIELDS, message: 'SECRET-MESSAGE' }))
    await call(rig(), post({ ...FIELDS, email: 'bad\r\n@x' }))
    const failing = rig()
    failing.verdict = 'network-error'
    await call(failing, post(FIELDS))
    await call(
      rig({
        CONTACT_EMAIL: {
          send: async () => {
            throw new Error('SECRET-ERROR')
          },
        },
      }),
      post(FIELDS),
    )
  } finally {
    for (const spy of spies) spy.mock.restore()
  }
  for (const spy of spies) assert.equal(spy.mock.callCount(), 0)
  // And no call to console in the source.
  const source = readFileSync(new URL('../src/contact.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /console\./)
})
