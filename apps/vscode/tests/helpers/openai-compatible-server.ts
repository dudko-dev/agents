// A scripted OpenAI-compatible server on loopback - a REAL HTTP server, what Ollama (or LM Studio,
// llama.cpp's `llama-server`, vLLM) is on the person's computer, in the shapes Ollama's
// OpenAI-compatibility docs give: `GET /v1/models` (`owned_by: "library"`), `POST
// /v1/chat/completions` (streamed when asked, `stream_options.include_usage`, `tools` and
// `tool_calls`), `POST /v1/embeddings` (`input` a string or an array of strings). Every request is
// recorded. The chat's answers come from `script`, routed by the stage's role phrase in the system
// message, as `scripted-model.ts` does; the tests' copy of `apps/app/e2e/local-llm.ts`, with
// native tool calls and embeddings added.
import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'

export type ServerStage = 'planner' | 'replanner' | 'synthesizer' | 'executor' | 'other'

export interface ServerRequest {
  method: string
  path: string
  authorization: string | undefined
  body: Record<string, unknown> | undefined
}

export interface ServerCall {
  stage: ServerStage
  model: string
  system: string
  user: string
  stream: boolean
  /** The tool names offered (`tools[].function.name`); empty when none were. */
  tools: string[]
  /** The tool results so far (the `tool` messages' content), in order. */
  toolResults: string[]
  body: Record<string, unknown>
}

export type ServerReply =
  | {
      text: string
      /** The model's thoughts (`reasoning_content`), before the answer. */
      reasoning?: string
      /** The output limit ended the answer (`finish_reason: 'length'`). */
      cutOff?: boolean
    }
  | { toolCalls: { name: string; arguments: Record<string, unknown> }[] }

export interface OpenAiCompatibleServer {
  /** The base URL, as the person types it for Ollama: `http://127.0.0.1:<port>/v1`. */
  url: string
  requests: ServerRequest[]
  calls: ServerCall[]
  /** The embeddings requests' `input`, as arrays. */
  embedded: string[][]
  close: () => Promise<void>
}

const stageOf = (system: string): ServerStage =>
  system.includes('You are the Planner')
    ? 'planner'
    : system.includes('You are the Replanner')
      ? 'replanner'
      : system.includes('You are the Synthesizer')
        ? 'synthesizer'
        : system.includes('Executor')
          ? 'executor'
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

/** A vector of `dims` numbers for a text: the same text, the same vector (unit length). */
export const vectorOf = (text: string, dims = 8): number[] => {
  const v = Array.from({ length: dims }, (_, i) => {
    let h = 2166136261 ^ i
    for (const ch of text) h = Math.imul(h ^ ch.charCodeAt(0), 16777619)
    return ((h >>> 0) % 1000) / 1000 + 0.001
  })
  const norm = Math.hypot(...v)
  return v.map((x) => x / norm)
}

