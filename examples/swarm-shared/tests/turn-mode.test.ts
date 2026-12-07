// SESSION_MODE=auto's worker-side rule (orchestrator-host.ts chooseTurnMode), over fakes: the
// core's chooseMode asked once per turn, its answer recorded before it is returned, a record
// answered as it is (a retry never asks again), the plan mode when the call fails, a stop thrown.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { IChooseModeOptions, IModeChoice } from '@dudko.dev/agent'
import {
  chooseTurnMode,
  isTurnModeChoice,
  turnModeOf,
  type ITurnModeStore,
} from '../src/orchestrator-host.ts'
import { choosesMode, isOrchestrated } from '../src/orchestrator-state.ts'
import type { ISessionOptions, ITurnModeChoice } from '../src/session-types.ts'

const usage = { inputTokens: 3, outputTokens: 1, totalTokens: 4, decisionCalls: 1 }

const memoryStore = (): ITurnModeStore & { rows: ITurnModeChoice[] } => {
  const rows: ITurnModeChoice[] = []
  return {
    rows,
    recorded: async () => rows[0],
    record: async (choice) => {
      if (!rows[0]) rows.push(choice)
      return rows[0]!
    },
  }
}

const answer = (mode: 'plan' | 'orchestrator', by: IModeChoice['by'] = 'decision-model') =>
  ({
    mode,
    planning: true,
    reason: `${by}: ${mode}`,
    by,
    usage,
    events: [
      { type: 'decision', point: 'triage', accepted: true, choice: 'graph', threshold: 0.8 },
      { type: 'triage.decided', planning: true, reason: 'x', by },
    ],
  }) as unknown as IModeChoice

test('choosesMode: only a session whose options say auto; isOrchestrated stays orchestrator only', () => {
  const o = { mode: 'auto' } as ISessionOptions
  assert.equal(choosesMode(o), true)
  assert.equal(isOrchestrated(o), false)
  assert.equal(choosesMode({ mode: 'orchestrator' } as ISessionOptions), false)
  assert.equal(choosesMode({} as ISessionOptions), false)
})

test('chooseTurnMode: asks the core once, records the answer with its decision and usage', async () => {
  const store = memoryStore()
  const asked: IChooseModeOptions[] = []
  const choice = await chooseTurnMode({
    store,
    choose: async (o) => {
      asked.push(o)
      return answer('orchestrator')
    },
    input: 'Research and write.',
    history: [{ role: 'user', content: 'earlier' }],
  })
  assert.equal(asked.length, 1)
  assert.equal(asked[0]!.input, 'Research and write.')
  assert.equal(asked[0]!.history?.length, 1)
  assert.equal(choice.mode, 'orchestrator')
  assert.equal(choice.by, 'decision-model')
  assert.deepEqual(choice.usage, usage)
  assert.equal(choice.decision?.point, 'triage')
  assert.deepEqual(store.rows, [choice])
})

test('chooseTurnMode: a choice on record is answered as it is - the core is not asked again', async () => {
  const store = memoryStore()
  const first = await chooseTurnMode({
    store,
    choose: async () => answer('plan', 'model'),
    input: 'x',
  })
  let asked = 0
  const again = await chooseTurnMode({
    store,
    choose: async () => {
      asked += 1
      return answer('orchestrator')
    },
    input: 'x',
  })
  assert.equal(asked, 0)
  assert.deepEqual(again, first)
  assert.equal(again.mode, 'plan')
})

test('chooseTurnMode: a record written meanwhile by another attempt wins over this answer', async () => {
  const store = memoryStore()
  const theirs: ITurnModeChoice = { mode: 'plan', by: 'model', reason: 'theirs', usage }
  const racing: ITurnModeStore = {
    recorded: async () => undefined,
    record: async (c) => store.record(store.rows.length ? c : theirs),
  }
  const got = await chooseTurnMode({
    store: racing,
    choose: async () => answer('orchestrator'),
    input: 'x',
  })
  assert.deepEqual(got, theirs)
})

test('chooseTurnMode: a call that fails is the plan mode, recorded; a stop throws', async () => {
  const store = memoryStore()
  const got = await chooseTurnMode({
    store,
    choose: async () => {
      throw new Error('agent unavailable')
    },
    input: 'x',
  })
  assert.equal(got.mode, 'plan')
  assert.equal(got.by, 'fallback')
  assert.match(got.reason, /agent unavailable/)
  assert.equal(got.usage.totalTokens, 0)
  assert.deepEqual(store.rows, [got])
  const stopped = new AbortController()
  stopped.abort()
  const empty = memoryStore()
  await assert.rejects(
    chooseTurnMode({
      store: empty,
      choose: async () => {
        throw new Error('aborted')
      },
      input: 'x',
      signal: stopped.signal,
    }),
  )
  assert.equal(empty.rows.length, 0)
})

test('turnModeOf: without a decision model no decision is recorded; an unknown mode is plan', () => {
  const c = turnModeOf({ ...answer('plan', 'model'), events: [] })
  assert.equal('decision' in c, false)
  assert.equal(turnModeOf({ ...answer('plan'), mode: 'graph' as never }).mode, 'plan')
})

test('isTurnModeChoice: only the shape of a recorded choice', () => {
  assert.equal(isTurnModeChoice({ mode: 'plan', by: 'model', reason: '', usage }), true)
  assert.equal(isTurnModeChoice({ mode: 'graph', by: 'model', reason: '', usage }), false)
  assert.equal(isTurnModeChoice({ mode: 'plan', by: 'me', reason: '', usage }), false)
  assert.equal(isTurnModeChoice({ mode: 'plan', by: 'model', usage }), false)
  assert.equal(isTurnModeChoice({ mode: 'plan', by: 'model', reason: '' }), false)
  assert.equal(isTurnModeChoice(undefined), false)
  assert.equal(isTurnModeChoice('plan'), false)
})
