import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

/**
 * A scripted OpenAI-compatible server on loopback - a REAL HTTP server, what Ollama, LM Studio,
 * llama.cpp's `llama-server` or vLLM would be on the person's computer: `GET /v1/models` and
 * `POST /v1/chat/completions` (streamed when asked), CORS only when told which origin to allow,
 * every request recorded. With `images`: `POST /v1/images/generations` and `/v1/images/edits`
 * (OpenAI's shape, as LocalAI, Ollama's experimental endpoint or a ComfyUI / AUTOMATIC1111
 * bridge answer it) - the picture as `b64_json`, or as a `url` on the server's root
 * (`/generated-images/<n>.png`, LocalAI's default), or a status of failure. The answers are the core's prompted JSON (no native tool calls), routed
 * by the stage word of the system message, as `e2e/providers.ts` routes the cloud's.
 */

export interface LocalLlmRequest {
  method: string
  path: string
  origin: string | undefined
  authorization: string | undefined
  /** `sec-fetch-mode` of the request: `cors`, or `no-cors` for the app's plain probe. */
  mode: string | undefined
  body: Record<string, unknown> | undefined
  /** Everything of the request as text: headers and body (what a leak would be in). */
  raw: string
}

export interface LocalLlmCall {
  stage: 'planner' | 'replanner' | 'executor' | 'synthesizer' | 'other'
  model: string
  system: string
  user: string
  stream: boolean
  /** The body's `tools` (native function calling): absent in the prompted mode. */
  tools: unknown
  /** How many assistant turns came before (the executor's loop). */
  turns: number
  /** The body's `response_format` (structured output), when sent. */
  responseFormat: unknown
  /** The body's `max_tokens` / `max_completion_tokens`, when sent. */
  maxTokens: unknown
}

export interface LocalLlmOptions {
  /** Answer CORS for this origin. Left out: no CORS header at all (the browser refuses). */
  cors?: string
  /** The models listed (`GET /v1/models`, Ollama's shape). */
  models?: string[]
  /** A window per model, listed as vLLM lists it (`max_model_len`); none: no window listed. */
  windows?: Record<string, number>
  /** The answer of one chat call: the assistant's whole text. */
  script?: (call: LocalLlmCall) => string
  /** Answer the images API: the picture (`png`) as `b64_json` or as a `url`, or fail with `status`. */
  images?: { png: Uint8Array; form: 'b64_json' | 'url'; status?: number }
  /**
   * Answer the speech API (`POST /v1/audio/speech`: this audio) and the voice APIs of vLLM-Omni
   * (`/v1/audio/voices`) and Chatterbox TTS API (`/v1/voices`): make and delete a voice.
   */
  voice?: { audio: Uint8Array; type: string }
  /**
   * Answer a chat call some other way than `script`: a status and a JSON body (a 200 with an error
   * in it too, as a gateway may send), or the lines of an event stream as they are (an error event
   * in a 200 stream). Undefined: `script` answers.
   */
  respond?: (
    call: LocalLlmCall,
  ) => { status: number; body: unknown } | { events: string[] } | undefined
}

/** One call of the speech or voice APIs. */
export interface LocalVoiceCall {
  method: string
  path: string
  contentType: string | undefined
  authorization: string | undefined
  /** The body as text (JSON, or the multipart body: its field names and file names are in it). */
  body: string
  /** Its size in bytes (a clip's). */
  bytes: number
}

/** One call of the images API. */
export interface LocalImageCall {
  path: '/v1/images/generations' | '/v1/images/edits'
  /** JSON (generations) or the multipart body's text (edits). */
  body: string
  contentType: string | undefined
  authorization: string | undefined
}

export interface LocalLlm {
  /** The base URL the app is given: `http://127.0.0.1:<port>/v1`. */
  url: string
  port: number
  requests: LocalLlmRequest[]
  calls: LocalLlmCall[]
  images: LocalImageCall[]
  voices: LocalVoiceCall[]
  close: () => Promise<void>
}

const stageOf = (system: string): LocalLlmCall['stage'] =>
  system.includes('REPLANNER')
    ? 'replanner'
    : system.includes('PLANNER')
      ? 'planner'
      : system.includes('EXECUTOR')
        ? 'executor'
        : system.includes('SYNTHESIZER')
          ? 'synthesizer'
          : 'other'

const textOf = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.map((p) => (p as { text?: string }).text ?? '').join('\n')
      : ''

const readBody = (req: IncomingMessage): Promise<string> =>
  new Promise((ok, ko) => {
    const parts: Buffer[] = []
    req.on('data', (c: Buffer) => parts.push(c))
    req.on('end', () => ok(Buffer.concat(parts).toString('utf8')))
    req.on('error', ko)
  })

