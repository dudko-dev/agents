import assert from 'node:assert/strict'
import test from 'node:test'
import { createAgent, type AgentEvent, type IRunSnapshot } from '../src/index.ts'
import { startLocalOpenAI, systemOf } from './helpers/openai-server.ts'

test('a stop between two steps is announced and recorded as cancelled', async () => {
  const llm = await startLocalOpenAI((req) =>
    systemOf(req).includes('You are the Planner')
      ? {
          text: JSON.stringify({
            thought: 'Two steps.',
            steps: ['s1', 's2'].map((id) => ({
              id,
              description: `Step ${id}`,
              expectedOutcome: 'done',
              suggestedTools: [],
            })),
          }),
        }
      : { text: 'done' },
  )
  const controller = new AbortController()
  const ended: IRunSnapshot[] = []
  const events: AgentEvent[] = []
  const agent = await createAgent({
    clientName: 'stop-test',
    providerType: 'openai-compatible',
    baseURL: llm.baseURL,
    apiKey: 'not-a-real-key',
    model: 'scripted',
    mcpServers: {},
    maxIterations: 4,
    maxStepsPerTask: 4,
    logLevel: 'none',
    persistence: {
      // The host stops the run when the first step is on record: nothing is in flight.
      onStepComplete: () => controller.abort(),
      onRunComplete: (snapshot) => void ended.push(snapshot),
    },
  })
  try {
    await assert.rejects(
      agent.run({
        input: 'two things',
        signal: controller.signal,
        onEvent: (event) => void events.push(event),
      }),
      { name: 'AbortError' },
    )
    assert.deepEqual(
      ended.map((s) => [s.status, s.trace.length, s.stepIndex]),
      [['cancelled', 1, 1]],
    )
    const error = events.find((e) => e.type === 'error')
    assert.ok(error?.type === 'error' && error.phase === 'execute')
  } finally {
    await agent.close()
    await llm.close()
  }
})
