// Both ends of the fetch-over-messages bridge (see `protocol.ts`). Pure Web APIs (`Request`,
// `Response`, `ReadableStream`, `AbortController`, `TextDecoder`): the webview and Node both have
// them, so the two halves are tested together in Node (`tests/bridge.test.ts`).
import {
  BRIDGE_BASE_URL,
  BRIDGE_LIMITS,
  type HeaderList,
  type HostMessage,
  type WebviewMessage,
  bridgePathOf,
} from './protocol.ts'

/** A fetch-style handler: what the host serves the bridge with (the local gateway). */
export type FetchHandler = (request: Request) => Promise<Response>

// ── the host's end ──────────────────────────────────────────────────────────────────────────

export interface HostBridge {
  /** A checked `fetch` / `abort` message of the webview. */
  receive(message: Extract<WebviewMessage, { type: 'fetch' | 'abort' }>): void
  /** Requests being answered now. */
  inFlight(): number
  /** Abort every request (the view went away): their streams end, nothing more is posted. */
  dispose(): void
}

/**
 * Answer the webview's requests with `handler`: each request becomes a `Request` under
 * {@link BRIDGE_BASE_URL}, its response is posted as `response` + `chunk`s + `end` (or `fail`). A
 * chunk is at most {@link BRIDGE_LIMITS}.chunkChars characters. More than `inFlight` requests at
 * once: the newest is refused with 429.
 */
export const createHostBridge = (
  handler: FetchHandler,
  post: (message: HostMessage) => void,
): HostBridge => {
  const open = new Map<string, AbortController>()
  let disposed = false
  const send = (message: HostMessage): void => {
    if (disposed) return
    try {
      post(message)
    } catch {
      /* the view is gone */
    }
  }

  const serve = async (
    message: Extract<WebviewMessage, { type: 'fetch' }>,
    controller: AbortController,
  ): Promise<void> => {
    const { id } = message
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
    const stop = () => void reader?.cancel().catch(() => {})
    controller.signal.addEventListener('abort', stop, { once: true })
    try {
      const request = new Request(`${BRIDGE_BASE_URL}${message.path}`, {
        method: message.method,
        headers: message.headers,
        ...(message.body !== undefined ? { body: message.body } : {}),
        signal: controller.signal,
      })
      const response = await handler(request)
      if (controller.signal.aborted) {
        await response.body?.cancel().catch(() => {})
        return
      }
      const headers: HeaderList = []
      response.headers.forEach((value, name) => headers.push([name, value]))
      send({ type: 'response', id, status: response.status, headers })
      if (response.body) {
        reader = response.body.getReader()
        const decoder = new TextDecoder()
        for (;;) {
          const { done, value } = await reader.read()
          if (done || controller.signal.aborted) break
          const text = decoder.decode(value, { stream: true })
          for (let i = 0; i < text.length; i += BRIDGE_LIMITS.chunkChars) {
            send({ type: 'chunk', id, data: text.slice(i, i + BRIDGE_LIMITS.chunkChars) })
          }
        }
      }
      if (!controller.signal.aborted) send({ type: 'end', id })
    } catch (err) {
      if (!controller.signal.aborted) {
        send({ type: 'fail', id, message: err instanceof Error ? err.message : String(err) })
      }
    } finally {
      controller.signal.removeEventListener('abort', stop)
      open.delete(id)
    }
  }

  return {
    receive: (message) => {
      if (disposed) return
      if (message.type === 'abort') {
        open.get(message.id)?.abort()
        open.delete(message.id)
        return
      }
      if (open.has(message.id)) return
      if (open.size >= BRIDGE_LIMITS.inFlight) {
        send({ type: 'response', id: message.id, status: 429, headers: [] })
        send({ type: 'end', id: message.id })
        return
      }
      const controller = new AbortController()
      open.set(message.id, controller)
      void serve(message, controller)
    },
    inFlight: () => open.size,
    dispose: () => {
      disposed = true
      for (const controller of open.values()) controller.abort()
      open.clear()
    },
  }
}

// ── the webview's end ───────────────────────────────────────────────────────────────────────

