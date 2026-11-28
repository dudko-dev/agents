// The limiter inside a turn (mirrors examples/swarm's tests/integration/limits.test.ts): the
// shared bucket - a Firestore document every worker draws from - refuses a model call
// (ModelCallRefusedError in the core), the turn fails for good - a refusal is not retried - and
// the session goes on.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import {
  api,
  planJson,
  readStream,
  SKIP,
  stageOf,
  startStack,
  type ISseEvent,
  type IStack,
} from './harness.ts'

let stack: IStack

before(async () => {
  if (SKIP) return
  stack = await startStack(
    (req) => (stageOf(req) === 'planner' ? { text: planJson(['a']) } : { text: 'never asked' }),
    {
      // One token, (practically) never refilled, no waiting: the second call is refused.
      LIMITER_REFILL_PER_SECOND: '0.001',
      LIMITER_CAPACITY: '1',
      LIMITER_MAX_WAIT_MS: '0',
      LIMITER_SCOPE: 'model',
    },
  )
})

after(async () => {
  await stack?.stop()
})

test(
  'a refused model call fails the turn for good: no retry, and the session takes the next message',
  { skip: SKIP },
  async () => {
    const client = api(stack)
    const { body } = await client.post('/sessions', { message: 'hello' })
    const sessionId = body.sessionId as string
    const done = await readStream(
      `${stack.base}/sessions/${sessionId}/events`,
      client.headers,
      (seen: ISseEvent[]) => seen.some((e) => e.data.event.type === 'turn.ended'),
      60_000,
    )
    const end = done.events.at(-1)!.data.event
    assert.equal(end.status, 'failed', JSON.stringify(end))
    assert.match(String(end.error), /rate limit/)
    // The planner was asked once, the executor never: the refusal was not retried.
    assert.equal(stack.model.requests.filter((r) => stageOf(r) === 'planner').length, 1)
    assert.equal(stack.model.requests.filter((r) => stageOf(r) === 'executor').length, 0)
    // The task's request is answered a moment after the turn's end is in the stream: 2xx, once.
    await stack.tasks.idle()
    assert.deepEqual(
      stack.tasks.deliveries.filter((d) => d.queue === 'swarm-turns').map((d) => d.status),
      [200],
      'one delivery, done: the task was not tried again',
    )
    // The bucket is a document all workers share.
    assert.equal((await stack.paths.limiter.get()).size, 1)
    const state = await client.state(sessionId, (s) => s.status === 'idle')
    assert.equal(state.turns[0]?.status, 'failed')
    assert.equal(
      (await client.post(`/sessions/${sessionId}/messages`, { text: 'again' })).status,
      202,
    )
  },
)
