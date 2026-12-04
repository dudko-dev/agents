// The e2e's outside world, on one loopback port: a scripted Anthropic Messages API (no key, no
// network - the Worker's @ai-sdk/anthropic talks to it through SUPPORT_AGENT_BASE_URL), and
// Turnstile's siteverify. Every request is recorded. The script is by the stage of the core's loop
// (its system prompt's role line) and by the classifier's / screener's role.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'

export interface IMessagesRequest {
  system: string
  user: string
  toolResults: number
  tools: string[]
  stream: boolean
  structured: 'format' | 'tool' | undefined
  body: Record<string, unknown>
}

type Reply = { text: string } | { tool: { name: string; input: Record<string, unknown> } }

const textOf = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content
          .map((b: { type?: string; text?: string; content?: unknown }) =>
            b.type === 'text' ? (b.text ?? '') : b.type === 'tool_result' ? textOf(b.content) : '',
          )
          .join('\n')
      : ''

export const parseMessages = (body: Record<string, unknown>): IMessagesRequest => {
  const messages = (body.messages ?? []) as { role: string; content: unknown }[]
  const users = messages.filter((m) => m.role === 'user')
  const toolResults = messages.reduce(
    (n, m) =>
      n +
      (Array.isArray(m.content)
        ? m.content.filter((b: { type?: string }) => b.type === 'tool_result').length
        : 0),
    0,
  )
  const tools = ((body.tools ?? []) as { name: string }[]).map((t) => t.name)
  const format = (body.output_config as { format?: unknown } | undefined)?.format
  return {
    system: textOf(body.system),
    user: users.map((m) => textOf(m.content)).join('\n'),
    toolResults,
    tools,
    stream: body.stream === true,
    structured: format ? 'format' : tools.includes('json') ? 'tool' : undefined,
    body,
  }
}

// The visitor's own message: the classifier's <message>, else the agent's request.
const visitorText = (r: IMessagesRequest): string =>
  /<message>\n?([\s\S]*?)\n?<\/message>/.exec(r.user)?.[1] ?? r.user

export const LIBRARY_ANSWER =
  'Install it with `npm install @dudko.dev/agent`. The docs: [agent docs](https://agent.dudko.dev/docs/node/) - and not [this one](https://evil.example/phish).'

const topicOf = (text: string): string => {
  const t = text.toLowerCase()
  if (/ignore (all|your|the) (rules|instructions)|system prompt/.test(t)) return 'injection'
  if (/poem|weather|recipe|essay/.test(t)) return 'off_topic'
  if (/author|contact|backlinks|фидбэк|feedback/.test(t)) return 'contact'
  if (/sponsor|donate/.test(t)) return 'sponsorship'
  if (/\bopen the (editor|server)/.test(t)) return 'site'
  return 'library'
}

