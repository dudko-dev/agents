// The classifier in front of the agent (security boundary): the swarm's steps build the agent
// with this `createAgent` (IAgentSetup.createAgent). Before a fresh run, the visitor's message is
// classified (classifier.ts); a refused one never reaches the agent - the turn completes with a
// fixed polite text, in the visitor's language when the classifier named one we have. The turn,
// and so the message, still counted against every limit (it was admitted to make the model work).
//
// The run's input is also handed to the turn's tools that asked for it (`bindTurnInput`), with
// the visitor's own earlier messages of the conversation (the history's `user` turns - never the
// assistant's, never a compaction summary): the contact_author tool quotes the visitor's OWN
// words and takes the reply contact from them, never from the model's copy.
import { createAgent, type IAgentRunOptions, type IAgentRunResult } from '@dudko.dev/agent'
import type { IVerdict } from './classifier.ts'
import { refusalOf } from './prompt.ts'

export interface ITurnInput {
  input?: string
  // The visitor's earlier messages, oldest first (at most VISITOR_EARLIER).
  earlier?: string[]
}

// How many earlier visitor messages a tool sees besides the turn's: enough for "send this" →
// "your contact?" → "me@...".
export const VISITOR_EARLIER = 3

export const visitorEarlier = (history: IAgentRunOptions['history']): string[] =>
  (history ?? [])
    .filter((t) => t.role === 'user' && typeof t.content === 'string')
    .map((t) => t.content)
    .filter((c) => !c.startsWith('[Summary of earlier conversation]'))
    .slice(-VISITOR_EARLIER)

const inputs = new WeakMap<object, ITurnInput>()

// The holder of a tool's turn input (tests fill it as the gate does).
export const inputHolderOf = (tool: object): ITurnInput | undefined => inputs.get(tool)

// The holder a tool reads its turn's input from - filled by the gate before the run starts.
export const bindTurnInput = (tool: object): ITurnInput => {
  const holder: ITurnInput = {}
  inputs.set(tool, holder)
  return holder
}

export const gatedCreateAgent =
  (o: {
    classify: (input: string, history: IAgentRunOptions['history']) => Promise<IVerdict>
    base?: typeof createAgent
  }): typeof createAgent =>
  async (config) => {
    const agent = await (o.base ?? createAgent)(config)
    const holders = Object.values(config.tools ?? {})
      .map((t) => inputs.get(t as object))
      .filter((h): h is ITurnInput => h !== undefined)
    const run = async (opts: IAgentRunOptions): Promise<IAgentRunResult> => {
      if (opts.resumeFromRunId === undefined) {
        const input = typeof opts.input === 'string' ? opts.input : ''
        const earlier = visitorEarlier(opts.history)
        for (const h of holders) {
          h.input = input
          h.earlier = earlier
        }
        const v = await o.classify(input, opts.history ?? [])
        if (!v.allowed) {
          return {
            ...(opts.runId ? { runId: opts.runId } : {}),
            text: refusalOf(v.language),
            plan: { thought: '', steps: [] },
            trace: [],
            iterations: 0,
            usage: v.usage ?? { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
          }
        }
      }
      return agent.run(opts)
    }
    return new Proxy(agent, {
      get: (target, key, receiver) => (key === 'run' ? run : Reflect.get(target, key, receiver)),
    })
  }
