import { createServer, type IncomingHttpHeaders } from 'node:http'
import type { AddressInfo } from 'node:net'

// Local imitations of the decision APIs, each in the shape its vendor documents and its AI SDK
// provider parses (read 2026-12-08), on ONE loopback server routed by path:
//   /v1beta/decisions          Google's Decisions API (gemini-decision-1)
//   /v1/decisions              OpenAI's Decisions API (gpt-6-luna)
//   /api/alpha/decisions       OpenRouter's Decisions API (typesafe/jev-...)
//   /v1/systemone              TypeSafe's System One API (jev-latest)
//   /v1/chat/completions       an OpenAI-compatible server with logprobs (llama.cpp, vLLM)
// The SAME file in both cores (the Node package's tests/decision-provider.test.ts compares them).
// No real API, no key.

export type DecisionVendor = 'google' | 'openai' | 'openrouter' | 'typesafe'

export interface ISeenRequest {
  path: string
  method: string
  headers: IncomingHttpHeaders
  body: Record<string, unknown>
}

export interface IReply {
  status?: number
  headers?: Record<string, string>
  body?: unknown
}

export const startDecisionServer = async (reply: (req: ISeenRequest) => IReply) => {
  const requests: ISeenRequest[] = []
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8')
      let body: Record<string, unknown> = {}
      try {
        body = text ? (JSON.parse(text) as Record<string, unknown>) : {}
      } catch {
        // not JSON: recorded as empty
      }
      const seen: ISeenRequest = {
        path: req.url ?? '',
        method: req.method ?? '',
        headers: req.headers,
        body,
      }
      requests.push(seen)
      const { status = 200, headers = {}, body: out } = reply(seen)
      res.writeHead(status, { 'content-type': 'application/json', ...headers })
      res.end(out === undefined ? '' : JSON.stringify(out))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  const origin = `http://127.0.0.1:${port}`
  return {
    origin,
    // The base each spec takes as `baseURL`.
    base: {
      google: `${origin}/v1beta`,
      openai: `${origin}/v1`,
      openrouter: `${origin}/api/alpha`,
      typesafe: `${origin}/v1`,
      'openai-compatible': `${origin}/v1`,
    },
    requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

// The path each vendor's provider posts to.
export const DECISION_PATHS: Record<DecisionVendor | 'openai-compatible', string> = {
  google: '/v1beta/decisions',
  openai: '/v1/decisions',
  openrouter: '/api/alpha/decisions',
  typesafe: '/v1/systemone',
  'openai-compatible': '/v1/chat/completions',
}

const top = (probabilities: Record<string, number>): [string, number] =>
  Object.entries(probabilities).sort((a, b) => b[1] - a[1])[0]

// A documented answer to the one question the cores ask (its key is 'decision').
export const vendorAnswer = (
  vendor: DecisionVendor,
  probabilities: Record<string, number>,
): unknown => {
  const [choice, confidence] = top(probabilities)
  switch (vendor) {
    case 'google':
      return {
        answers: { decision: { type: 'choice', choice, probabilities, confidence } },
        usage: { total_input_tokens: 100, total_output_tokens: 0, total_tokens: 100 },
      }
    case 'openai':
      return {
        model: 'gpt-6-luna',
        answers: [
          {
            type: 'choice',
            name: 'decision',
            choice,
            confidence,
            probabilities: Object.entries(probabilities).map(([value, probability]) => ({
              value,
              probability,
            })),
          },
        ],
        usage: { input_tokens: 100, output_tokens: 0, total_tokens: 100 },
      }
    case 'openrouter':
      return {
        id: 'dec-1',
        model: 'typesafe/jev-1.13-20260917',
        provider: 'TypeSafe',
        answers: { decision: { type: 'choice', choice, probabilities, confidence } },
        usage: { input_tokens: 100, output_tokens: 0, cost: 0.00001 },
      }
    case 'typesafe':
      return {
        model: 'jev-latest',
        answers: { decision: { type: 'choice', choice, probabilities, confidence } },
        usage: { input_tokens: 100, output_tokens: 0 },
      }
  }
}

// A chat completion cut to one token, with the first token's alternatives (chat shape).
// `alternatives`: [token, probability] - the first is the token generated.
export const logprobsAnswer = (alternatives: [string, number][]): unknown => ({
  id: 'chatcmpl-1',
  object: 'chat.completion',
  choices: [
    {
      index: 0,
      message: { role: 'assistant', content: alternatives[0][0] },
      finish_reason: 'length',
      logprobs: {
        content: [
          {
            token: alternatives[0][0],
            logprob: Math.log(alternatives[0][1]),
            top_logprobs: alternatives.map(([token, p]) => ({ token, logprob: Math.log(p) })),
          },
        ],
      },
    },
  ],
  usage: { prompt_tokens: 120, completion_tokens: 1, total_tokens: 121 },
})

// The same server without logprobs (a server or model that does not return them).
export const plainAnswer = (text: string): unknown => ({
  id: 'chatcmpl-2',
  object: 'chat.completion',
  choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'length' }],
  usage: { prompt_tokens: 120, completion_tokens: 1, total_tokens: 121 },
})