export interface BridgeFetch {
  /** `fetch` for the element's `backendFetch`: only URLs under {@link BRIDGE_BASE_URL}. */
  fetch: typeof fetch
  /** A checked `response` / `chunk` / `end` / `fail` message of the host. */
  receive(message: HostMessage): void
  /** Requests waiting for their answer or still streaming. */
  inFlight(): number
}

interface Pending {
  resolve: (response: Response) => void
  reject: (err: Error) => void
  stream?: ReadableStreamDefaultController<Uint8Array>
  answered: boolean
  done: boolean
}

const abortError = (): Error => {
  const err = new Error('The request was aborted')
  err.name = 'AbortError'
  return err
}

/**
 * A `fetch` that posts each request to the host and builds the `Response` from its answer (the
 * body a stream fed by `chunk`s). An abort - the request's signal, or the body cancelled by its
 * reader - posts `abort` and settles at once. Any URL but the bridge's is refused: this fetch
 * reaches nothing but the host.
 */
export const createBridgeFetch = (post: (message: WebviewMessage) => void): BridgeFetch => {
  const pending = new Map<string, Pending>()
  const encoder = new TextEncoder()
  let made = 0

  const fetchOverBridge = async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : undefined
    const url = request ? request.url : String(input)
    const path = bridgePathOf(url)
    if (path === undefined) throw new TypeError(`only the agent's gateway can be reached: ${url}`)
    const method = (init?.method ?? request?.method ?? 'GET').toUpperCase()
    if (method !== 'GET' && method !== 'POST') throw new TypeError(`method ${method} not allowed`)
    const headers: HeaderList = []
    new Headers(init?.headers ?? request?.headers).forEach((value, name) =>
      headers.push([name, value]),
    )
    let body: string | undefined
    const given = init?.body
    if (given !== undefined && given !== null) {
      if (typeof given !== 'string') throw new TypeError('only a string body can be sent')
      body = given
    } else if (request && method === 'POST') {
      body = await request.text()
    }
    const signal = init?.signal ?? request?.signal ?? undefined
    if (signal?.aborted) throw abortError()

    made += 1
    const id = `r${made}`
    return new Promise<Response>((resolve, reject) => {
      const entry: Pending = { resolve, reject, answered: false, done: false }
      pending.set(id, entry)
      const onAbort = () => {
        if (entry.done) return
        finish(id, entry)
        post({ type: 'abort', id })
        const err = abortError()
        if (!entry.answered) reject(err)
        else
          try {
            entry.stream?.error(err)
          } catch {
            /* closed */
          }
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      post({
        type: 'fetch',
        id,
        method,
        path,
        headers,
        ...(body !== undefined ? { body } : {}),
      })
    })
  }

  const finish = (id: string, entry: Pending): void => {
    entry.done = true
    pending.delete(id)
  }

  return {
    fetch: fetchOverBridge as typeof fetch,
    inFlight: () => pending.size,
    receive: (message) => {
      if (
        message.type === 'init' ||
        message.type === 'new-chat' ||
        message.type === 'context' ||
        message.type === 'mode'
      )
        return
      const entry = pending.get(message.id)
      if (!entry) return
      if (message.type === 'response') {
        if (entry.answered) return
        entry.answered = true
        const body = new ReadableStream<Uint8Array>({
          start: (controller) => {
            entry.stream = controller
          },
          cancel: () => {
            if (entry.done) return
            finish(message.id, entry)
            post({ type: 'abort', id: message.id })
          },
        })
        // 204 / 304 carry no body by definition.
        const empty = message.status === 204 || message.status === 304
        entry.resolve(
          new Response(empty ? null : body, { status: message.status, headers: message.headers }),
        )
        return
      }
      if (message.type === 'chunk') {
        try {
          entry.stream?.enqueue(encoder.encode(message.data))
        } catch {
          /* the reader went away */
        }
        return
      }
      finish(message.id, entry)
      if (message.type === 'end') {
        if (!entry.answered) entry.reject(new TypeError('no response'))
        try {
          entry.stream?.close()
        } catch {
          /* closed */
        }
        return
      }
      // fail
      const err = new TypeError(`the agent's host failed the request: ${message.message}`)
      if (!entry.answered) entry.reject(err)
      else
        try {
          entry.stream?.error(err)
        } catch {
          /* closed */
        }
    },
  }
}
