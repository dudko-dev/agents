// The MCP sign-in's loopback redirect (`src/mcp-loopback.ts`): the listener's guards one by one
// over real sockets, and the whole sign-in against a real authorization server
// (`@dudko.dev/test-servers`): the browser is played by `fetch`, following the authorization
// server's redirect to the listener as a browser would.
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { networkInterfaces } from 'node:os'
import test from 'node:test'
import {
  beginMcpOAuth,
  createNodeOAuthProvider,
  finishMcpOAuth,
  MemoryOAuthStore,
  type IOAuthStore,
  type NodeOAuthProvider,
} from '@dudko.dev/agent'
import {
  authorizationErrorOf,
  isStaleClient,
  LOOPBACK_REDIRECT_URL,
  LoopbackTimeoutError,
  loopbackRedirectOf,
  MCP_CLIENT_METADATA_URL,
  openLoopbackRedirect,
  signInWithLoopback,
} from '../src/mcp-loopback.ts'

/** One HTTP request; `refused` when nothing listens. */
const hit = (
  url: string,
  method = 'GET',
): Promise<{ status: number; body: string; headers: Record<string, unknown> } | 'refused'> =>
  new Promise((done, fail) => {
    // The path as written (`/x/../callback` too): `new URL` would normalize it.
    const u = new URL(url)
    const path = url.slice(url.indexOf('/', url.indexOf('//') + 2))
    const req = request(
      { hostname: u.hostname, port: u.port, path, method, agent: false },
      (res) => {
        let body = ''
        res.setEncoding('utf8')
        res.on('data', (c) => (body += c))
        res.on('end', () => done({ status: res.statusCode ?? 0, body, headers: res.headers }))
      },
    )
    req.on('error', (err: NodeJS.ErrnoException) =>
      err.code === 'ECONNREFUSED' ? done('refused') : fail(err),
    )
    req.end()
  })

const statusOf = async (url: string, method = 'GET'): Promise<number | 'refused'> => {
  const r = await hit(url, method)
  return r === 'refused' ? r : r.status
}

const at = (port: number, pathAndQuery: string) => `http://127.0.0.1:${port}${pathAndQuery}`

// ── the listener ──────────────────────────────────────────────────────────

test('guard: the listener binds 127.0.0.1 only, on a port the system picks', async () => {
  await assert.rejects(openLoopbackRedirect({ host: '0.0.0.0' }), /127\.0\.0\.1 only/)
  await assert.rejects(openLoopbackRedirect({ host: 'localhost' }), /127\.0\.0\.1 only/)
  const l = await openLoopbackRedirect()
  try {
    assert.ok(l.port > 0)
    assert.equal(l.redirectUrl, `http://127.0.0.1:${l.port}/callback`)
    l.expect('s1')
    // Another interface of this machine finds nothing listening on that port.
    const others = Object.values(networkInterfaces())
      .flat()
      .filter((i) => i && i.family === 'IPv4' && !i.internal)
    for (const i of others) {
      assert.equal(
        await statusOf(`http://${i!.address}:${l.port}/callback?state=s1`),
        'refused',
        `${i!.address} must not reach the listener`,
      )
    }
    assert.equal(await statusOf(at(l.port, '/callback?state=s1&code=c')), 200)
  } finally {
    await l.close()
  }
})

test('guard: exactly GET /callback with the expected state is taken; anything else is a 400 and the listener waits on', async () => {
  const l = await openLoopbackRedirect()
  try {
    // Before the request was opened: no state to compare with.
    assert.equal(await statusOf(at(l.port, '/callback?state=s1&code=c')), 400)
    l.expect('s1')
    for (const wrong of [
      '/callback',
      '/callback?code=c',
      '/callback?state=s2&code=c',
      '/callback?state=s1&state=s1&code=c',
      '/callback?state=&code=c',
      '/callback/?state=s1&code=c',
      '/callback/x?state=s1&code=c',
      '/Callback?state=s1&code=c',
      '/x/../callback?state=s1&code=c',
      '/callbackx?state=s1&code=c',
      '/?state=s1&code=c',
    ]) {
      assert.equal(await statusOf(at(l.port, wrong)), 400, wrong)
    }
    assert.equal(await statusOf(at(l.port, '/callback?state=s1&code=c'), 'POST'), 400, 'POST')
    const r = await hit(at(l.port, '/callback?state=s1&code=the-code&iss=x'))
    assert.notEqual(r, 'refused')
    assert.equal((await l.answer).get('code'), 'the-code')
  } finally {
    await l.close()
  }
})

