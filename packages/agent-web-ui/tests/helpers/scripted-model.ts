// A scripted language model for a REAL core run in a test: an object of the AI SDK's language
// model shape (`specificationVersion: 'v4'`, `doGenerate` / `doStream`) whose every call is
// answered by `route(info)`. Written by hand, without `ai` (the core owns it; this package does
// not depend on it): only the parts the core's planner, executor, replanner and synthesizer read.

export interface Reply {
  text?: string
  toolCalls?: { name: string; args: unknown }[]
}

/** A readable view of one model call. */
export interface CallInfo {
  system: string
  user: string
  /** The tool results already in the conversation (where the tool loop is). */
  results: string[]
  tools: string[]
  /** The call's portable thinking level (`reasoning`), when the run asked for one. */
  reasoning?: string
}

type Part = { type: string; text?: string; output?: { value?: unknown } }
type Message = { role: string; content: string | Part[] }

const textOf = (content: Message['content']): string =>
  typeof content === 'string'
    ? content
    : content
        .filter((p) => p.type === 'text')
        .map((p) => p.text ?? '')
        .join('\n')

const infoOf = (options: Record<string, unknown>): CallInfo => {
  const prompt = (options.prompt ?? []) as Message[]
  const of = (role: string) =>
    prompt
      .filter((m) => m.role === role)
      .map((m) => textOf(m.content))
      .join('\n')
  return {
    system: of('system'),
    user: of('user'),
    results: prompt
      .filter((m) => m.role === 'tool')
      .flatMap((m) => m.content as Part[])
      .filter((p) => p.type === 'tool-result')
      .map((p) =>
        typeof p.output?.value === 'string' ? p.output.value : JSON.stringify(p.output?.value),
      ),
    tools: ((options.tools ?? []) as { name: string }[]).map((t) => t.name),
    ...(typeof options.reasoning === 'string' ? { reasoning: options.reasoning } : {}),
  }
}

/** Which stage a call is (by the role marker in its system prompt). */
export const stageOf = (info: CallInfo): string =>
  info.system.includes('REPLANNER')
    ? 'replanner'
    : info.system.includes('PLANNER')
      ? 'planner'
      : info.system.includes('EXECUTOR')
        ? 'executor'
        : info.system.includes('SYNTHESIZER')
          ? 'synthesizer'
          : 'other'

const USAGE = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
}

let seq = 0

export const scriptedModel = (route: (info: CallInfo) => Reply) => {
  const calls: CallInfo[] = []
  const answer = (options: Record<string, unknown>) => {
    const info = infoOf(options)
    calls.push(info)
    return route(info)
  }
  const finish = (r: Reply) => ({
    unified: r.toolCalls?.length ? 'tool-calls' : 'stop',
    raw: undefined,
  })
  const model = {
    specificationVersion: 'v4',
    provider: 'scripted',
    modelId: 'scripted-1',
    supportedUrls: {},
    doGenerate: async (options: Record<string, unknown>) => {
      const r = answer(options)
      const content: unknown[] = []
      if (r.text !== undefined) content.push({ type: 'text', text: r.text })
      for (const c of r.toolCalls ?? []) {
        content.push({
          type: 'tool-call',
          toolCallId: `call-${(seq += 1)}`,
          toolName: c.name,
          input: JSON.stringify(c.args ?? {}),
        })
      }
      return { content, finishReason: finish(r), usage: USAGE, warnings: [] }
    },
    doStream: async (options: Record<string, unknown>) => {
      const r = answer(options)
      const chunks: unknown[] = [{ type: 'stream-start', warnings: [] }]
      if (r.text) {
        chunks.push(
          { type: 'text-start', id: 't1' },
          { type: 'text-delta', id: 't1', delta: r.text },
          { type: 'text-end', id: 't1' },
        )
      }
      for (const c of r.toolCalls ?? []) {
        chunks.push({
          type: 'tool-call',
          toolCallId: `call-${(seq += 1)}`,
          toolName: c.name,
          input: JSON.stringify(c.args ?? {}),
        })
      }
      chunks.push({ type: 'finish', finishReason: finish(r), usage: USAGE })
      return {
        stream: new ReadableStream({
          start(controller) {
            for (const chunk of chunks) controller.enqueue(chunk)
            controller.close()
          },
        }),
      }
    },
  }
  return { model: model as never, calls }
}
