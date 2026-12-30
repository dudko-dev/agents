// The conformance model: a scripted OpenAI-compatible Chat Completions endpoint on loopback, driven
// by the RULES of a scenario (conformance/scenarios/*.json) - so a gateway in any language, whose
// agent is pointed at it, gets the same answers. No judgement, no key, no network.
//
// A rule says WHEN (the shape of the request: a structured-output call, how many tool results the
// conversation carries, what the last user message says) and what to REPLY (text, tool calls, a
// JSON body). The first rule that matches answers; `hold` keeps the answer back until the runner
// releases it (a call still open while the test acts: a steering message, a stop).
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { trimSlashes } from './trim-slashes.ts'

// Which stage of a planning agent a request is, by the role its system prompt gives the model
// (the cores' own markers, case-insensitive): "You are the Planner / Executor / Replanner /
// Synthesizer"; `summary` - a compaction call ("You compress ...", "Summarize ..."); `other` -
// anything else (a router, a triage).
export type ModelStage = 'planner' | 'executor' | 'replanner' | 'synthesizer' | 'summary' | 'other'

export const stageOf = (req: IChatRequest): ModelStage => {
  const system = (req.messages ?? [])
    .filter((m) => m.role === 'system')
    .map((m) => textOf(m.content))
    .join('\n')
    .toLowerCase()
  if (system.includes('you are the replanner')) return 'replanner'
  if (system.includes('you are the planner')) return 'planner'
  if (system.includes('you are the executor')) return 'executor'
  if (system.includes('you are the synthesizer')) return 'synthesizer'
  if (system.includes('you compress') || system.startsWith('summarize')) return 'summary'
  return 'other'
}

export interface IModelWhen {
  // The stage the request is (stageOf).
  stage?: ModelStage
  // The request asks for structured output (`response_format.type` is `json_schema` or
  // `json_object`).
  structured?: boolean
  // How many tool results (`role: 'tool'`) the conversation carries.
  toolResults?: number
  // ...at least this many.
  minToolResults?: number
  // The request offers a tool of this name.
  offersTool?: string
  // Some user message of the conversation contains this text.
  userIncludes?: string
  // The request's `reasoning_effort` (the thinking the run asked for: a turn's `thinking`);
  // `null` = the request carries none.
  reasoningEffort?: string | null
}

export interface IModelReply {
  text?: string
  json?: unknown
  toolCalls?: { name: string; args: unknown }[]
  // Answer only once the runner releases the model (`releaseModel`).
  hold?: boolean
  // End the answer as a model its output cap cut off does (`finish_reason: 'length'`).
  cutOff?: boolean
}

export interface IModelRule {
  when?: IModelWhen
  reply: IModelReply
}

export interface IModelScript {
  rules: IModelRule[]
  // When no rule matches (default: a plain text answer).
  fallback?: IModelReply
}

export interface IChatRequest {
  model?: string
  stream?: boolean
  messages?: { role: string; content: unknown; tool_call_id?: string }[]
  tools?: { function?: { name?: string } }[]
  response_format?: { type?: string }
  reasoning_effort?: string
}

const textOf = (content: unknown): string =>
  typeof content === 'string' ? content : JSON.stringify(content ?? '')

export const matchesWhen = (req: IChatRequest, when: IModelWhen | undefined): boolean => {
  if (!when) return true
  const messages = req.messages ?? []
  const toolResults = messages.filter((m) => m.role === 'tool').length
  const structured =
    req.response_format?.type === 'json_schema' || req.response_format?.type === 'json_object'
  if (when.structured !== undefined && when.structured !== structured) return false
  if (when.stage !== undefined && when.stage !== stageOf(req)) return false
  if (when.toolResults !== undefined && when.toolResults !== toolResults) return false
  if (when.minToolResults !== undefined && toolResults < when.minToolResults) return false
  if (
    when.offersTool !== undefined &&
    !(req.tools ?? []).some((t) => t.function?.name === when.offersTool)
  ) {
    return false
  }
  if (
    when.reasoningEffort !== undefined &&
    (req.reasoning_effort ?? null) !== when.reasoningEffort
  ) {
    return false
  }
  if (
    when.userIncludes !== undefined &&
    !messages.some((m) => m.role === 'user' && textOf(m.content).includes(when.userIncludes!))
  ) {
    return false
  }
  return true
}

export const replyFor = (script: IModelScript, req: IChatRequest): IModelReply =>
  script.rules.find((r) => matchesWhen(req, r.when))?.reply ??
  script.fallback ?? { text: 'The conformance model has no rule for this request.' }

const HEAD = { id: 'chatcmpl-conformance', created: 1, model: 'conformance' }
const USAGE = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }
const sse = (payload: unknown): string => `data: ${JSON.stringify(payload)}\n\n`
const chunk = (delta: unknown, finish: string | null = null) =>
  sse({
    ...HEAD,
    object: 'chat.completion.chunk',
    choices: [{ index: 0, delta, finish_reason: finish }],
  })

const contentOf = (reply: IModelReply): string =>
  reply.json !== undefined ? JSON.stringify(reply.json) : (reply.text ?? '')