test('guard: one answer, then the listener is closed - a second answer finds nothing', async () => {
  const l = await openLoopbackRedirect()
  l.expect('s1')
  assert.equal(await statusOf(at(l.port, '/callback?state=s1&code=c1')), 200)
  assert.equal((await l.answer).get('code'), 'c1')
  assert.equal(await statusOf(at(l.port, '/callback?state=s1&code=c2')), 'refused')
})

test('guard: the timeout fails the answer and closes the listener', async () => {
  const l = await openLoopbackRedirect({ timeoutMs: 50 })
  l.expect('s1')
  await assert.rejects(l.answer, LoopbackTimeoutError)
  assert.equal(await statusOf(at(l.port, '/callback?state=s1&code=c')), 'refused')
})

test('guard: the page is a fixed one - nothing of the query is written into it', async () => {
  const l = await openLoopbackRedirect()
  try {
    l.expect('s1')
    const evil = encodeURIComponent('<script>alert(1)</script>')
    const bad = await hit(at(l.port, `/callback?state=nope&error_description=${evil}`))
    assert.notEqual(bad, 'refused')
    if (bad !== 'refused') assert.doesNotMatch(bad.body, /script|alert|nope/)
    const r = await hit(
      at(l.port, `/callback?state=s1&code=${evil}&error=${evil}&error_description=${evil}`),
    )
    assert.notEqual(r, 'refused')
    if (r === 'refused') return
    assert.equal(r.status, 200)
    assert.match(String(r.headers['content-type']), /^text\/html/)
    assert.equal(r.headers['cache-control'], 'no-store')
    assert.equal(
      r.headers['content-security-policy'],
      "default-src 'none'; style-src 'unsafe-inline'",
    )
    assert.doesNotMatch(r.body, /<script|alert|s1/)
    assert.match(r.body, /close this tab/)
  } finally {
    await l.close()
  }
})

test('close() gives the sign-in up: the answer fails and the port is free', async () => {
  const l = await openLoopbackRedirect()
  l.expect('s1')
  await l.close()
  await assert.rejects(l.answer, /given up/)
  assert.equal(await statusOf(at(l.port, '/callback?state=s1&code=c')), 'refused')
})

// ── the helpers ───────────────────────────────────────────────────────────

test('loopbackRedirectOf: a forwarded loopback address said as 127.0.0.1; anything else is no loopback redirect', () => {
  assert.equal(
    loopbackRedirectOf('http://localhost:5123/callback'),
    'http://127.0.0.1:5123/callback',
  )
  assert.equal(
    loopbackRedirectOf('http://127.0.0.1:40000/callback'),
    'http://127.0.0.1:40000/callback',
  )
  for (const no of [
    'https://abc-40000.app.github.dev/callback',
    'https://127.0.0.1:40000/callback',
    'http://10.0.0.2:40000/callback',
    'http://[::1]:40000/callback',
    'http://127.0.0.1/callback',
    'http://127.0.0.1:40000/other',
    'http://u:p@127.0.0.1:40000/callback',
    'http://127.0.0.1:40000/callback?x=1',
    'vscode://dudko-dev.dudko-agent/mcp-oauth',
    'not a url',
  ]) {
    assert.equal(loopbackRedirectOf(no), undefined, no)
  }
})

test('isStaleClient: a dynamic registration for another redirect; a document client never', () => {
  assert.equal(
    isStaleClient(
      { client_id: 'dcr-1', redirect_uris: ['vscode://dudko-dev.dudko-agent/mcp-oauth'] },
      LOOPBACK_REDIRECT_URL,
    ),
    true,
  )
  assert.equal(
    isStaleClient(
      { client_id: 'dcr-1', redirect_uris: [LOOPBACK_REDIRECT_URL] },
      LOOPBACK_REDIRECT_URL,
    ),
    false,
  )
  assert.equal(isStaleClient({ client_id: MCP_CLIENT_METADATA_URL }, LOOPBACK_REDIRECT_URL), false)
  assert.equal(isStaleClient(undefined, LOOPBACK_REDIRECT_URL), false)
})

test('authorizationErrorOf: the error code as plain words, capped', () => {
  assert.equal(authorizationErrorOf(new URLSearchParams('code=x')), undefined)
  assert.equal(authorizationErrorOf(new URLSearchParams('error=access_denied')), 'access_denied')
  assert.equal(
    authorizationErrorOf(new URLSearchParams(`error=${encodeURIComponent('<b>x</b>')}`)),
    'bxb',
  )
  assert.equal(authorizationErrorOf(new URLSearchParams('error=%00')), 'error')
  assert.equal(authorizationErrorOf(new URLSearchParams(`error=${'a'.repeat(99)}`))!.length, 40)
})

