// The MCP sign-in's answer: RFC 8252's loopback redirect. The authorization page opens in the
// SYSTEM browser (`vscode.env.openExternal`) and the authorization server sends the person back to
// `http://127.0.0.1:<port>/callback`, a listener the extension host opened for that one answer:
//
// - bound to 127.0.0.1 only (a loopback IP literal, never `localhost`, never another interface),
//   on a port the system picks;
// - it takes ONE answer: a `GET` of exactly `/callback` whose `state` is the one of the request the
//   extension opened; anything else (another method, another path, another or no state, an answer
//   before the request was opened) is refused with a 400 and the listener keeps waiting;
// - closed after that answer, after the timeout, or when the sign-in is given up - a second answer
//   finds nothing listening;
// - it answers the browser with a small fixed page that says the tab may be closed (no script, a
//   CSP, `no-store`); nothing of the query is ever written into a page.
//
// The redirect that is REGISTERED (the site's client document `oauth/vscode.json`, a dynamic
// registration) is the loopback literal WITHOUT a port, `http://127.0.0.1/callback`: the
// authorization server must take any port there (RFC 8252, section 7.3). The same convention as
// the Flutter package's `loopback_redirect_io.dart`. PKCE, the state and the `iss` check are the
// core's (`beginMcpOAuth` / `finishMcpOAuth`), unchanged.
//
// No `vscode` import: `vscode-mcp.ts` gives this file what it needs from VS Code (open the
// browser, ask, `asExternalUri` on a remote), so the flow is tested in Node against a real
// authorization server (`tests/mcp-loopback.test.ts`).
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'

/** The path the authorization server sends the person back to. */
export const LOOPBACK_CALLBACK_PATH = '/callback'
/** The loopback address the listener binds to - the only one. */
export const LOOPBACK_HOST = '127.0.0.1'
/** The redirect URI that is REGISTERED: the loopback literal without a port (RFC 8252, 7.3). */
export const LOOPBACK_REDIRECT_URL = `http://${LOOPBACK_HOST}${LOOPBACK_CALLBACK_PATH}`
/**
 * The extension's OAuth client ID metadata document (CIMD), on the site: an authorization server
 * that supports CIMD reads who the client is from it instead of a registration. It lists the
 * loopback redirect only (`http://127.0.0.1/callback`, any port - RFC 8252, 7.3): a custom scheme
 * can be claimed by any app, and a server may refuse a document that lists one. So it is used only
 * with the loopback redirect; VS Code in a browser has none and registers dynamically.
 */
export const MCP_CLIENT_METADATA_URL = 'https://agent.dudko.dev/oauth/vscode.json'
/** How long a sign-in waits for the browser. */
export const LOOPBACK_TIMEOUT_MS = 5 * 60_000

const DONE_PAGE =
  '<!doctype html><meta charset="utf-8"><title>Agent by dudko.dev</title>' +
  '<meta name="viewport" content="width=device-width,initial-scale=1">' +
  '<body style="font:16px system-ui,sans-serif;margin:3em auto;max-width:28em;padding:0 1em">' +
  '<p>The sign-in has reached VS Code. You can close this tab and go back to the editor.</p></body>'

export class LoopbackTimeoutError extends Error {
  constructor(ms: number) {
    super(`the sign-in was not finished in ${Math.round(ms / 1000)} s`)
    this.name = 'LoopbackTimeoutError'
  }
}

export interface LoopbackRedirect {
  /** The port the system gave. */
  readonly port: number
  /** The redirect URI of this sign-in: `http://127.0.0.1:<port>/callback`. */
  readonly redirectUrl: string
  /** The `state` of the authorization request: the only answer taken carries it. Starts the timeout. */
  expect(state: string): void
  /** The query the browser came back with (`code`, `state`, `iss` - or `error`). */
  readonly answer: Promise<URLSearchParams>
  /** Stop listening; an answer that has not come fails. */
  close(): Promise<void>
}

/** Open a listener on 127.0.0.1 and an ephemeral port. `host` exists for the guard's test only. */
export const openLoopbackRedirect = async (
  opts: { timeoutMs?: number; host?: string } = {},
): Promise<LoopbackRedirect> => {
  const host = opts.host ?? LOOPBACK_HOST
  if (host !== LOOPBACK_HOST) throw new Error('the sign-in listener binds to 127.0.0.1 only')
  const timeoutMs = opts.timeoutMs ?? LOOPBACK_TIMEOUT_MS
  let expected: string | undefined
  let taken = false
  let closed = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let settle!: { ok: (q: URLSearchParams) => void; fail: (e: Error) => void }
  const answer = new Promise<URLSearchParams>((ok, fail) => (settle = { ok, fail }))
  // Nobody awaiting a failed answer must not be an unhandled rejection.
  answer.catch(() => {})

  const refuse = (res: ServerResponse) => {
    res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
    res.end('Not a sign-in VS Code is waiting for.')
  }
  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const raw = req.url ?? ''
    const q = raw.indexOf('?')
    const path = q < 0 ? raw : raw.slice(0, q)
    const query = new URLSearchParams(q < 0 ? '' : raw.slice(q + 1))
    const states = query.getAll('state')
    const ok =
      !closed &&
      !taken &&
      expected !== undefined &&
      req.method === 'GET' &&
      path === LOOPBACK_CALLBACK_PATH &&
      states.length === 1 &&
      states[0] === expected
    if (!ok) return refuse(res)
    taken = true
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'",
      'referrer-policy': 'no-referrer',
    })
    res.end(DONE_PAGE)
    settle.ok(query)
    void close()
  })
  const close = async (): Promise<void> => {
    if (closed) return
    closed = true
    if (timer) clearTimeout(timer)
    settle.fail(new Error('the sign-in was given up'))
    await new Promise<void>((done) => {
      server.close(() => done())
      // The answer's own connection is kept alive by the browser: it must not hold the port.
      server.closeAllConnections()
    })
  }
  await new Promise<void>((done, fail) => {
    server.once('error', fail)
    server.listen(0, host, () => {
      server.off('error', fail)
      done()
    })
  })
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  return {
    port,
    redirectUrl: `http://${LOOPBACK_HOST}:${port}${LOOPBACK_CALLBACK_PATH}`,
    expect: (state) => {
      if (!state) throw new Error('a sign-in needs its state')
      expected = state
      timer ??= setTimeout(() => {
        settle.fail(new LoopbackTimeoutError(timeoutMs))
        void close()
      }, timeoutMs)
      timer.unref?.()
    },
    answer,
    close,
  }
}

