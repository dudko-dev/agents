// A scripted Anthropic Messages API (a `fetch`) that checks thinking blocks the way the real API
// does under preserved thinking: each block's `signature` binds it to the conversation before it
// (the system prompt, the tools, every earlier message - thinking blocks themselves left out,
// cache markers ignored), and a request that sends a block back after that prefix changed is a
// 400 with the API's own words. In MANUAL mode (`thinking: { type: 'enabled' }`) the final assistant
// turn - the tool-use turn being continued - must also start with a thinking block; adaptive mode
// (and no `thinking` at all) relaxes that, as the API does. Each answer is one round of the script: thinking, then a tool
// call or the final text. Streamed (SSE) or not, as asked.
//
// The SAME file in packages/agent/tests/helpers and packages/agent-web/tests/helpers.
import { createHash } from 'node:crypto'

export type AnthropicTurn =
  { tool: { name: string; input: Record<string, unknown> } } | { text: string }

type Block = Record<string, unknown> & { type: string }
interface Message {
  role: string
  content: string | Block[]
}
interface Body {
  model: string
  system?: unknown
  tools?: { name: string }[]
  messages: Message[]
  stream?: boolean
  thinking?: { type?: string }
}

const withoutCache = (value: unknown): unknown =>
  JSON.parse(JSON.stringify(value), (key, v: unknown) => (key === 'cache_control' ? undefined : v))

const isThinking = (b: Block): boolean => b.type === 'thinking' || b.type === 'redacted_thinking'

const contentOf = (m: Message): Block[] =>
  typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content

/** What a block at `messages[k].content[j]` is bound to. */
const prefixOf = (body: Body, k: number, j: number): string => {
  const messages = body.messages.slice(0, k).map((m) => ({
    role: m.role,
    content: contentOf(m).filter((b) => !isThinking(b)),
  }))
  const own = contentOf(body.messages[k]!)
    .slice(0, j)
    .filter((b) => !isThinking(b))
  return JSON.stringify(
    withoutCache({
      system: body.system ?? null,
      tools: (body.tools ?? []).map((t) => t.name).sort(),
      messages: [...messages, { role: 'assistant', content: own }],
    }),
  )
}

const sign = (prefix: string): string => createHash('sha256').update(prefix).digest('base64')

export interface ScriptedAnthropic {
  fetch: typeof fetch
  /** Every request body, in order. */
  requests: Body[]
  /** The 400s it answered (a block bound to another conversation). */
  refused: string[]
}

export const scriptedAnthropic = (
  script: (round: number, body: Body) => AnthropicTurn,
): ScriptedAnthropic => {
  const requests: Body[] = []
  const refused: string[] = []
  const refuse = (message: string): Response => {
    refused.push(message)
    return new Response(
      JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message } }),
      { status: 400, headers: { 'content-type': 'application/json' } },
    )
  }
  const fetchImpl = async (
    _input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> => {
    const body = JSON.parse(String(init?.body)) as Body
    requests.push(body)
    // Manual mode: the final assistant turn starts with its thinking.
    if (body.thinking?.type === 'enabled') {
      const k = body.messages.map((m) => m.role).lastIndexOf('assistant')
      const first = k >= 0 ? contentOf(body.messages[k]!)[0] : undefined
      if (first && !isThinking(first)) {
        return refuse(
          `messages.${k}.content.0.type: Expected \`thinking\` or \`redacted_thinking\`, but found \`${first.type}\`. When \`thinking\` is enabled, a final \`assistant\` message must start with a thinking block.`,
        )
      }
    }
    // The check: every thinking block sent back must be bound to this conversation's prefix.
    for (let k = 0; k < body.messages.length; k++) {
      const m = body.messages[k]!
      if (m.role !== 'assistant') continue
      const blocks = contentOf(m)
      for (let j = 0; j < blocks.length; j++) {
        const b = blocks[j]!
        if (b.type !== 'thinking') continue
        if (b.signature !== sign(prefixOf(body, k, j))) {
          return refuse(
            `messages.${k}.content.${j}: Invalid \`signature\` in \`thinking\` block. The block is bound to a different conversation.`,
          )
        }
      }
    }
    const round = requests.length - refused.length
    const turn = script(round, body)
    // The answer's thinking is bound to the request as sent, plus nothing before it in its turn.
    const signature = sign(
      prefixOf(
        { ...body, messages: [...body.messages, { role: 'assistant', content: [] }] },
        body.messages.length,
        0,
      ),
    )
    const thinking = { type: 'thinking', thinking: `Round ${round}: thinking it over.`, signature }
    const second: Block =
      'tool' in turn
        ? { type: 'tool_use', id: `toolu_${round}`, name: turn.tool.name, input: turn.tool.input }
        : { type: 'text', text: turn.text }
    const stop = 'tool' in turn ? 'tool_use' : 'end_turn'
    const usage = { input_tokens: 100, output_tokens: 20 }
    if (!body.stream) {
      return Response.json({
        id: `msg_${round}`,
        type: 'message',
        role: 'assistant',
        model: body.model,
        content: [thinking, second],
        stop_reason: stop,
        stop_sequence: null,
        usage,
      })
    }
    const events: unknown[] = [
      {
        type: 'message_start',
        message: {
          id: `msg_${round}`,
          type: 'message',
          role: 'assistant',
          model: body.model,
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: 100, output_tokens: 1 },
        },
      },
      {
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'thinking', thinking: '', signature: '' },
      },
      {
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'thinking_delta', thinking: thinking.thinking },
      },
      { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature } },
      { type: 'content_block_stop', index: 0 },
      ...('tool' in turn
        ? [
            {
              type: 'content_block_start',
              index: 1,
              content_block: {
                type: 'tool_use',
                id: `toolu_${round}`,
                name: turn.tool.name,
                input: {},
              },
            },
            {
              type: 'content_block_delta',
              index: 1,
              delta: { type: 'input_json_delta', partial_json: JSON.stringify(turn.tool.input) },
            },
          ]
        : [
            { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
            {
              type: 'content_block_delta',
              index: 1,
              delta: { type: 'text_delta', text: turn.text },
            },
          ]),
      { type: 'content_block_stop', index: 1 },
      {
        type: 'message_delta',
        delta: { stop_reason: stop, stop_sequence: null },
        usage: { output_tokens: 20 },
      },
      { type: 'message_stop' },
    ]
    const text = events
      .map((e) => `event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`)
      .join('')
    return new Response(text, { status: 200, headers: { 'content-type': 'text/event-stream' } })
  }
  return { fetch: fetchImpl as typeof fetch, requests, refused }
}