const streamBody = (reply: IModelReply): string => {
  const parts = [chunk({ role: 'assistant' })]
  if (reply.toolCalls?.length) {
    reply.toolCalls.forEach((call, index) => {
      // A real provider splits a call: id and name first, then the arguments in pieces.
      parts.push(
        chunk({
          tool_calls: [
            {
              index,
              id: `call_${index}`,
              type: 'function',
              function: { name: call.name, arguments: '' },
            },
          ],
        }),
      )
      const args = JSON.stringify(call.args ?? {})
      const half = Math.ceil(args.length / 2)
      for (const piece of [args.slice(0, half), args.slice(half)]) {
        parts.push(chunk({ tool_calls: [{ index, function: { arguments: piece } }] }))
      }
    })
    parts.push(chunk({}, 'tool_calls'))
  } else {
    const text = contentOf(reply)
    const size = Math.max(1, Math.ceil(text.length / 3))
    for (let i = 0; i < text.length; i += size)
      parts.push(chunk({ content: text.slice(i, i + size) }))
    parts.push(chunk({}, reply.cutOff ? 'length' : 'stop'))
  }
  parts.push(sse({ ...HEAD, object: 'chat.completion.chunk', choices: [], usage: USAGE }))
  parts.push('data: [DONE]\n\n')
  return parts.join('')
}

const jsonBody = (reply: IModelReply): string =>
  JSON.stringify({
    ...HEAD,
    object: 'chat.completion',
    choices: [
      {
        index: 0,
        message: reply.toolCalls?.length
          ? {
              role: 'assistant',
              content: null,
              tool_calls: reply.toolCalls.map((call, index) => ({
                id: `call_${index}`,
                type: 'function',
                function: { name: call.name, arguments: JSON.stringify(call.args ?? {}) },
              })),
            }
          : { role: 'assistant', content: contentOf(reply) },
        finish_reason: reply.toolCalls?.length ? 'tool_calls' : reply.cutOff ? 'length' : 'stop',
      },
    ],
    usage: USAGE,
  })

export interface IScriptedModel {
  // `<origin>/v1`: what an OpenAI-compatible client takes as its base URL.
  baseURL: string
  // The scenario's rules from now on; the request log and the holds start again.
  use: (script: IModelScript) => void
  // Requests of the current script so far (held ones included).
  requests: () => IChatRequest[]
  // Resolves once the current script has seen `n` requests.
  waitForRequests: (n: number, timeoutMs: number) => Promise<void>
  // Lets every held answer go (and the ones held later go at once).
  release: () => void
  close: () => Promise<void>
}

// Listens on `port` (0: any) of 127.0.0.1. `path`: the base path the client was given (`/v1`).
export const startScriptedModel = async (
  o: { port?: number; host?: string; basePath?: string } = {},
): Promise<IScriptedModel> => {
  let script: IModelScript = { rules: [] }
  let log: IChatRequest[] = []
  let released = false
  let held: (() => void)[] = []
  let waiters: { n: number; done: () => void }[] = []
  const basePath = trimSlashes(o.basePath ?? '/v1')

  const answer = (res: ServerResponse, req: IChatRequest, reply: IModelReply): void => {
    if (res.destroyed) return
    if (req.stream) {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
      res.end(streamBody(reply))
    } else {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(jsonBody(reply))
    }
  }

  const server: Server = createServer((request: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = []
    request.on('data', (c: Buffer) => chunks.push(c))
    request.on('end', () => {
      const path = (request.url ?? '').split('?')[0] ?? ''
      if (request.method === 'GET' && path === `${basePath}/models`) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ object: 'list', data: [{ id: 'conformance', object: 'model' }] }))
        return
      }
      if (request.method !== 'POST' || path !== `${basePath}/chat/completions`) {
        res.writeHead(404, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: { message: 'not found' } }))
        return
      }
      let req: IChatRequest
      try {
        req = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as IChatRequest
      } catch {
        res.writeHead(400).end()
        return
      }
      log.push(req)
      for (const w of waiters.filter((x) => log.length >= x.n)) w.done()
      waiters = waiters.filter((x) => log.length < x.n)
      const reply = replyFor(script, req)
      if (reply.hold && !released) {
        held.push(() => answer(res, req, reply))
      } else {
        answer(res, req, reply)
      }
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(o.port ?? 0, o.host ?? '127.0.0.1', () => resolve())
  })
  const { port } = server.address() as AddressInfo
  return {
    baseURL: `http://${o.host ?? '127.0.0.1'}:${port}${basePath}`,
    use: (next) => {
      for (const h of held) h()
      script = next
      log = []
      held = []
      released = false
    },
    requests: () => [...log],
    waitForRequests: (n, timeoutMs) =>
      new Promise<void>((resolve, reject) => {
        if (log.length >= n) return resolve()
        const timer = setTimeout(
          () =>
            reject(new Error(`the model saw ${log.length} of ${n} requests in ${timeoutMs} ms`)),
          timeoutMs,
        )
        waiters.push({
          n,
          done: () => {
            clearTimeout(timer)
            resolve()
          },
        })
      }),
    release: () => {
      released = true
      const h = held
      held = []
      for (const go of h) go()
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}