// ── the sign-in against a real authorization server ───────────────────────

// The test servers are TypeScript sources written without this project's
// `exactOptionalPropertyTypes`: imported by a name the typecheck does not follow, typed here by
// what these tests use.
interface ILocalMcp {
  url: string
  registrations(): number
  grants(): string[]
  tokenRequests(): { params: Record<string, string>; error?: string }[]
  close(): Promise<void>
}
const TEST_SERVERS: string = '@dudko.dev/test-servers'
const { startLocalMcp } = (await import(TEST_SERVERS)) as {
  startLocalMcp(opts: {
    requireAuth: boolean
    clientIdMetadataDocument?: boolean
  }): Promise<ILocalMcp>
}

const withMcp = async (
  opts: { cimd?: boolean },
  body: (mcp: ILocalMcp) => Promise<void>,
): Promise<void> => {
  const mcp = await startLocalMcp({
    requireAuth: true,
    clientIdMetadataDocument: opts.cimd === true,
  })
  try {
    await body(mcp)
  } finally {
    await mcp.close()
  }
}

/** The extension's provider for a sign-in (the same options as `vscode-mcp.ts`'s). */
const providerOf =
  (mcp: ILocalMcp, store: IOAuthStore) =>
  (redirectUrl: string): NodeOAuthProvider =>
    createNodeOAuthProvider({
      serverUrl: mcp.url,
      redirectUrl,
      clientMetadata: { redirect_uris: [LOOPBACK_REDIRECT_URL] },
      clientMetadataUrl: MCP_CLIENT_METADATA_URL,
      store,
      onAuthorizationUrl: () => {},
    })

/** The browser: open the page, follow the authorization server's redirect to the listener. */
const browser = (seen: URL[]) => async (url: URL) => {
  seen.push(url)
  const r = await fetch(url, { redirect: 'manual' })
  const back = r.headers.get('location')
  assert.ok(back, `the authorization server answered ${r.status}`)
  const page = await fetch(back)
  assert.equal(page.status, 200)
  return true
}

const flow = (mcp: ILocalMcp, store: IOAuthStore, seen: URL[]) => ({
  provider: providerOf(mcp, store),
  begin: (p: NodeOAuthProvider) => beginMcpOAuth(p),
  finish: (p: NodeOAuthProvider, cb: { code: string; state?: string; iss?: string }) =>
    finishMcpOAuth(p, cb),
  stale: async (p: NodeOAuthProvider) =>
    (await p.registrationKind()) === 'dcr' &&
    isStaleClient(await p.clientInformation(), LOOPBACK_REDIRECT_URL),
  forget: async (p: NodeOAuthProvider) => {
    await p.invalidateCredentials('client')
    await p.invalidateCredentials('tokens')
  },
  open: browser(seen),
  timeoutMs: 15_000,
})

test("sign-in: registered without a port, sent back to this sign-in's port, PKCE (S256) and the state as ever", async () => {
  await withMcp({}, async (mcp) => {
    const store = new MemoryOAuthStore()
    const seen: URL[] = []
    assert.equal(await signInWithLoopback(flow(mcp, store, seen)), 'authorized')
    const url = seen[0]!
    const redirect = url.searchParams.get('redirect_uri')!
    assert.match(redirect, /^http:\/\/127\.0\.0\.1:\d+\/callback$/)
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256')
    assert.ok(url.searchParams.get('code_challenge'))
    assert.ok(url.searchParams.get('state'))
    // The registration names the redirect without a port.
    const p = providerOf(mcp, store)(LOOPBACK_REDIRECT_URL)
    assert.deepEqual(
      ((await p.clientInformation()) as { redirect_uris?: string[] }).redirect_uris,
      [LOOPBACK_REDIRECT_URL],
    )
    // The code was exchanged for this redirect, with the verifier.
    const exchange = mcp.tokenRequests().find((r) => r.params.grant_type === 'authorization_code')!
    assert.equal(exchange.params.redirect_uri, redirect)
    assert.ok(exchange.params.code_verifier)
    assert.equal(exchange.error, undefined)
    assert.equal(await p.isAuthorized(), true)
    // The listener is gone.
    assert.equal(await statusOf(redirect), 'refused')
  })
})

