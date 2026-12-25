// One OAuth token refresh at a time (`src/mcp/refresh.ts`): against an authorization server that
// rotates refresh tokens, two refreshes of one token set sign the user out.
import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import {
  beginMcpOAuth,
  BrowserOAuthProvider,
  connectMcpHttp,
  MemoryOAuthStorage,
  type BrowserOAuthProviderOptions,
} from '../dist/mcp.js'
import { inTab, installFakeLocks, turn } from './helpers/tabs.ts'

const MCP_URL = 'https://mcp.example.test/mcp'
const AS_URL = 'https://as.example.test'

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })

/** An MCP server and an authorization server that accepts each refresh token once. */
const createRotatingServer = () => {
  const state = {
    access: 'access-0',
    refresh: 'refresh-0',
    issued: 0,
    /** Every refresh grant: the token sent, and whether it was taken. */
    grants: [] as string[],
    /** Run on the next refresh grant, before it is judged; `'hang'` never answers it. */
    onRefresh: undefined as undefined | (() => Promise<void> | 'hang'),
  }
  const fetchFn = async (url: string | URL, init: RequestInit = {}): Promise<Response> => {
    const href = String(url)
    if (href.includes('oauth-protected-resource')) {
      return json({ resource: MCP_URL, authorization_servers: [AS_URL] })
    }
    if (href.includes('/.well-known/')) {
      return json({
        issuer: AS_URL,
        authorization_endpoint: `${AS_URL}/authorize`,
        token_endpoint: `${AS_URL}/token`,
        registration_endpoint: `${AS_URL}/register`,
        response_types_supported: ['code'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
      })
    }
    if (href === `${AS_URL}/token`) {
      const sent = new URLSearchParams(String(init.body)).get('refresh_token') ?? ''
      const hook = state.onRefresh
      state.onRefresh = undefined
      const held = hook?.()
      if (held === 'hang') return new Promise<Response>(() => {})
      await held
      if (sent !== state.refresh) {
        state.grants.push(`${sent} refused`)
        // After the winner's answer has been stored.
        await new Promise((r) => setImmediate(r))
        return json({ error: 'invalid_grant' }, 400)
      }
      state.grants.push(`${sent} taken`)
      state.issued += 1
      state.access = `access-${state.issued}`
      state.refresh = `refresh-${state.issued}`
      return json({
        access_token: state.access,
        refresh_token: state.refresh,
        token_type: 'Bearer',
        expires_in: 3600,
      })
    }
    if (init.method === 'GET') return new Response(null, { status: 405 })
    if (new Headers(init.headers).get('authorization') !== `Bearer ${state.access}`) {
      return json({ error: 'unauthorized' }, 401)
    }
    const message = JSON.parse(String(init.body)) as { id?: number; method: string; params: never }
    if (message.id === undefined) return new Response(null, { status: 202 })
    const result =
      message.method === 'initialize'
        ? {
            protocolVersion: (message.params as { protocolVersion: string }).protocolVersion,
            capabilities: { tools: {} },
            serverInfo: { name: 'rotating', version: '1' },
          }
        : message.method === 'tools/list'
          ? { tools: [{ name: 'echo', inputSchema: { type: 'object' } }] }
          : { content: [{ type: 'text', text: 'ok' }] }
    return json({ jsonrpc: '2.0', id: message.id, result })
  }
  return { state, fetchFn }
}

const providerOn = (
  storage: MemoryOAuthStorage,
  extra: Partial<BrowserOAuthProviderOptions> = {},
): BrowserOAuthProvider =>
  new BrowserOAuthProvider({
    serverUrl: MCP_URL,
    redirectUrl: 'https://app.example.test/callback',
    storage,
    ...extra,
  })

/** A storage holding a registered client and the pair `access-0` / `refresh-0`. */
const signedIn = async (expiresIn = 3600): Promise<MemoryOAuthStorage> => {
  const storage = new MemoryOAuthStorage()
  const provider = providerOn(storage)
  await provider.saveClientInformation({ client_id: 'client-1' })
  await provider.saveTokens({
    access_token: 'access-0',
    refresh_token: 'refresh-0',
    token_type: 'Bearer',
    expires_in: expiresIn,
  })
  return storage
}

const connect = (provider: BrowserOAuthProvider, fetch: typeof globalThis.fetch) =>
  connectMcpHttp({ s: { url: MCP_URL, authProvider: provider, fetch } }, { onLog: () => {} })

type Connected = Awaited<ReturnType<typeof connect>>

const call = (mcp: Connected): Promise<unknown> =>
  (mcp.tools.s__echo.execute as (a: unknown, o: unknown) => Promise<unknown>)(
    {},
    { toolCallId: 'c', messages: [] },
  )

test('two tool calls that meet an expired token refresh it once', async () => {
  const server = createRotatingServer()
  const provider = providerOn(await signedIn())
  const mcp = await connect(provider, server.fetchFn)

  server.state.access = 'expired'
  assert.deepEqual(await Promise.all([call(mcp), call(mcp)]), ['ok', 'ok'])

  assert.deepEqual(server.state.grants, ['refresh-0 taken'])
  assert.equal((await provider.tokens())?.refresh_token, 'refresh-1', 'still signed in')
  await mcp.close()
})

test('two connectors on one storage refresh an expired token once', async () => {
  const server = createRotatingServer()
  const storage = await signedIn(1)
  server.state.access = 'expired'

  const both = await Promise.all([
    connect(providerOn(storage), server.fetchFn),
    connect(providerOn(storage), server.fetchFn),
  ])

  assert.deepEqual(
    both.map((c) => c.results[0].connected),
    [true, true],
  )
  assert.deepEqual(server.state.grants, ['refresh-0 taken'])
  assert.equal((await providerOn(storage).tokens())?.refresh_token, 'refresh-1')
  await Promise.all(both.map((c) => c.close()))
})

test('two tabs take turns under a Web Lock', async (t) => {
  const locks = installFakeLocks()
  t.after(locks.hide)
  const server = createRotatingServer()
  const storage = await signedIn(1)
  server.state.access = 'expired'

  const both = await Promise.all(
    ['A', 'B'].map((tab) => inTab(tab, () => connect(providerOn(storage), server.fetchFn))),
  )

  assert.deepEqual(
    both.map((c) => c.results[0].connected),
    [true, true],
  )
  assert.deepEqual(server.state.grants, ['refresh-0 taken'])
  assert.deepEqual(locks.held(), [])
  await Promise.all(both.map((c) => c.close()))
})

test('tabs without Web Locks: the refused one keeps the pair the other saved', async (t) => {
  const locks = installFakeLocks()
  locks.hide()
  t.after(locks.hide)
  const server = createRotatingServer()
  const storage = await signedIn(1)
  server.state.access = 'expired'

  const both = await Promise.all(
    ['A', 'B'].map((tab) => inTab(tab, () => connect(providerOn(storage), server.fetchFn))),
  )

  assert.ok(server.state.grants.includes('refresh-0 refused'), 'the two did meet')
  assert.deepEqual(
    both.map((c) => c.results[0].connected),
    [true, true],
  )
  assert.ok(await providerOn(storage).tokens(), 'still signed in')
  await Promise.all(both.map((c) => c.close()))
})

test('a refused refresh does not delete a pair saved meanwhile by a writer that took no turn', async () => {
  const server = createRotatingServer()
  const storage = await signedIn()
  const provider = providerOn(storage)
  server.state.onRefresh = async () => {
    // Somebody else spent refresh-0 and stored what it got.
    server.state.refresh = 'refresh-other'
    await providerOn(storage).saveTokens({
      access_token: 'access-other',
      refresh_token: 'refresh-other',
      token_type: 'Bearer',
    })
  }

  assert.equal(await beginMcpOAuth(provider, { fetch: server.fetchFn }), 'AUTHORIZED')

  assert.deepEqual(server.state.grants, ['refresh-0 refused', 'refresh-other taken'])
  assert.equal(provider.authorizationUrl, undefined, 'nobody was sent to sign in again')
})

test('an authorization that waits for the person holds no turn', { timeout: 10_000 }, async () => {
  const server = createRotatingServer()
  const storage = await signedIn()
  server.state.refresh = 'revoked'
  const meanwhile: string[] = []
  const waiting = providerOn(storage, {
    // As a popup sign-in would: it returns when the person is done, and the page goes on using
    // the same server in the meantime.
    onRedirect: async () => {
      meanwhile.push(await beginMcpOAuth(providerOn(storage), { fetch: server.fetchFn }))
    },
  })

  assert.equal(await beginMcpOAuth(waiting, { fetch: server.fetchFn }), 'REDIRECT')
  assert.deepEqual(meanwhile, ['REDIRECT'])
})

/** Mocked `setTimeout`, and a `tick` that lets what is queued run first. */
const mockClock = (t: TestContext) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  return async (ms: number): Promise<void> => {
    for (let i = 0; i < 20; i++) await turn()
    t.mock.timers.tick(ms)
  }
}

