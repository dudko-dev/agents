// The deprecated HTTP+SSE transport (2024-11-05): a dropped stream, opened again.
//
// On that transport the GET stream IS the session: the server names where to POST (its
// `endpoint` event carries the session), and every answer arrives on the stream. A stream that
// drops takes the session with it, and a new stream is a NEW session - so "reconnecting" is a
// new connection: the handshake again (`initialize`) and the tools listed again. This file keeps
// the schedule and the state; the connector does the connecting.
//
// - The schedule is Streamable HTTP's (`reconnection`, the same options and defaults the
//   connector gives that transport's GET stream): attempt n (0, 1, ...) waits
//   `initialReconnectionDelay * reconnectionDelayGrowFactor^n`, at most `maxReconnectionDelay`;
//   after `maxRetries` failed attempts the server is given up on ("down") until the host
//   connects it again. A reconnection that succeeds starts the count afresh at the next drop.
// - A call that was in flight when the stream dropped is NOT sent again: a tool call is not
//   idempotent, and whether the server ran it is unknown. It fails with `dropped`.
// - A call made while reconnecting waits for it, at most `waitMs` (the connector's connect
//   deadline): it is sent on the new session once one is up, fails with `reconnecting` when the
//   wait runs out, and with `down` once the attempts are spent (and every call after that).
// - Logs: a `warn` for the drop and for each failed attempt (with the next delay), an `info` when
//   the server is back, an `error` when it is given up on. Nothing after `stop()`.
// - `stop()` (the connection's close) takes down a pending attempt; a reconnection that completes
//   after it is the connector's to close.
//
// Pure, no imports: the attempt and the log are given; the timers are `setTimeout`'s, or a
// test's. This file is a COPY, byte for byte, of the sibling package's (Node: `@dudko.dev/agent`
// `src/mcp-sse-reconnect.ts`, browser: `@dudko.dev/agent-web` `src/mcp/sse-reconnect.ts`), and
// the Dart core's `lib/src/mcp/sse_reconnect.dart` is its port (the same names, rules and
// sentences). Change all three; `tests/mcp-sse-reconnect.test.ts` of the Node package compares
// the two TypeScript copies.

/** The backoff of a dropped stream: the names and meaning of Streamable HTTP's `reconnection`. */
export interface McpSseReconnectionOptions {
  /** The wait before the first attempt, in ms. */
  initialReconnectionDelay: number
  /** The longest wait between two attempts, in ms. */
  maxReconnectionDelay: number
  /** Each wait is the one before times this. */
  reconnectionDelayGrowFactor: number
  /** Failed attempts in a row before the server is given up on (0: none is made). */
  maxRetries: number
}

/** The defaults: the ones the connectors give Streamable HTTP's GET stream. */
export const MCP_SSE_RECONNECTION_DEFAULTS: McpSseReconnectionOptions = {
  initialReconnectionDelay: 1_000,
  maxReconnectionDelay: 30_000,
  reconnectionDelayGrowFactor: 1.5,
  maxRetries: 5,
}

/**
 * The options a connection uses: `given` over the defaults, field by field. A field that is not
 * a usable number (finite, not negative; the grow factor at least 1, the retries whole) keeps
 * its default.
 */
export const mcpSseReconnectionOf = (
  given?: Partial<McpSseReconnectionOptions>,
): McpSseReconnectionOptions => {
  const pick = (key: keyof McpSseReconnectionOptions, ok: (value: number) => boolean): number => {
    const value = given?.[key]
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 && ok(value)
      ? value
      : MCP_SSE_RECONNECTION_DEFAULTS[key]
  }
  return {
    initialReconnectionDelay: pick('initialReconnectionDelay', () => true),
    maxReconnectionDelay: pick('maxReconnectionDelay', () => true),
    reconnectionDelayGrowFactor: pick('reconnectionDelayGrowFactor', (v) => v >= 1),
    maxRetries: pick('maxRetries', (v) => Number.isInteger(v)),
  }
}

