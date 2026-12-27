import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

/**
 * A scripted Cloudflare AI Gateway on loopback - a REAL HTTP server, behaving as one measured
 * does (shapes only, texts placeholders):
 *
 * - `GET /compat/models`: ids prefixed by their provider; no Workers AI picture model among them;
 * - `POST /compat/chat/completions`: OpenAI's shape, streamed when asked; a `workers-ai/` model
 *   without `@` does not exist (400, 5007), a retired one answers 410 (5028), one behind a licence
 *   403 (5016, "Model Agreement") until somebody sends the prompt `agree`, and a Workers AI
 *   model takes a message's content as a string only (400, `oneOf`);
 * - every other call of `/compat` is refused (400, `AiGatewayError` 2019);
 * - `POST /workers-ai/<model>`: JSON in; FLUX.1 schnell answers `result.image` (base64), another
 *   picture model the picture itself, Aura the MP3 itself, Whisper `result.text`; a raw body is
 *   refused (400, 7003);
 * - every request but a preflight needs the Cloudflare Access headers;
 * - a preflight answers 200 with `access-control-allow-origin: *`.
 */

export const ACCESS_ID = 'e2e-client-id.access'
export const ACCESS_SECRET = 'e2e-client-secret-value'
export const GATEWAY_TOKEN = 'e2e-gateway-token-value'

export interface GatewayRequest {
  method: string
  path: string
  headers: IncomingMessage['headers']
  /** The body as text. */
  body: string
}

export interface GatewayChat {
  stage: 'planner' | 'replanner' | 'executor' | 'synthesizer' | 'other'
  model: string
  system: string
  user: string
  /** The names of the body's `tools` (native function calling). */
  tools: string[]
  /** The results of tool calls sent back (`role: 'tool'`). */
  toolResults: string[]
}

export type GatewayReply = { text: string } | { call: { name: string; args: object } }

export interface GatewayOptions {
  /** The ids of `/compat/models`. */
  models: readonly string[]
  script: (call: GatewayChat) => GatewayReply
  /** The transcript Whisper answers with. */
  heard?: string
}

export interface Gateway {
  /** The gateway's base: `http://127.0.0.1:<port>`. */
  url: string
  requests: GatewayRequest[]
  chats: GatewayChat[]
  /** What the picture models answer with (set by the test: a PNG or a JPEG). */
  picture: Uint8Array
  /** What Aura answers with. */
  audio: Uint8Array
  /** Workers AI models (`@cf/…`) that are retired: 410 on both routes. */
  deprecated: Set<string>
  /** Workers AI models (`@cf/…`) behind a licence not accepted: 403, code 5016. */
  gated: Set<string>
  /** The chats refused for a content that is not a string (a Workers AI model takes no parts). */
  refused: string[]
  close: () => Promise<void>
}

const readBody = (req: IncomingMessage): Promise<string> =>
  new Promise((ok, ko) => {
    const parts: Buffer[] = []
    req.on('data', (c: Buffer) => parts.push(c))
    req.on('end', () => ok(Buffer.concat(parts).toString('utf8')))
    req.on('error', ko)
  })

const stageOf = (system: string): GatewayChat['stage'] =>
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

const aiGatewayError = (code: number, message: string) => ({
  success: false,
  result: [],
  messages: [],
  error: [{ code, message }],
  name: 'AiGatewayError',
  internalCode: code,
})

