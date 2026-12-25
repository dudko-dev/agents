// Another attempt at a step - after a transient model error, or as the step a revised plan puts in
// the place of one that failed - must not make its writes again, and must be told of them.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tool } from 'ai'
import { z } from 'zod'
import type { IAgentRunResult } from '../src/index.ts'
import { beginWrite, createStepWrites, renderEarlierAttempts, replayedWrite } from '../src/tiers.ts'
import { collect, config, ofType, planJson, stageOf, stepOf, withLlm } from './helpers/loop.ts'
import { hasToolResult, toolResults, userOf, type IChatRequest } from './helpers/openai-server.ts'

const send = (to: string) => ({ toolCalls: [{ name: 'send', args: { to } }] })

const sender = (sent: string[], after?: (signal?: AbortSignal) => unknown) => ({
  send: tool({
    description: 'Send a message.',
    inputSchema: z.object({ to: z.string() }),
    execute: async ({ to }, { abortSignal }) => {
      sent.push(to)
      await after?.(abortSignal)
      return `sent to ${to}`
    },
  }),
})

test('a retried step does not make its write again and is told of it', async () => {
  const sent: string[] = []
  const executor: IChatRequest[] = []
  let failed = false
  await withLlm(
    (req) => {
      const stage = stageOf(req)
      if (stage === 'planner') return { text: planJson([{ id: 's1' }]) }
      if (stage !== 'executor') return { text: 'the answer' }
      executor.push(req)
      // The first attempt: the write goes through, then the provider fails the next round.
      if (!userOf(req).includes('EARLIER ATTEMPT')) {
        if (!hasToolResult(req)) return send('a')
        failed = true
        return { status: 500 }
      }
      // The retry asks for the same write all the same, then finishes.
      return hasToolResult(req) ? { text: 'sent it' } : send('a')
    },
    async ({ llm, open }) => {
      const agent = await open(config(llm.baseURL, { tools: sender(sent) }))
      const h = collect()
      const result = await agent.run({ input: 'send it', onEvent: h.onEvent })

      assert.equal(failed, true)
      assert.deepEqual(sent, ['a'], 'the write ran exactly once')
      assert.equal(ofType(h.events, 'retry').length, 1)
      const retried = executor[2]
      assert.match(userOf(retried), /this step was started and did not finish/)
      assert.match(userOf(retried), /send \{"to":"a"\} -> ok: sent to a/)
      assert.doesNotMatch(userOf(retried), /smaller model/)
      assert.match(toolResults(executor[3])[0], /not run again/)
      // The step keeps the calls of both attempts.
      assert.equal(result.trace[0].toolCalls.length, 2)
      assert.equal(result.trace[0].toolCalls[0].output, 'sent to a')
    },
  )
})

test('a retry of a call that did nothing is the same request', async () => {
  const executor: IChatRequest[] = []
  await withLlm(
    (req) => {
      const stage = stageOf(req)
      if (stage === 'planner') return { text: planJson([{ id: 's1' }]) }
      if (stage !== 'executor') return { text: 'the answer' }
      executor.push(req)
      return executor.length === 1 ? { status: 500 } : { text: 'ok' }
    },
    async ({ llm, open }) => {
      const agent = await open(config(llm.baseURL, { tools: sender([]) }))
      await agent.run({ input: 'go' })
      assert.equal(executor.length, 2)
      assert.equal(userOf(executor[1]), userOf(executor[0]))
    },
  )
})

test('within one attempt, and in another step, an identical write runs again', async () => {
  const sent: string[] = []
  await withLlm(
    (req) => {
      const stage = stageOf(req)
      if (stage === 'planner') return { text: planJson([{ id: 's1' }, { id: 's2' }]) }
      if (stage !== 'executor') return { text: 'the answer' }
      const made = toolResults(req).length
      if (stepOf(req) === 's1') return made < 2 ? send('a') : { text: 'sent twice' }
      return made < 1 ? send('a') : { text: 'sent once more' }
    },
    async ({ llm, open }) => {
      const agent = await open(config(llm.baseURL, { tools: sender(sent) }))
      await agent.run({ input: 'send it three times' })
      assert.deepEqual(sent, ['a', 'a', 'a'])
    },
  )
})