/** The wait before attempt `attempt` (0, 1, ...). */
export const mcpSseReconnectDelay = (options: McpSseReconnectionOptions, attempt: number): number =>
  Math.round(
    Math.min(
      options.initialReconnectionDelay *
        options.reconnectionDelayGrowFactor ** Math.max(0, Math.floor(attempt)),
      options.maxReconnectionDelay,
    ),
  )

/** Where a connection over HTTP+SSE stands. */
export type McpSseReconnectState = 'connected' | 'reconnecting' | 'down' | 'closed'

/**
 * Why a call to a server over HTTP+SSE failed without a result:
 * - `dropped`: it was in flight when the stream dropped; it was not sent again.
 * - `reconnecting`: the server was reconnecting and did not come back within the wait.
 * - `down`: the attempts were spent; the host must connect the server again.
 */
export type McpSseUnavailableReason = 'dropped' | 'reconnecting' | 'down'

/** The sentence of each reason (the same words in every core). */
export const mcpSseUnavailableMessage = (
  server: string,
  reason: McpSseUnavailableReason,
  detail: { tool?: string; waitMs?: number; attempts?: number } = {},
): string => {
  switch (reason) {
    case 'dropped':
      return `MCP server "${server}": the HTTP+SSE stream dropped while ${detail.tool ? `"${detail.tool}"` : 'the call'} was in flight; the call was not sent again (a tool call may not be safe to repeat), and whether the server ran it is unknown`
    case 'reconnecting':
      return `MCP server "${server}" is reconnecting (its HTTP+SSE stream dropped) and did not come back within ${detail.waitMs ?? 0} ms; the call was not sent`
    case 'down':
      return `MCP server "${server}" is down: its HTTP+SSE stream dropped and ${detail.attempts ?? 0} reconnection attempt(s) failed; the call was not sent - connect the server again`
  }
}

/** A call to a server over HTTP+SSE that failed for its stream (see `McpSseUnavailableReason`). */
export class McpSseUnavailableError extends Error {
  readonly server: string
  readonly reason: McpSseUnavailableReason
  constructor(
    server: string,
    reason: McpSseUnavailableReason,
    detail: { tool?: string; waitMs?: number; attempts?: number } = {},
  ) {
    super(mcpSseUnavailableMessage(server, reason, detail))
    this.name = 'McpSseUnavailableError'
    this.server = server
    this.reason = reason
  }

  /** The message: what a run's trace and a checkpoint keep of a failed call. */
  toJSON(): string {
    return this.message
  }
}

export interface McpSseReconnectDeps {
  /** The server's name, for the log and the errors. */
  server: string
  options: McpSseReconnectionOptions
  /**
   * One attempt: a new stream, the handshake and the listing, and the connection switched to it.
   * Throws when it failed.
   */
  reconnect: () => Promise<void>
  log: (level: 'info' | 'warn' | 'error', message: string) => void
  /** Call `fire` after `ms`; the result takes the timer down. Default: `setTimeout`. */
  timer?: (ms: number, fire: () => void) => { cancel: () => void }
}

export interface McpSseReconnector {
  state: () => McpSseReconnectState
  /** How many times the stream dropped: a call that saw this change while in flight was cut. */
  drops: () => number
  /** The stream dropped (`why`): reconnect. Ignored unless connected. True when it started. */
  dropped: (why: string) => boolean
  /**
   * Resolves when a call may be sent: at once while connected (and after `stop()`, where the
   * request fails as on any closed connection); while reconnecting, once it is back - at most
   * `waitMs`, or until `signal` gives up. Rejects with `McpSseUnavailableError`.
   */
  ready: (waitMs: number, signal?: AbortSignal) => Promise<void>
  /** For good: no attempt, no log. Safe to call twice. */
  stop: () => void
}

