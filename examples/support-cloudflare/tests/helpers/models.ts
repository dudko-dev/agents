// A scripted AI SDK model (ai/test's MockLanguageModelV4): each call answers `reply(options)` as
// text, and is recorded.
import { MockLanguageModelV4 } from 'ai/test'
import type { LanguageModel } from 'ai'

export interface ICall {
  system: string
  prompt: string
  options: Record<string, unknown>
}

export const scriptedModel = (
  reply: (call: ICall) => string | Promise<string>,
): { model: LanguageModel; calls: ICall[] } => {
  const calls: ICall[] = []
  const model = new MockLanguageModelV4({
    doGenerate: async (options: Record<string, unknown>) => {
      const messages = options.prompt as { role: string; content: unknown }[]
      const text = (m: { content: unknown }) =>
        typeof m.content === 'string' ? m.content : JSON.stringify(m.content)
      const call = {
        system: messages
          .filter((m) => m.role === 'system')
          .map(text)
          .join('\n'),
        prompt: messages
          .filter((m) => m.role === 'user')
          .map(text)
          .join('\n'),
        options,
      }
      calls.push(call)
      return {
        content: [{ type: 'text', text: await reply(call) }],
        finishReason: { unified: 'stop', raw: undefined },
        usage: {
          inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 5, text: 5, reasoning: 0 },
        },
        warnings: [],
      }
    },
  } as never) as unknown as LanguageModel
  return { model, calls }
}
