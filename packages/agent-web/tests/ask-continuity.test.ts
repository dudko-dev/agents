import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import test from 'node:test'
import { ASK_USER_TOOL, createAgent, type AgentEvent, type AskUserAnswer } from '../dist/index.js'
import { scriptedModel, stageOf, type CallInfo, type Reply } from './helpers/scripted-model.ts'

// A question whose answer selects work leads to that work in the SAME run: after a step in which
// the person answered `ask_user` (a pick, or their own words), the replanner is consulted - even
// when that step was the plan's last and went well - and told the answer may select work the plan
// does not hold. An answer nobody gave (declined, a time limit) adds no call. Parity: the Node
// package's tests/ask-continuity.test.ts.

const ANSWERED = 'The user answered a question in the step just done'

const run = async (answer: AskUserAnswer | (() => Promise<AskUserAnswer>), extra = {}) => {
  const model = scriptedModel((info: CallInfo): Reply => {
    switch (stageOf(info)) {
      case 'planner':
        return {
          text: JSON.stringify({
            thought: 'Ask first.',
            steps: [{ description: 'Ask which model' }],
          }),
        }
      case 'replanner':
        return info.user.includes(ANSWERED)
          ? {
              text: JSON.stringify({
                decision: 'revise',
                reason: 'the user picked a model',
                plan: ['Make the picture with the model the user picked'],
              }),
            }
          : { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
      case 'synthesizer':
        return { text: 'Done.' }
      default:
        if (/STEP \d+\/\d+: Make the picture/.test(info.user)) return { text: 'Made it.' }
        return info.toolResults === 0
          ? {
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
          : { text: 'Asked.' }
    }
  })
  const agent = await createAgent({
    model: model.model,
    toolMode: 'native',
    askUser: {
      onQuestion: typeof answer === 'function' ? answer : async () => answer,
      ...extra,
    },
  })
  const events: AgentEvent[] = []
  const result = await agent.run('Make a picture', { onEvent: (e) => events.push(e) })
  const replans = model.calls.filter((c) => stageOf(c) === 'replanner')
  return { result, events, replans }
}

test('a pick: the replanner is told, adds the chosen work, and the run does it', async () => {
  const { result, events, replans } = await run({ choice: ['Nano Banana'] })
  assert.equal(replans.length, 1)
  assert.ok(replans[0].user.includes(ANSWERED))
  const decision = events.find((e) => e.type === 'replan.decision')
  assert.equal(decision?.type === 'replan.decision' && decision.cause, 'user-answer')
  assert.deepEqual(
    result.trace.map((t) => t.step.description),
    ['Ask which model', 'Make the picture with the model the user picked'],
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
  const late = await run(() => new Promise<AskUserAnswer>(() => {}), { timeoutMs: 20 })
  assert.equal(late.replans.length, 0)
})