const defaultTimer = (ms: number, fire: () => void): { cancel: () => void } => {
  const handle = setTimeout(fire, ms)
  return { cancel: () => clearTimeout(handle) }
}

const messageOfError = (err: unknown): string => (err instanceof Error ? err.message : String(err))

export const createMcpSseReconnector = (deps: McpSseReconnectDeps): McpSseReconnector => {
  const { server, options, log } = deps
  const timer = deps.timer ?? defaultTimer
  let state: McpSseReconnectState = 'connected'
  let drops = 0
  // Failed attempts since the drop.
  let attempts = 0
  let pending: { cancel: () => void } | undefined
  // Calls waiting for the outcome: told when the state leaves 'reconnecting'.
  const waiters = new Set<() => void>()

  const settle = (next: McpSseReconnectState): void => {
    state = next
    for (const wake of [...waiters]) wake()
  }

  const schedule = (): void => {
    if (attempts >= options.maxRetries) {
      log(
        'error',
        `[mcp] ${server}: gave up reconnecting the HTTP+SSE stream after ${attempts} attempt(s) - the server is down; connect it again`,
      )
      settle('down')
      return
    }
    const delay = mcpSseReconnectDelay(options, attempts)
    pending = timer(delay, () => {
      pending = undefined
      void attempt(delay)
    })
  }

  const attempt = async (waited: number): Promise<void> => {
    if (state !== 'reconnecting') return
    attempts += 1
    try {
      await deps.reconnect()
    } catch (err) {
      if (state !== 'reconnecting') return
      const next = attempts < options.maxRetries ? mcpSseReconnectDelay(options, attempts) : 0
      log(
        'warn',
        `[mcp] ${server}: reconnection attempt ${attempts} of ${options.maxRetries} failed - ${messageOfError(err)}${attempts < options.maxRetries ? `; the next in ${next} ms` : ''}`,
      )
      schedule()
      return
    }
    if (state !== 'reconnecting') return
    log(
      'info',
      `[mcp] ${server}: reconnected over HTTP+SSE (a new session, after ${attempts} attempt(s) and ${waited} ms of the last wait)`,
    )
    attempts = 0
    settle('connected')
  }

  return {
    state: () => state,
    drops: () => drops,
    dropped: (why) => {
      if (state !== 'connected') return false
      drops += 1
      attempts = 0
      state = 'reconnecting'
      log(
        'warn',
        `[mcp] ${server}: the HTTP+SSE stream dropped (${why}); calls in flight fail, ${options.maxRetries > 0 ? `reconnecting in ${mcpSseReconnectDelay(options, 0)} ms (at most ${options.maxRetries} attempt(s))` : 'no reconnection is tried (maxRetries: 0)'}`,
      )
      schedule()
      return true
    },
    ready: (waitMs, signal) => {
      if (state === 'connected' || state === 'closed') return Promise.resolve()
      if (state === 'down') {
        return Promise.reject(new McpSseUnavailableError(server, 'down', { attempts }))
      }
      if (signal?.aborted) return Promise.reject(signal.reason)
      return new Promise<void>((resolve, reject) => {
        let wait: { cancel: () => void } | undefined
        const done = (): void => {
          waiters.delete(wake)
          wait?.cancel()
          signal?.removeEventListener('abort', onAbort)
        }
        const wake = (): void => {
          done()
          if (state === 'down') reject(new McpSseUnavailableError(server, 'down', { attempts }))
          else resolve()
        }
        const onAbort = (): void => {
          done()
          reject(signal?.reason)
        }
        waiters.add(wake)
        signal?.addEventListener('abort', onAbort, { once: true })
        wait = timer(Math.max(0, waitMs), () => {
          wait = undefined
          done()
          reject(new McpSseUnavailableError(server, 'reconnecting', { waitMs }))
        })
      })
    },
    stop: () => {
      pending?.cancel()
      pending = undefined
      if (state !== 'closed') settle('closed')
    },
  }
}