// The caller stops one step (onStepStart's abort): the step fails, the replanner revises.
const stoppedStep = async (
  sent: string[],
  behave: (abort: () => void, signal?: AbortSignal) => unknown,
  check: (seen: { result: IAgentRunResult; replanner: string; synthesizer: string }) => void,
) => {
  let abort = () => {}
  let replanner = ''
  let synthesizer = ''
  let revised = false
  await withLlm(
    (req) => {
      const stage = stageOf(req)
      if (stage === 'planner') return { text: planJson([{ id: 's1' }]) }
      if (stage === 'replanner') {
        replanner = userOf(req)
        const mode = revised ? 'finish' : 'revise'
        revised = true
        return {
          text: JSON.stringify({
            mode,
            reason: 'again',
            newPlan:
              mode === 'revise' ? JSON.parse(planJson([{ id: 's2' }])) : { thought: '', steps: [] },
          }),
        }
      }
      if (stage === 'synthesizer') {
        synthesizer = userOf(req)
        return { text: 'the answer' }
      }
      if (!hasToolResult(req)) return send('a')
      // Held, so that the stop of the first step lands while the model is still asked.
      return { text: 'done', delayMs: stepOf(req) === 's1' ? 1500 : 0 }
    },
    async ({ llm, open }) => {
      const agent = await open(
        config(llm.baseURL, { tools: sender(sent, (signal) => behave(() => abort(), signal)) }),
      )
      const result = await agent.run({
        input: 'send it',
        onStepStart: (s) => {
          if (s.step.id === 's1') abort = s.abort
        },
      })
      check({ result, replanner, synthesizer })
    },
  )
}

test('a stopped step keeps its calls, and the step in its place does not repeat the write', async () => {
  const sent: string[] = []
  await stoppedStep(
    sent,
    (abort) => {
      setTimeout(abort, 100)
    },
    ({ result, replanner, synthesizer }) => {
      assert.deepEqual(sent, ['a'], 'the write ran exactly once')
      const [first, second] = result.trace
      assert.equal(first.blocked, true)
      assert.equal(first.toolCalls.length, 1)
      assert.match(first.summary, /already done by this step before it failed.*send \{"to":"a"\}/)
      assert.match(String(second.toolCalls[0].output), /not run again/)
      assert.match(replanner, /send ok: sent to a/)
      assert.doesNotMatch(synthesizer, /NOTHING WAS DONE/)
    },
  )
})

test('a write the stop cut off is reported as of unknown outcome, not held back', async () => {
  const sent: string[] = []
  let calls = 0
  await stoppedStep(
    sent,
    (abort, signal) => {
      if (calls++ > 0) return
      return new Promise((_, reject) => {
        signal?.addEventListener('abort', () => reject(new Error('cut off')), { once: true })
        setTimeout(abort, 50)
      })
    },
    ({ result }) => {
      assert.match(result.trace[0].summary, /with no result.*unknown.*send \{"to":"a"\}/)
      assert.deepEqual(sent, ['a', 'a'])
    },
  )
})

test('a result that comes late still belongs to the attempt that asked', () => {
  const writes = createStepWrites()
  const settle = beginWrite(writes, 'send', { to: 'a' })
  writes.attempt++
  assert.equal(replayedWrite(writes, 'send', { to: 'a' }), undefined)
  settle({ output: 'sent' })
  assert.deepEqual(replayedWrite(writes, 'send', { to: 'a' }), { output: 'sent' })
  assert.equal(writes.open.size, 0)
})

test('an earlier attempt is shown a write that had no result', () => {
  const text = renderEarlierAttempts([
    {
      reason: 'error',
      summary: 'the connection broke',
      toolCalls: [],
      unfinished: [{ name: 'send', input: { to: 'b' } }],
    },
  ])
  assert.match(text, /send \{"to":"b"\} -> NO RESULT/)
  assert.doesNotMatch(text, /no tool calls/)
})

test('llmMaxRetries is the whole retry budget of a model call', async () => {
  for (const [llmMaxRetries, expected] of [
    [0, 1],
    [3, 4],
  ] as const) {
    let calls = 0
    await withLlm(
      (req) => {
        if (stageOf(req) === 'planner') return { text: planJson([{ id: 's1' }]) }
        if (stageOf(req) !== 'executor') return { text: 'the answer' }
        calls++
        return { status: 429 }
      },
      async ({ llm, open }) => {
        const agent = await open(config(llm.baseURL, { llmMaxRetries }))
        await assert.rejects(agent.run({ input: 'go' }), /scripted 429/)
        assert.equal(calls, expected, `llmMaxRetries: ${llmMaxRetries}`)
      },
    )
  }
})

test('a connection broken in the middle of an answer is tried again', async () => {
  let calls = 0
  await withLlm(
    (req) => {
      if (stageOf(req) === 'planner') return { text: planJson([{ id: 's1' }]) }
      if (stageOf(req) !== 'executor') return { text: 'the answer' }
      return { text: 'the step is done', drop: calls++ === 0 }
    },
    async ({ llm, open }) => {
      const agent = await open(config(llm.baseURL))
      const h = collect()
      const result = await agent.run({ input: 'go', onEvent: h.onEvent })
      assert.equal(calls, 2)
      assert.equal(ofType(h.events, 'retry').length, 1)
      assert.equal(result.trace[0].summary, 'the step is done')
    },
  )
})
