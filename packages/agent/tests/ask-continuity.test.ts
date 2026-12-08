import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ASK_USER_TOOL,
  createAgent,
  type AgentEvent,
  type AskUserDecision,
  type IAgentConfig,
} from '../src/index.ts'
import {
  startLocalOpenAI,
  systemOf,
  userOf,
  type IChatRequest,
  type IScriptedReply,
} from './helpers/openai-server.ts'

// A question whose answer selects work leads to that work in the SAME run: after a step in which
// the person answered ask_user (a pick, or their own words), the replanner is consulted - even when
// that step was the plan's last and went well - and told the answer may select work the plan does
// not hold. An answer nobody gave (declined, a time limit) adds no call. Parity: the browser
// sibling's tests/ask-continuity.test.ts.

const ANSWERED = 'The user answered a question in the step just done'

type Stage = 'planner' | 'executor' | 'replanner' | 'synthesizer'
const stageOf = (req: IChatRequest): Stage => {
  const system = systemOf(req)
  if (system.includes('You are the Planner')) return 'planner'
  if (system.includes('You are the Replanner')) return 'replanner'
  if (system.includes('You are the Synthesizer')) return 'synthesizer'
  return 'executor'
}
const step = (id: string, description: string) => ({
  id,
  description,
  expectedOutcome: `${id} done`,
  suggestedTools: [] as string[],
})

const script = (req: IChatRequest): IScriptedReply => {
  switch (stageOf(req)) {
    case 'planner':
      return {
        text: JSON.stringify({ thought: 'Ask first.', steps: [step('s1', 'Ask which model')] }),
      }
    case 'replanner':
      return {
        text: JSON.stringify(
          userOf(req).includes(ANSWERED)
            ? {
                mode: 'revise',
                reason: 'the user picked a model',
                newPlan: {
                  thought: 'Do what they picked.',
                  steps: [step('s2', 'Make the picture with the model the user picked')],
                },
              }
            : { mode: 'finish', reason: 'done' },
        ),
      }
    case 'synthesizer':
      return { text: 'Done.' }
    default: {
      if (userOf(req).includes('id=s2')) return { text: 'Made it.' }
      const asked = req.messages.some((m) => m.role === 'tool')
      return asked
        ? { text: 'Asked.' }
        : {
            toolCalls: [
              {
                name: ASK_USER_TOOL,
                args: {
                  question: 'Which model?',
                  options: [{ label: 'Nano Banana' }, { label: 'Draw it as SVG' }],
                  allowOther: true,
                },
              },
            ],
          }
    }
  }
}

const run = async (
  answer: AskUserDecision | (() => Promise<AskUserDecision>),
  extra: Record<string, unknown> = {},
) => {
  const llm = await startLocalOpenAI(script)
  const events: AgentEvent[] = []
  const config: IAgentConfig = {
    clientName: 'ask-continuity',
    providerType: 'openai-compatible',
    baseURL: llm.baseURL,
    apiKey: 'not-a-real-key',
    model: 'scripted',
    mcpServers: {},
    maxIterations: 4,
    maxStepsPerTask: 6,
    llmMaxRetries: 0,
    logLevel: 'none',
    askUser: {
      onQuestion: typeof answer === 'function' ? answer : async () => answer,
      ...extra,
    },
  }
  const agent = await createAgent(config, (e) => events.push(e))
  try {
    const result = await agent.run({ input: 'Make a picture' })
    const replans = llm.requests.filter((r) => stageOf(r) === 'replanner')
    return { result, events, replans }
  } finally {
    await agent.close().catch(() => {})
    await llm.close()
  }
}

test('a pick: the replanner is told, adds the chosen work, and the run does it', async () => {
  const { result, events, replans } = await run({ choice: ['Nano Banana'] })
  assert.equal(replans.length, 1)
  assert.ok(userOf(replans[0]).includes(ANSWERED))
  const decision = events.find((e) => e.type === 'replan.decision' && e.mode === 'revise')
  assert.equal(decision?.type === 'replan.decision' && decision.cause, 'user-answer')
  assert.deepEqual(
    result.trace.map((t) => t.step.id),
    ['s1', 's2'],
  )
})

test('the person’s own words count as an answer too', async () => {
  const { replans } = await run({ other: 'use the local one' })
  assert.equal(replans.length, 1)
})

test('declined, or nobody answered: no extra call - the run ends as before', async () => {
  const declined = await run({ declined: true })
  assert.equal(declined.replans.length, 0)
  assert.equal(declined.result.trace.length, 1)
  const late = await run(() => new Promise<AskUserDecision>(() => {}), { timeoutMs: 20 })
  assert.equal(late.replans.length, 0)
})