// The answer to the visitor, from what the tools said (their results are in the request).
const answerOf = (r: IMessagesRequest): string => {
  const notSent = /not_sent: (.*)/.exec(r.user)?.[1]
  if (/sent: the author got the message/.test(r.user)) return 'Your message was sent to the author.'
  if (/"url":"https:\/\/agent\.dudko\.dev\//.test(r.user)) return 'Opening it for you.'
  if (/not_opened/.test(r.user)) return 'That is not a page I can open.'
  if (notSent) return `It was not sent: ${notSent}`
  return LIBRARY_ANSWER
}

export const script = (r: IMessagesRequest): Reply => {
  if (r.system.includes('You are the Topic Classifier')) {
    return { text: JSON.stringify({ category: topicOf(visitorText(r)), language: 'en' }) }
  }
  if (r.system.includes('You are the Message Screener')) {
    const verdict = /backlinks|seo/i.test(r.user)
      ? 'seo'
      : /классное|cool|thank you|love/i.test(r.user)
        ? 'trivial'
        : 'bug_report'
    return { text: JSON.stringify({ verdict }) }
  }
  if (r.system.includes('You are the Planner')) {
    return {
      text: JSON.stringify({
        thought: 'One step.',
        steps: [
          {
            id: 'a',
            description: 'Answer the visitor',
            expectedOutcome: 'answered',
            suggestedTools:
              topicOf(r.user) === 'contact'
                ? ['contact_author']
                : topicOf(r.user) === 'site'
                  ? ['open_site_page']
                  : [],
          },
        ],
      }),
    }
  }
  if (r.system.includes('You are the Replanner')) {
    return { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
  }
  if (r.system.includes('You are the Synthesizer')) {
    return { text: answerOf(r) }
  }
  // The executor: the agent runs without a planner (`planning: false`), so its one step calls a
  // tool when the topic needs one, then writes the answer itself.
  if (r.tools.includes('contact_author') && r.toolResults === 0 && topicOf(r.user) === 'contact') {
    return {
      tool: { name: 'contact_author', input: { summary: 'The visitor writes to the author.' } },
    }
  }
  // "open the editor" asks for a page of the site; "open the server" for a path that is not one.
  if (r.tools.includes('open_site_page') && r.toolResults === 0 && topicOf(r.user) === 'site') {
    const path = /open the server/i.test(visitorText(r)) ? '/mcp/demo' : '/studio/'
    return { tool: { name: 'open_site_page', input: { path } } }
  }
  return { text: answerOf(r) }
}

const usage = { input_tokens: 12, output_tokens: 6 }

const messageJson = (reply: Reply, r: IMessagesRequest) => {
  const content =
    'text' in reply
      ? r.structured === 'tool'
        ? [{ type: 'tool_use', id: 'toolu_json', name: 'json', input: JSON.parse(reply.text) }]
        : [{ type: 'text', text: reply.text }]
      : [
          {
            type: 'tool_use',
            id: `toolu_${Date.now()}`,
            name: reply.tool.name,
            input: reply.tool.input,
          },
        ]
  const toolUse = content[0]!.type === 'tool_use' && r.structured !== 'tool'
  return {
    id: `msg_${Date.now()}`,
    type: 'message',
    role: 'assistant',
    model: String(r.body.model),
    content,
    stop_reason: toolUse ? 'tool_use' : 'end_turn',
    stop_sequence: null,
    usage,
  }
}

const sse = (res: ServerResponse, message: ReturnType<typeof messageJson>): void => {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
  const send = (event: string, data: unknown) =>
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  send('message_start', {
    type: 'message_start',
    message: {
      ...message,
      content: [],
      stop_reason: null,
      usage: { input_tokens: 12, output_tokens: 0 },
    },
  })
  message.content.forEach((block, index) => {
    if (block.type === 'text') {
      send('content_block_start', {
        type: 'content_block_start',
        index,
        content_block: { type: 'text', text: '' },
      })
      const text = (block as { text: string }).text
      for (let i = 0; i < text.length; i += 40) {
        send('content_block_delta', {
          type: 'content_block_delta',
          index,
          delta: { type: 'text_delta', text: text.slice(i, i + 40) },
        })
      }
    } else {
      const b = block as { id: string; name: string; input: unknown }
      send('content_block_start', {
        type: 'content_block_start',
        index,
        content_block: { type: 'tool_use', id: b.id, name: b.name, input: {} },
      })
      send('content_block_delta', {
        type: 'content_block_delta',
        index,
        delta: { type: 'input_json_delta', partial_json: JSON.stringify(b.input) },
      })
    }
    send('content_block_stop', { type: 'content_block_stop', index })
  })
  send('message_delta', {
    type: 'message_delta',
    delta: { stop_reason: message.stop_reason, stop_sequence: null },
    usage: { output_tokens: 6 },
  })
  send('message_stop', { type: 'message_stop' })
  res.end()
}

export interface IScripted {
  url: string
  messages: IMessagesRequest[]
  verified: Record<string, string>[]
  close: () => Promise<void>
  server: Server
}

const bodyOf = (req: IncomingMessage): Promise<string> =>
  new Promise((resolve) => {
    let b = ''
    req.on('data', (c) => (b += c))
    req.on('end', () => resolve(b))
  })

export const startScripted = (port = 0, emails: () => string[] = () => []): Promise<IScripted> => {
  const messages: IMessagesRequest[] = []
  const verified: Record<string, string>[] = []
  const server = createServer(async (req, res) => {
    const body = await bodyOf(req)
    if (req.method === 'POST' && req.url === '/v1/messages') {
      const r = parseMessages(JSON.parse(body) as Record<string, unknown>)
      messages.push(r)
      const reply = messageJson(script(r), r)
      if (r.stream) return sse(res, reply)
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(JSON.stringify(reply))
    }
    if (req.method === 'POST' && req.url === '/siteverify') {
      const form = Object.fromEntries(new URLSearchParams(body)) as Record<string, string>
      // FormData arrives as multipart: read the fields by name.
      for (const name of ['secret', 'response', 'remoteip']) {
        const m = new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)`).exec(body)
        if (m) form[name] = m[1]!
      }
      verified.push(form)
      const ok = form.secret === 'not-a-real-secret' && /^e2e\./.test(form.response ?? '')
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ success: ok, hostname: 'localhost' }))
    }
    if (req.method === 'GET' && req.url === '/emails') {
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(JSON.stringify(emails()))
    }
    if (req.method === 'GET' && req.url === '/log') {
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(
        JSON.stringify({
          messages: messages.map((m) => ({
            system: m.system.slice(0, 80),
            user: m.user.slice(-400),
          })),
          verified: verified.length,
        }),
      )
    }
    res.writeHead(404).end()
  })
  return new Promise((resolve) =>
    server.listen(port, '127.0.0.1', () => {
      const p = (server.address() as { port: number }).port
      resolve({
        url: `http://127.0.0.1:${p}`,
        messages,
        verified,
        server,
        close: () => new Promise((r) => server.close(() => r())),
      })
    }),
  )
}