export const startOpenAiCompatibleServer = async (options: {
  models?: string[]
  script: (call: ServerCall) => ServerReply
}): Promise<OpenAiCompatibleServer> => {
  const requests: ServerRequest[] = []
  const calls: ServerCall[] = []
  const embedded: string[][] = []
  const models = options.models ?? []
  let made = 0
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
      authorization: req.headers.authorization,
      body,
    })
    const json = (status: number, payload: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(payload))
    }
    if (req.method === 'GET' && path === '/v1/models') {
      return json(200, {
        object: 'list',
        data: models.map((id) => ({
          id,
          object: 'model',
          created: 1764000000,
          owned_by: 'library',
        })),
      })
    }
    if (req.method === 'POST' && path === '/v1/embeddings') {
      const input = body?.input
      const values = typeof input === 'string' ? [input] : Array.isArray(input) ? input : undefined
      if (!values || !values.every((v) => typeof v === 'string')) {
        return json(400, { error: { message: 'invalid input type' } })
      }
      embedded.push(values as string[])
      return json(200, {
        object: 'list',
        data: (values as string[]).map((v, index) => ({
          object: 'embedding',
          embedding: vectorOf(v),
          index,
        })),
        model: String(body?.model ?? ''),
        usage: { prompt_tokens: values.length, total_tokens: values.length },
      })
    }
    if (req.method !== 'POST' || path !== '/v1/chat/completions') {
      return json(404, { error: { message: '404 page not found' } })
    }
    const messages = (body?.messages ?? []) as {
      role: string
      content?: unknown
      tool_calls?: unknown
    }[]
    const system = messages
      .filter((m) => m.role === 'system')
      .map((m) => textOf(m.content))
      .join('\n')
    const call: ServerCall = {
      stage: stageOf(system),
      model: String(body?.model ?? ''),
      system,
      user: messages
        .filter((m) => m.role === 'user')
        .map((m) => textOf(m.content))
        .join('\n'),
      stream: body?.stream === true,
      tools: ((body?.tools ?? []) as { function?: { name?: string } }[]).map((t) =>
        String(t.function?.name),
      ),
      toolResults: messages.filter((m) => m.role === 'tool').map((m) => textOf(m.content)),
      body: body ?? {},
    }
    calls.push(call)
    const reply = options.script(call)
    const usage = { prompt_tokens: 500, completion_tokens: 20, total_tokens: 520 }
    const head = { id: `chatcmpl-${++made}`, created: 1764000000, model: call.model }
    const toolCalls =
      'toolCalls' in reply
        ? reply.toolCalls.map((c, index) => ({
            index,
            id: `call_${made}_${index}`,
            type: 'function',
            function: { name: c.name, arguments: JSON.stringify(c.arguments) },
          }))
        : undefined
    const finish = toolCalls ? 'tool_calls' : 'cutOff' in reply && reply.cutOff ? 'length' : 'stop'
    const thoughts = 'reasoning' in reply ? reply.reasoning : undefined
    if (!call.stream) {
      return json(200, {
        ...head,
        object: 'chat.completion',
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: 'text' in reply ? reply.text : '',
              ...(thoughts ? { reasoning_content: thoughts } : {}),
              ...(toolCalls ? { tool_calls: toolCalls.map(({ index: _, ...c }) => c) } : {}),
            },
            finish_reason: finish,
          },
        ],
        usage,
      })
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const chunk = (choices: unknown[], more: object = {}) =>
      `data: ${JSON.stringify({ ...head, object: 'chat.completion.chunk', choices, ...more })}\n\n`
    if (thoughts) {
      res.write(
        chunk([
          {
            index: 0,
            delta: { role: 'assistant', reasoning_content: thoughts },
            finish_reason: null,
          },
        ]),
      )
    }
    if ('text' in reply) {
      // In pieces, as a model streams.
      const third = Math.max(1, Math.ceil(reply.text.length / 3))
      for (let i = 0; i < reply.text.length; i += third) {
        res.write(
          chunk([
            {
              index: 0,
              delta: { role: 'assistant', content: reply.text.slice(i, i + third) },
              finish_reason: null,
            },
          ]),
        )
      }
    } else {
      // Ollama sends each tool call whole, in one delta.
      res.write(
        chunk([
          {
            index: 0,
            delta: { role: 'assistant', content: '', tool_calls: toolCalls },
            finish_reason: null,
          },
        ]),
      )
    }
    const includeUsage =
      (body?.stream_options as { include_usage?: boolean } | undefined)?.include_usage === true
    res.write(chunk([{ index: 0, delta: {}, finish_reason: finish }]))
    if (includeUsage) res.write(chunk([], { usage }))
    res.end('data: [DONE]\n\n')
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}/v1`,
    requests,
    calls,
    embedded,
    close: () =>
      new Promise<void>((ok) => {
        server.closeAllConnections()
        server.close(() => ok())
      }),
  }
}