export const startGateway = async (options: GatewayOptions): Promise<Gateway> => {
  const requests: GatewayRequest[] = []
  const chats: GatewayChat[] = []
  const state = {
    picture: new Uint8Array(),
    audio: new Uint8Array(),
    deprecated: new Set<string>(),
    gated: new Set<string>(),
    refused: [] as string[],
  }

  const send = (res: ServerResponse, status: number, type: string, body: string | Buffer) => {
    res.writeHead(status, { 'content-type': type, 'access-control-allow-origin': '*' })
    res.end(body)
  }
  const json = (res: ServerResponse, status: number, body: unknown) =>
    send(res, status, 'application/json', JSON.stringify(body))
  const workers = (res: ServerResponse, result: unknown) =>
    json(res, 200, { result, success: true, errors: [], messages: [] })

  /** A refusal of Workers AI as `/compat` passes it on: the error at the top of the body. */
  const aiError = (res: ServerResponse, status: number, code: number, message: string) =>
    json(res, status, {
      name: 'AiError',
      internalCode: code,
      httpCode: status,
      message: `AiError: ${message}`,
    })

  const chat = (res: ServerResponse, body: Record<string, unknown>) => {
    const messages = (body.messages ?? []) as { role: string; content?: unknown }[]
    const asked = String(body.model ?? '')
    if (asked.startsWith('workers-ai/')) {
      const model = asked.slice('workers-ai/'.length)
      if (!model.startsWith('@'))
        return aiError(res, 400, 5007, `No such model: No such model ${model} or task`)
      if (state.deprecated.has(model))
        return aiError(res, 410, 5028, `Model has been deprecated: ${model} was deprecated`)
      if (state.gated.has(model))
        return aiError(
          res,
          403,
          5016,
          `Model Agreement: Prior to using this model, you must submit the prompt 'agree'. By submitting ‘agree’, you hereby agree to the ${model.split('/').pop()} Community License and Acceptable Use Policy`,
        )
      const at = messages.findIndex((m) => typeof m.content !== 'string')
      if (at !== -1) {
        state.refused.push(JSON.stringify(messages[at]))
        return aiError(
          res,
          400,
          8001,
          `Bad input: Error: oneOf at '/' not met, 0 matches: required properties at '/' are 'prompt', Type mismatch of '/messages/${at}/content'`,
        )
      }
    }
    const of = (role: string) =>
      messages.filter((m) => m.role === role).map((m) => textOf(m.content))
    const system = of('system').join('\n')
    const call: GatewayChat = {
      stage: stageOf(system),
      model: String(body.model ?? ''),
      system,
      user: of('user').join('\n'),
      tools: ((body.tools ?? []) as { function?: { name?: string } }[]).map(
        (t) => t.function?.name ?? '',
      ),
      toolResults: of('tool'),
    }
    chats.push(call)
    const reply = options.script(call)
    const message =
      'text' in reply
        ? { role: 'assistant', content: reply.text }
        : {
            role: 'assistant',
            content: null,
            tool_calls: [
              {
                index: 0,
                id: `call_${chats.length}`,
                type: 'function',
                function: { name: reply.call.name, arguments: JSON.stringify(reply.call.args) },
              },
            ],
          }
    const finish = 'text' in reply ? 'stop' : 'tool_calls'
    const usage = { prompt_tokens: 900, completion_tokens: 30, total_tokens: 930 }
    const head = { id: 'chatcmpl-gateway', created: 1, model: call.model }
    if (body.stream !== true)
      return json(res, 200, {
        ...head,
        object: 'chat.completion',
        choices: [{ index: 0, message, finish_reason: finish }],
        usage,
      })
    const chunk = (choices: unknown[], more: object = {}) =>
      `data: ${JSON.stringify({ ...head, object: 'chat.completion.chunk', choices, ...more })}\n\n`
    send(
      res,
      200,
      'text/event-stream',
      chunk([{ index: 0, delta: message, finish_reason: null }]) +
        chunk([{ index: 0, delta: {}, finish_reason: finish }], { usage }) +
        'data: [DONE]\n\n',
    )
  }

  const native = (res: ServerResponse, model: string, body: Record<string, unknown> | null) => {
    if (!body) return json(res, 400, aiGatewayError(7003, 'This route needs a JSON request body.'))
    if (state.deprecated.has(model))
      return json(res, 410, {
        result: null,
        success: false,
        errors: [{ code: 5028, message: `AiError: Model has been deprecated: ${model}` }],
        messages: [],
      })
    if (model === '@cf/black-forest-labs/flux-1-schnell')
      return workers(res, { image: Buffer.from(state.picture).toString('base64'), usage: {} })
    if (model === '@cf/leonardo/phoenix-1.0')
      return send(res, 200, 'image/png', Buffer.from(state.picture))
    if (model.startsWith('@cf/deepgram/aura-'))
      return send(res, 200, 'audio/mpeg', Buffer.from(state.audio))
    if (model === '@cf/openai/whisper-large-v3-turbo')
      return workers(res, {
        text: options.heard ?? 'Hello, this is a short test.',
        transcription_info: { language: 'en', duration: 1.2 },
        word_count: 6,
        segments: [],
      })
    return json(res, 400, {
      result: null,
      success: false,
      errors: [{ code: 5007, message: `AiError: No such model ${model} or task` }],
      messages: [],
    })
  }

  const server = createServer(async (req, res) => {
    const text = await readBody(req)
    const path = new URL(req.url ?? '/', 'http://x').pathname
    requests.push({ method: req.method ?? '', path, headers: req.headers, body: text })
    if (req.method === 'OPTIONS') {
      res.writeHead(200, {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET, POST',
        'access-control-allow-headers':
          req.headers['access-control-request-headers'] ?? 'content-type',
      })
      return res.end()
    }
    if (
      req.headers['cf-access-client-id'] !== ACCESS_ID ||
      req.headers['cf-access-client-secret'] !== ACCESS_SECRET
    )
      return send(res, 403, 'text/plain', 'Forbidden by Cloudflare Access')
    let body: Record<string, unknown> | null = null
    try {
      body = JSON.parse(text) as Record<string, unknown>
    } catch {
      body = null
    }
    if (req.method === 'GET' && path === '/compat/models')
      return json(res, 200, {
        object: 'list',
        data: options.models.map((id) => ({ id, object: 'model', owned_by: id.split('/')[0] })),
      })
    if (req.method === 'POST' && path === '/compat/chat/completions') return chat(res, body ?? {})
    if (path.startsWith('/compat/'))
      return json(
        res,
        400,
        aiGatewayError(
          2019,
          `Compatibility endpoint: ${path.slice('/compat/'.length)} is not supported.`,
        ),
      )
    if (req.method === 'POST' && path.startsWith('/workers-ai/'))
      return native(res, path.slice('/workers-ai/'.length), body)
    return json(res, 404, aiGatewayError(2000, 'Not found'))
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  const { port } = server.address() as AddressInfo
  return Object.assign(state, {
    url: `http://127.0.0.1:${port}`,
    requests,
    chats,
    close: () =>
      new Promise<void>((ok) => {
        server.closeAllConnections()
        server.close(() => ok())
      }),
  })
}