/**
 * The redirect the browser can reach, from what `vscode.env.asExternalUri` made of the listener's
 * address on a remote (Remote - SSH, WSL, a container: VS Code forwards the port to this
 * computer, maybe on another port): an http loopback address on the same path, said as
 * 127.0.0.1 - the host the client document lists. Anything else (an https tunnel of a browser
 * front end) is not a loopback redirect: undefined.
 */
export const loopbackRedirectOf = (external: string): string | undefined => {
  let u: URL
  try {
    u = new URL(external)
  } catch {
    return undefined
  }
  if (u.protocol !== 'http:') return undefined
  if (u.hostname !== LOOPBACK_HOST && u.hostname !== 'localhost') return undefined
  if (u.username || u.password || u.search || u.hash || !u.port) return undefined
  if (u.pathname !== LOOPBACK_CALLBACK_PATH) return undefined
  return `http://${LOOPBACK_HOST}:${u.port}${LOOPBACK_CALLBACK_PATH}`
}

/**
 * A stored client registered dynamically for another redirect (the `vscode://` URI of an older
 * version): the authorization server would refuse the new one for it, so it is registered again.
 * A client without `redirect_uris` (a client document) is never stale.
 */
export const isStaleClient = (client: unknown, registeredRedirect: string): boolean => {
  if (!client || typeof client !== 'object') return false
  const uris = (client as { redirect_uris?: unknown }).redirect_uris
  return Array.isArray(uris) && !uris.includes(registeredRedirect)
}

/** An error code of the authorization server, as words a message may carry: `[a-z_]`, capped. */
export const authorizationErrorOf = (q: URLSearchParams): string | undefined => {
  const e = q.get('error')
  if (e === null) return undefined
  const clean = e.replace(/[^a-z_]/gi, '').slice(0, 40)
  return clean || 'error'
}

/** What the loopback sign-in needs from the core and from VS Code. */
export interface LoopbackSignIn<P extends { authorizationUrl?: URL }> {
  /** The provider of this sign-in, for the redirect the browser comes back to. */
  provider(redirectUrl: string): P
  begin(p: P): Promise<'AUTHORIZED' | 'REDIRECT'>
  finish(p: P, callback: { code: string; state?: string; iss?: string }): Promise<void>
  /** The stored client is registered for another redirect: forget it (and its tokens). */
  stale?(p: P): Promise<boolean>
  forget?(p: P): Promise<void>
  /** On a remote: the address the user's browser reaches the listener at (`asExternalUri`). */
  externalize?(url: string): Promise<string>
  /** Ask, then open the page in the system browser; false = the person said no. */
  open(url: URL): Promise<boolean>
  timeoutMs?: number
  /** Gives the sign-in up: the listener closes. */
  signal?: AbortSignal
}

export type LoopbackSignInResult = 'authorized' | 'declined' | 'unreachable'

/**
 * One sign-in through a loopback listener: `'authorized'` (tokens in the store), `'declined'`
 * (the person did not open the page), `'unreachable'` (the browser cannot reach a loopback
 * address of the extension host: the caller falls back). Throws on a refused or failed sign-in.
 * The listener is closed whatever happens.
 */
export const signInWithLoopback = async <P extends { authorizationUrl?: URL }>(
  s: LoopbackSignIn<P>,
): Promise<LoopbackSignInResult> => {
  const listener = await openLoopbackRedirect(
    s.timeoutMs !== undefined ? { timeoutMs: s.timeoutMs } : {},
  )
  const giveUp = () => void listener.close()
  s.signal?.addEventListener('abort', giveUp, { once: true })
  try {
    if (s.signal?.aborted) throw new Error('the sign-in was given up')
    let redirect = listener.redirectUrl
    if (s.externalize) {
      const reached = loopbackRedirectOf(await s.externalize(listener.redirectUrl))
      if (!reached) return 'unreachable'
      redirect = reached
    }
    let p = s.provider(redirect)
    let r = await s.begin(p)
    if (r === 'REDIRECT' && s.stale && s.forget && (await s.stale(p))) {
      await s.forget(p)
      p = s.provider(redirect)
      r = await s.begin(p)
    }
    if (r === 'AUTHORIZED') return 'authorized'
    const url = p.authorizationUrl
    const state = url?.searchParams.get('state')
    if (!url || !state) throw new Error('the authorization request carries no state')
    listener.expect(state)
    if (!(await s.open(url))) return 'declined'
    const q = await listener.answer
    const error = authorizationErrorOf(q)
    const code = q.get('code')
    if (error !== undefined || !code) {
      throw new Error(`the sign-in was not completed${error ? `: ${error}` : ''}`)
    }
    await s.finish(p, {
      code,
      state,
      ...(q.get('iss') !== null ? { iss: q.get('iss')! } : {}),
    })
    return 'authorized'
  } finally {
    s.signal?.removeEventListener('abort', giveUp)
    await listener.close()
  }
}