test('sign-in: a dynamic registration made for an older vscode:// redirect is registered again', async () => {
  await withMcp({}, async (mcp) => {
    const store = new MemoryOAuthStore()
    const old = providerOf(mcp, store)(LOOPBACK_REDIRECT_URL)
    await old.saveClientInformation({
      client_id: 'dcr-old',
      redirect_uris: ['vscode://dudko-dev.dudko-agent/mcp-oauth'],
    } as never)
    const seen: URL[] = []
    assert.equal(await signInWithLoopback(flow(mcp, store, seen)), 'authorized')
    assert.equal(seen.length, 1)
    assert.notEqual(seen[0]!.searchParams.get('client_id'), 'dcr-old')
    assert.equal(mcp.registrations(), 1)
  })
})

test("sign-in: with CIMD the client is the document and the redirect this sign-in's loopback port", async () => {
  await withMcp({ cimd: true }, async (mcp) => {
    const store = new MemoryOAuthStore()
    const seen: URL[] = []
    const f = { ...flow(mcp, store, seen), open: async (u: URL) => (seen.push(u), false) }
    assert.equal(await signInWithLoopback(f), 'declined')
    assert.equal(seen[0]!.searchParams.get('client_id'), MCP_CLIENT_METADATA_URL)
    assert.match(
      seen[0]!.searchParams.get('redirect_uri')!,
      /^http:\/\/127\.0\.0\.1:\d+\/callback$/,
    )
    assert.equal(mcp.registrations(), 0)
  })
})

test('sign-in: an error answer (with the right state) fails the sign-in and exchanges nothing', async () => {
  await withMcp({}, async (mcp) => {
    const store = new MemoryOAuthStore()
    const f = {
      ...flow(mcp, store, []),
      open: async (u: URL) => {
        const back = new URL(u.searchParams.get('redirect_uri')!)
        back.searchParams.set('state', u.searchParams.get('state')!)
        back.searchParams.set('error', 'access_denied')
        void fetch(back)
        return true
      },
    }
    await assert.rejects(signInWithLoopback(f), /not completed: access_denied/)
    assert.equal(mcp.grants().includes('authorization_code'), false)
  })
})

test('sign-in: an answer that carries an error is refused even with a code in it', async () => {
  await withMcp({}, async (mcp) => {
    const f = {
      ...flow(mcp, new MemoryOAuthStore(), []),
      open: async (u: URL) => {
        const back = new URL(u.searchParams.get('redirect_uri')!)
        back.searchParams.set('state', u.searchParams.get('state')!)
        back.searchParams.set('code', 'authz-1-0000')
        back.searchParams.set('error', 'server_error')
        void fetch(back)
        return true
      },
    }
    await assert.rejects(signInWithLoopback(f), /not completed: server_error/)
    assert.deepEqual(mcp.tokenRequests(), [])
  })
})

test('sign-in: a browser that cannot reach a loopback address is "unreachable", and the listener closes', async () => {
  await withMcp({}, async (mcp) => {
    let port = 0
    const f = {
      ...flow(mcp, new MemoryOAuthStore(), []),
      externalize: async (u: string) => {
        port = Number(new URL(u).port)
        return 'https://abc-1.app.github.dev/callback'
      },
    }
    assert.equal(await signInWithLoopback(f), 'unreachable')
    assert.equal(await statusOf(at(port, '/callback')), 'refused')
  })
})

test('sign-in: on a remote the forwarded address is the redirect', async () => {
  await withMcp({ cimd: true }, async (mcp) => {
    const seen: URL[] = []
    const f = {
      ...flow(mcp, new MemoryOAuthStore(), seen),
      externalize: async () => 'http://localhost:5999/callback',
      open: async (u: URL) => (seen.push(u), false),
    }
    assert.equal(await signInWithLoopback(f), 'declined')
    assert.equal(seen[0]!.searchParams.get('redirect_uri'), 'http://127.0.0.1:5999/callback')
  })
})

test('sign-in: given up (a new sign-in to the same server) closes the listener', async () => {
  await withMcp({}, async (mcp) => {
    const ctl = new AbortController()
    let redirect = ''
    const f = {
      ...flow(mcp, new MemoryOAuthStore(), []),
      open: async (u: URL) => {
        redirect = u.searchParams.get('redirect_uri')!
        ctl.abort()
        return true
      },
      signal: ctl.signal,
    }
    await assert.rejects(signInWithLoopback(f), /given up/)
    assert.equal(await statusOf(redirect), 'refused')
  })
})
