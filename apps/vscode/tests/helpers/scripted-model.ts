// A scripted language model (the AI SDK's `MockLanguageModelV4`): no network, no key. Each call is
// answered by `script` from the stage (read off the system prompt's role phrase, as the agent's
// own tests do), the user prompt and the tool results so far. Both `doGenerate` and `doStream`.
// Used by the Node tests and bundled into the VS Code integration suite.
import { MockLanguageModelV4, simulateReadableStream } from 'ai/test'

export type Stage = 'planner' | 'replanner' | 'synthesizer' | 'executor' | 'other'

export interface ScriptedCall {
  stage: Stage
  system: string
  /** The user messages' text, joined. */
  user: string
  /** The tool results in the conversation so far (this step's), by tool name. */
  toolResults: { name: string; output: unknown }[]
  /** The tools offered on this call. */
  tools: string[]
  /** The call's portable reasoning level and provider options, as the SDK passed them. */
  reasoning?: unknown
  providerOptions?: unknown
}

export type ScriptedReply =
  { text: string } | { toolCalls: { name: string; input: Record<string, unknown> }[] }

const stageOf = (system: string): Stage => {
  if (system.includes('You are the Planner')) return 'planner'
  if (system.includes('You are the Replanner')) return 'replanner'
  if (system.includes('You are the Synthesizer')) return 'synthesizer'
  if (system.includes('You are the Executor') || system.includes('Executor')) return 'executor'
  return 'other'
}

const textOf = (content: unknown): string => {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((p: { type?: string; text?: string }) => (p.type === 'text' ? (p.text ?? '') : ''))
    .join('')
}

const callOf = (options: Record<string, unknown>): ScriptedCall => {
  const messages = (options.prompt ?? []) as { role: string; content: unknown }[]
  const system = messages
    .filter((m) => m.role === 'system')
    .map((m) => textOf(m.content))
    .join('\n')
  const user = messages
    .filter((m) => m.role === 'user')
    .map((m) => textOf(m.content))
    .join('\n')
  const toolResults: ScriptedCall['toolResults'] = []
  for (const m of messages) {
    if (m.role !== 'tool' || !Array.isArray(m.content)) continue
    for (const part of m.content as {
      type?: string
      toolName?: string
      output?: { value?: unknown }
    }[]) {
      if (part.type === 'tool-result') {
        toolResults.push({ name: String(part.toolName), output: part.output?.value })
      }
    }
  }
  const tools = ((options.tools ?? []) as { name?: string }[]).map((t) => String(t.name))
  return {
    stage: stageOf(system),
    system,
    user,
    toolResults,
    tools,
    ...(options.reasoning !== undefined ? { reasoning: options.reasoning } : {}),
    ...(options.providerOptions !== undefined ? { providerOptions: options.providerOptions } : {}),
  }
}

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
}

/** A model answering every stage with `script`. `calls` records what it was asked. */
export const scriptedModel = (script: (call: ScriptedCall) => ScriptedReply) => {
  const calls: ScriptedCall[] = []
  let made = 0
  const reply = (options: Record<string, unknown>) => {
    const call = callOf(options)
    calls.push(call)
    return script(call)
  }
  const model = new MockLanguageModelV4({
    provider: 'scripted',
    modelId: 'scripted',
    doGenerate: async (options: Record<string, unknown>) => {
      const r = reply(options)
      const content =
        'text' in r
          ? [{ type: 'text' as const, text: r.text }]
          : r.toolCalls.map((c) => ({
              type: 'tool-call' as const,
              toolCallId: `call-${++made}`,
              toolName: c.name,
              input: JSON.stringify(c.input),
            }))
      return {
        content,
        finishReason: { unified: 'text' in r ? 'stop' : 'tool-calls', raw: undefined },
        usage,
        warnings: [],
      }
    },
    doStream: async (options: Record<string, unknown>) => {
      const r = reply(options)
      const chunks: unknown[] = [{ type: 'stream-start', warnings: [] }]
      if ('text' in r) {
        const id = `t${++made}`
        chunks.push({ type: 'text-start', id })
        const third = Math.max(1, Math.ceil(r.text.length / 3))
        for (let i = 0; i < r.text.length; i += third) {
          chunks.push({ type: 'text-delta', id, delta: r.text.slice(i, i + third) })
        }
        chunks.push({ type: 'text-end', id })
      } else {
        for (const c of r.toolCalls) {
          chunks.push({
            type: 'tool-call',
            toolCallId: `call-${++made}`,
            toolName: c.name,
            input: JSON.stringify(c.input),
          })
        }
      }
      chunks.push({
        type: 'finish',
        finishReason: { unified: 'text' in r ? 'stop' : 'tool-calls', raw: undefined },
        usage,
      })
      return { stream: simulateReadableStream({ chunks, chunkDelayInMs: 0 }) }
    },
  } as never)
  return { model, calls }
}

/** The plan JSON the planner answers with. */
export const planJson = (steps: { id: string; description: string; tools: string[] }[]): string =>
  JSON.stringify({
    thought: 'Look at the project, then answer.',
    steps: steps.map((s) => ({
      id: s.id,
      description: s.description,
      expectedOutcome: `${s.id} done`,
      suggestedTools: s.tools,
    })),
  })

/**
 * The usual script: a one-step plan; the executor reads `file` with `read_file` (then answers with
 * what it read), the replanner finishes, the synthesizer answers with the first line of the file.
 */
export const readFileScript =
  (file: string) =>
  (call: ScriptedCall): ScriptedReply => {
    switch (call.stage) {
      case 'planner':
        return {
          text: planJson([{ id: 's1', description: `Read ${file}`, tools: ['read_file'] }]),
        }
      case 'replanner':
        return { text: JSON.stringify({ mode: 'finish', reason: 'Read it.' }) }
      case 'synthesizer': {
        // The step's result reaches the synthesizer as JSON text: the first numbered line of it.
        const firstLine = /\b1 {2}(.*?)(?:\\n|\n|"\}|$)/.exec(call.user)?.[1]?.replace(/\\"/g, '"')
        return { text: `The file starts with: ${firstLine ?? '(nothing read)'}` }
      }
      case 'executor': {
        const read = call.toolResults.find((r) => r.name === 'read_file')
        if (!read) return { toolCalls: [{ name: 'read_file', input: { path: file } }] }
        return { text: `Read: ${JSON.stringify(read.output).slice(0, 2000)}` }
      }
      default:
        return { text: 'ok' }
    }
  }