export const startLocalLlm = async (options: LocalLlmOptions = {}): Promise<LocalLlm> => {
  const requests: LocalLlmRequest[] = []
  const calls: LocalLlmCall[] = []
  const images: LocalImageCall[] = []
  const voices: LocalVoiceCall[] = []
  const made: Buffer[] = []
  const models = options.models ?? ['llama3.1:70b', 'qwen2.5:7b', 'llama3.2:3b']
  const script = options.script ?? (() => 'Hello from the local server.')
  const cors = (res: ServerResponse) => {
    if (!options.cors) return
    res.setHeader('access-control-allow-origin', options.cors)
    res.setHeader('vary', 'Origin')
  }
  const json = (res: ServerResponse, status: number, body: unknown) => {
    cors(res)
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(JSON.stringify(body))
  }
  let port = 0
  const server = createServer(async (req, res) => {
    const text = await readBody(req)
    const path = new URL(req.url ?? '/', 'http://x').pathname
    let body: Record<string, unknown> | undefined
    try {
      body = text ? (JSON.parse(text) as Record<string, unknown>) : undefined
    } catch {
      body = undefined
    }
    requests.push({
      method: req.method ?? '',
      path,
      origin: req.headers.origin,
      authorization: req.headers.authorization,
      mode: req.headers['sec-fetch-mode'] as string | undefined,
      body,
      raw: `${req.method} ${req.url}\n${JSON.stringify(req.headers)}\n${text}`,
    })
    if (req.method === 'OPTIONS') {
      if (!options.cors) {
        // As Ollama does for an origin it does not list.
        res.writeHead(403)
        return res.end()
      }
      cors(res)
      res.setHeader('access-control-allow-methods', 'GET, POST, DELETE, OPTIONS')
      res.setHeader(
        'access-control-allow-headers',
        req.headers['access-control-request-headers'] ?? 'authorization, content-type',
      )
      res.writeHead(204)
      return res.end()
    }
    if (req.method === 'GET' && path === '/v1/models')
      return json(res, 200, {
        object: 'list',
        data: models.map((id) => ({
          id,
          object: 'model',
          created: 1764000000,
          owned_by: 'library',
          ...(options.windows?.[id] ? { max_model_len: options.windows[id] } : {}),
        })),
      })
    if (
      options.images &&
      req.method === 'POST' &&
      (path === '/v1/images/generations' || path === '/v1/images/edits')
    ) {
      images.push({
        path,
        body: text,
        contentType: req.headers['content-type'],
        authorization: req.headers.authorization,
      })
      const { png, form, status } = options.images
      if (status) return json(res, status, { error: { message: 'the image backend failed' } })
      if (form === 'b64_json')
        return json(res, 200, {
          created: 1,
          data: [{ b64_json: Buffer.from(png).toString('base64') }],
        })
      made.push(Buffer.from(png))
      return json(res, 200, {
        created: 1,
        data: [{ url: `http://127.0.0.1:${port}/generated-images/${made.length - 1}.png` }],
      })
    }
    if (
      options.voice &&
      (path === '/v1/audio/speech' ||
        path.startsWith('/v1/audio/voices') ||
        path.startsWith('/v1/voices'))
    ) {
      voices.push({
        method: req.method ?? '',
        path,
        contentType: req.headers['content-type'],
        authorization: req.headers.authorization,
        body: text,
        bytes: Buffer.byteLength(text),
      })
      if (path === '/v1/audio/speech') {
        cors(res)
        res.writeHead(200, { 'content-type': options.voice.type })
        return res.end(Buffer.from(options.voice.audio))
      }
      return json(res, 200, { success: true })
    }
    const picture = /^\/generated-images\/(\d+)\.png$/.exec(path)
    if (req.method === 'GET' && picture && made[Number(picture[1])]) {
      cors(res)
      res.writeHead(200, { 'content-type': 'image/png' })
      return res.end(made[Number(picture[1])])
    }
    if (req.method !== 'POST' || path !== '/v1/chat/completions')
      return json(res, 404, { error: { message: '404 page not found' } })
    const messages = (body?.messages ?? []) as { role: string; content?: unknown }[]
    const system = messages
      .filter((m) => m.role === 'system')
      .map((m) => textOf(m.content))
      .join('\n')
    const call: LocalLlmCall = {
      stage: stageOf(system),
      model: String(body?.model ?? ''),
      system,
      user: messages
        .filter((m) => m.role === 'user')
        .map((m) => textOf(m.content))
        .join('\n'),
      stream: body?.stream === true,
      tools: body?.tools,
      turns: messages.filter((m) => m.role === 'assistant').length,
      responseFormat: body?.response_format,
      maxTokens: body?.max_tokens ?? body?.max_completion_tokens,
    }
    calls.push(call)
    const custom = options.respond?.(call)
    if (custom && 'events' in custom) {
      cors(res)
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      for (const line of custom.events) res.write(`${line}\n\n`)
      return res.end()
    }
    if (custom) return json(res, custom.status, custom.body)
    const content = script(call)
    const usage = { prompt_tokens: 500, completion_tokens: 20, total_tokens: 520 }
    const head = { id: 'chatcmpl-local', created: 1, model: call.model }
    if (!call.stream)
      return json(res, 200, {
        ...head,
        object: 'chat.completion',
        choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
        usage,
      })
    cors(res)
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const chunk = (choices: unknown[], more: object = {}) =>
      `data: ${JSON.stringify({ ...head, object: 'chat.completion.chunk', choices, ...more })}\n\n`
    res.write(chunk([{ index: 0, delta: { role: 'assistant', content }, finish_reason: null }]))
    res.write(chunk([{ index: 0, delta: {}, finish_reason: 'stop' }], { usage }))
    res.end('data: [DONE]\n\n')
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  port = (server.address() as AddressInfo).port
  return {
    url: `http://127.0.0.1:${port}/v1`,
    port,
    requests,
    calls,
    images,
    voices,
    close: () =>
      new Promise<void>((ok) => {
        server.closeAllConnections()
        server.close(() => ok())
      }),
  }
}

/** A port on loopback where nothing listens (taken, then let go). */
export const freePort = async (): Promise<number> => {
  const server = createServer()
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  const { port } = server.address() as AddressInfo
  await new Promise<void>((ok) => server.close(() => ok()))
  return port
}
