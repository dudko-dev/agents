import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { createAgent, defineTool, type BrowserAgentConfig } from '../dist/index.js'
import { scriptedModel, stageOf, type CallInfo, type Reply } from './helpers/scripted-model.ts'

// A step that fails for good (a model error, its time limit) after a write: its calls are not
// lost, and the step a revised plan puts in its place does not make the write again.

const planOf = (names: string[]): string =>
  JSON.stringify({ thought: 'Plan.', steps: names.map((n) => ({ description: `Step ${n}` })) })

const stepOf = (info: CallInfo): string => /STEP \d+\/\d+: Step (\w+)/.exec(info.user)?.[1] ?? '?'

const send: Reply = { toolCalls: [{ name: 'send', args: { to: 'a' } }] }

const sender = (sent: string[], after?: (signal?: AbortSignal) => unknown) => ({
  send: defineTool({
    description: 'Send a message.',
    inputSchema: z.object({ to: z.string() }),
    execute: async ({ to }, options) => {
      sent.push(to)
      await after?.((options as { abortSignal?: AbortSignal }).abortSignal)
      return `sent to ${to}`
    },
  }),
})

const run = async (
  executor: (step: string, info: CallInfo) => Reply,
  decisions: ('revise' | 'finish' | 'continue')[],
  extra: Partial<BrowserAgentConfig>,
  steps = ['s1'],
) => {
  const asked: { replanner: string; synthesizer: string } = { replanner: '', synthesizer: '' }
  const { model } = scriptedModel((info) => {
    switch (stageOf(info)) {
      case 'planner':
        return { text: planOf(steps) }
      case 'replanner': {
        asked.replanner ||= info.user
        const decision = decisions.shift() ?? 'finish'
        return {
          text: JSON.stringify({
            decision,
            reason: 'r',
            ...(decision === 'revise' ? { plan: ['Step s2'] } : {}),
          }),
        }
      }
      case 'executor':
        return executor(stepOf(info), info)
      default:
        asked.synthesizer = info.user
        return { text: 'All done.' }
    }
  })
  const agent = await createAgent({ model, ...extra })
  const result = await agent.run('send it')
  return { result, ...asked }
}

// s1 sends, then its next model call fails; s2 (the revision) asks for the same write.
const failingStep = (step: string, info: CallInfo): Reply => {
  if (info.toolResults === 0) return send
  if (step === 's1') throw new Error('the provider is overloaded')
  return { text: 'sent' }
}

test('a failed step keeps its calls, and the step in its place does not repeat the write', async () => {
  const sent: string[] = []
  const { result, replanner } = await run(failingStep, ['revise'], { tools: sender(sent) })

  assert.deepEqual(sent, ['a'], 'the write ran exactly once')
  const [first, second] = result.trace
  assert.equal(first?.blocked, true)
  assert.deepEqual(
    first?.toolCalls.map((c) => [c.name, c.ok]),
    [['send', true]],
  )
  assert.match(
    first?.summary ?? '',
    /already done by this step before it failed.*send \{"to":"a"\}/,
  )
  assert.match(replanner, /already done by this step before it failed.*send \{"to":"a"\}/)
  assert.match(String(second?.toolCalls[0]?.output), /not run again/)
  assert.equal(result.applied, 1)
})

test('a failed step that the replanner finishes on is not reported as nothing done', async () => {
  const sent: string[] = []
  const { synthesizer } = await run(failingStep, ['finish'], { tools: sender(sent) })
  assert.match(synthesizer, /already done by this step/)
  assert.doesNotMatch(synthesizer, /NOTHING WAS DONE/)
})

test('a write the time limit cut off is reported as of unknown outcome, not held back', async () => {
  const sent: string[] = []
  let calls = 0
  const slow = (signal?: AbortSignal): unknown => {
    if (calls++ > 0) return
    return new Promise((_, reject) => {
      // The step's own timer is unref'd: something has to keep Node alive until it fires.
      const alive = setTimeout(() => reject(new Error('the time limit never came')), 10_000)
      signal?.addEventListener(
        'abort',
        () => {
          clearTimeout(alive)
          reject(new Error('cut off'))
        },
        { once: true },
      )
    })
  }
  const { result } = await run(
    (_step, info) => (info.toolResults === 0 ? send : { text: 'sent' }),
    ['revise'],
    { tools: sender(sent, slow), chatTimeoutMs: 300 },
  )
  assert.equal(result.trace[0]?.blocked, true)
  assert.match(result.trace[0]?.summary ?? '', /with no result.*unknown.*send \{"to":"a"\}/)
  assert.deepEqual(sent, ['a', 'a'])
})

test('after a step that succeeded, an identical write runs again', async () => {
  const sent: string[] = []
  await run(
    (_step, info) => (info.toolResults === 0 ? send : { text: 'sent' }),
    [],
    { tools: sender(sent) },
    ['s1', 's2'],
  )
  assert.deepEqual(sent, ['a', 'a'])
})