test('a refresh that never answers gives its turn up', async (t) => {
  const tick = mockClock(t)
  const server = createRotatingServer()
  const storage = await signedIn()
  server.state.onRefresh = () => 'hang'

  const stuck = assert.rejects(
    beginMcpOAuth(providerOn(storage), { fetch: server.fetchFn }),
    /did not finish in 30000 ms/,
  )
  const next = beginMcpOAuth(providerOn(storage), { fetch: server.fetchFn })
  await tick(30_000)

  await stuck
  assert.equal(await next, 'AUTHORIZED')
  assert.deepEqual(server.state.grants, ['refresh-0 taken'])
})

test('a tab does not wait for another tab’s lock for ever, nor refresh without it', async (t) => {
  const locks = installFakeLocks()
  t.after(locks.hide)
  const server = createRotatingServer()
  const storage = await signedIn()
  const name = `@dudko.dev/agent-web/oauth:${encodeURIComponent(`mcp-oauth:${MCP_URL}`)}`
  void locks.request(name, {}, () => new Promise(() => {}))
  const tick = mockClock(t)

  const refused = assert.rejects(
    beginMcpOAuth(providerOn(storage), { fetch: server.fetchFn }),
    /another tab did not finish its token refresh/,
  )
  for (let i = 0; i < 100 && locks.waiting(name) === 0; i++) await turn()
  assert.equal(locks.waiting(name), 1)
  await tick(30_000)

  await refused
  assert.deepEqual(server.state.grants, [])
  assert.ok(await providerOn(storage).tokens(), 'still signed in')
})
