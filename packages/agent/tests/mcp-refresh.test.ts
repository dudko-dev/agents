// One OAuth token refresh at a time (`src/mcp-refresh.ts`): against an authorization server that
// rotates refresh tokens, two refreshes of one token set lose the authorization.
import type { FetchLike } from '@modelcontextprotocol/client'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test, { type TestContext } from 'node:test'
import {
  beginMcpOAuth,
  createNodeOAuthProvider,
  FileOAuthStore,
  MemoryOAuthStore,
  type INodeOAuthProviderOptions,
  type IOAuthStore,
} from '../src/mcp-oauth.ts'
import { connectMcpServers, type IConnectedMcp } from '../src/mcp.ts'

const MCP_URL = 'https://mcp.example.test/mcp'
const AS_URL = 'https://as.example.test'

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const turn = (): Promise<void> => new Promise((r) => setImmediate(r))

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

const providerOn = (store: IOAuthStore, extra: Partial<INodeOAuthProviderOptions> = {}) =>
  createNodeOAuthProvider({
    serverUrl: MCP_URL,
    redirectUrl: 'http://127.0.0.1:8765/callback',
    store,
    ...extra,
  })

/** A store holding a registered client and the pair `access-0` / `refresh-0`. */
const signedIn = async <S extends IOAuthStore>(store: S, expiresIn = 3600): Promise<S> => {
  const provider = providerOn(store)
  await provider.saveClientInformation({ client_id: 'client-1' })
  await provider.saveTokens({
    access_token: 'access-0',
    refresh_token: 'refresh-0',
    token_type: 'Bearer',
    expires_in: expiresIn,
  })
  return store
}

const tokenFile = async (t: TestContext): Promise<string> => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'mcp-refresh-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return path.join(dir, 'oauth.json')
}

const connect = (store: IOAuthStore, fetch: FetchLike) =>
  connectMcpServers(
    { s: { url: MCP_URL, authProvider: providerOn(store), fetch } },
    () => {},
    'agent-test',
  )

const call = (mcp: IConnectedMcp): Promise<unknown> =>
  (mcp.tools.s__echo.execute as (a: unknown, o: unknown) => Promise<unknown>)({}, {})

test('two tool calls that meet an expired token refresh it once', async () => {
  const server = createRotatingServer()
  const store = await signedIn(new MemoryOAuthStore())
  const mcp = await connect(store, server.fetchFn)

  server.state.access = 'expired'
  await Promise.all([call(mcp), call(mcp)])

  assert.deepEqual(server.state.grants, ['refresh-0 taken'])
  assert.equal((await providerOn(store).tokens())?.refresh_token, 'refresh-1', 'still authorized')
  await mcp.close()
})

test('two connectors on one token file refresh an expired token once', async (t) => {
  const file = await tokenFile(t)
  const server = createRotatingServer()
  await signedIn(new FileOAuthStore(file), 1)
  server.state.access = 'expired'

  // A store each, as two providers made with the default store have.
  const both = await Promise.all([
    connect(new FileOAuthStore(file), server.fetchFn),
    connect(new FileOAuthStore(file), server.fetchFn),
  ])

  assert.deepEqual(
    both.map((c) => c.results[0].connected),
    [true, true],
  )
  assert.deepEqual(server.state.grants, ['refresh-0 taken'])
  assert.equal((await providerOn(new FileOAuthStore(file)).tokens())?.refresh_token, 'refresh-1')
  await Promise.all(both.map((c) => c.close()))
})

test('a refused refresh does not delete a pair another process saved meanwhile', async (t) => {
  const file = await tokenFile(t)
  const server = createRotatingServer()
  const provider = providerOn(await signedIn(new FileOAuthStore(file)))
  server.state.onRefresh = async () => {
    // Another process spent refresh-0 and wrote what it got to the file.
    server.state.refresh = 'refresh-other'
    await providerOn(new FileOAuthStore(file)).saveTokens({
      access_token: 'access-other',
      refresh_token: 'refresh-other',
      token_type: 'Bearer',
    })
  }

  assert.equal(await beginMcpOAuth(provider, { fetch: server.fetchFn }), 'AUTHORIZED')

  assert.deepEqual(server.state.grants, ['refresh-0 refused', 'refresh-other taken'])
  assert.equal(provider.authorizationUrl, undefined, 'nobody was asked to authorize again')
})

test('an authorization that waits for the person holds no turn', { timeout: 10_000 }, async () => {
  const server = createRotatingServer()
  const store = await signedIn(new MemoryOAuthStore())
  server.state.refresh = 'revoked'
  const meanwhile: string[] = []
  const waiting = providerOn(store, {
    // Returns when the operator is done; the process goes on using the server in the meantime.
    onAuthorizationUrl: async () => {
      meanwhile.push(await beginMcpOAuth(providerOn(store), { fetch: server.fetchFn }))
    },
  })

  assert.equal(await beginMcpOAuth(waiting, { fetch: server.fetchFn }), 'REDIRECT')
  assert.deepEqual(meanwhile, ['REDIRECT'])
})

test('a refresh that never answers gives its turn up', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const server = createRotatingServer()
  const store = await signedIn(new MemoryOAuthStore())
  server.state.onRefresh = () => 'hang'

  const stuck = assert.rejects(
    beginMcpOAuth(providerOn(store), { fetch: server.fetchFn }),
    /did not finish in 30000 ms/,
  )
  const next = beginMcpOAuth(providerOn(store), { fetch: server.fetchFn })
  for (let i = 0; i < 20; i++) await turn()
  t.mock.timers.tick(30_000)

  await stuck
  assert.equal(await next, 'AUTHORIZED')
  assert.deepEqual(server.state.grants, ['refresh-0 taken'])
})
