// Scripting the node agents on the agent package's scripted OpenAI-compatible model (no provider,
// no key): which stage of the core's loop a request is (planner, executor, replanner, synthesizer,
// the pipeline's router), which node asked (its instructions carry `NODE=<id>`), and the answers
// each stage expects. Shared by the unit tests and the e2e.
import {
  startLocalOpenAI,
  systemOf,
  toolNames,
  toolResults,
  userOf,
  type IChatRequest,
  type ILocalOpenAI,
  type IScriptedReply,
  type Script,
} from '../../../../packages/agent/tests/helpers/openai-server.ts'

export {
  startLocalOpenAI,
  systemOf,
  toolNames,
  toolResults,
  userOf,
  type IChatRequest,
  type ILocalOpenAI,
  type IScriptedReply,
  type Script,
}

export const stageOf = (req: IChatRequest): string => {
  const system = systemOf(req)
  if (system.includes('You are the Router')) return 'router'
  if (system.includes('You are the Planner')) return 'planner'
  if (system.includes('You are the Replanner')) return 'replanner'
  if (system.includes('You are the Synthesizer')) return 'synthesizer'
  return 'executor'
}

export const nodeOf = (req: IChatRequest): string | undefined =>
  /NODE=([A-Za-z0-9_-]+)/.exec(`${systemOf(req)}\n${userOf(req)}`)?.[1]

export const planJson = (ids: string[]): string =>
  JSON.stringify({
    thought: 'Step by step.',
    steps: ids.map((id) => ({
      id,
      description: `Step ${id}`,
      expectedOutcome: `${id} done`,
      suggestedTools: [],
    })),
  })

// The executor's rounds of a step: the i-th answer once i rounds are done.
export const roundOf = (req: IChatRequest): number =>
  req.messages.filter((m) => m.role === 'assistant').length

// A node agent that plans one step, answers it (or calls `tool` first, once) and says `answer`.
export const nodeReply = (
  req: IChatRequest,
  o: { answer: string; tool?: { name: string; args: unknown }; route?: string },
): IScriptedReply => {
  const stage = stageOf(req)
  if (stage === 'router') return { text: JSON.stringify({ route: o.route ?? '' }) }
  if (stage === 'planner') return { text: planJson(['s1']) }
  if (stage === 'replanner') return { text: JSON.stringify({ decision: 'continue', reason: 'ok' }) }
  if (stage === 'synthesizer') return { text: o.answer }
  if (o.tool && roundOf(req) === 0 && toolNames(req).includes(o.tool.name)) {
    return { toolCalls: [o.tool] }
  }
  return { text: `${o.answer} (step)` }
}

// The env of a node agent on the scripted model (swarm-cloudflare's agent variables).
export const agentEnv = (baseURL: string): Record<string, string> => ({
  AGENT_PROVIDER_TYPE: 'openai-compatible',
  AGENT_BASE_URL: baseURL,
  AGENT_API_KEY: 'not-a-real-key',
  AGENT_MODEL: 'scripted',
  AGENT_MAX_ITERATIONS: '6',
  AGENT_MAX_STEPS_PER_TASK: '4',
  AGENT_LOG_LEVEL: 'none',
  AGENT_COMPACTION: 'off',
  AGENT_LLM_MAX_RETRIES: '0',
})
