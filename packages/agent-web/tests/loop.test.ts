import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  createAgent,
  splitBlocker,
  shouldReplan,
  replanWanted,
  defaultPrompts,
} from '../dist/index.js'
import { scriptedModel, stageOf } from './helpers/scripted-model.ts'

test('splitBlocker: strips the sentinel and flags blocked', () => {
  assert.deepEqual(splitBlocker('did it'), { summary: 'did it', blocked: false })
  const r = splitBlocker('cannot do it [BLOCKER]')
  assert.equal(r.blocked, true)
  assert.equal(r.summary, 'cannot do it')
})

// The sentinel without its brackets: a small on-device model answers `BLOCKER` (or `BLOCKER: why`)
// where the prompt asks for `[BLOCKER]`. The same cases in all four cores.
const BLOCKED_REPLIES: readonly (readonly [string, string])[] = [
  ['cannot do it [BLOCKER]', 'cannot do it'],
  ['[BLOCKER]', ''],
  ['Foo\n[BLOCKER]\nbar', 'Foo\n\nbar'],
  ['BLOCKER', ''],
  ['  BLOCKER\n', ''],
  ['BLOCKER the file is missing', 'the file is missing'],
  ['BLOCKER: the file is missing', 'the file is missing'],
  ['BLOCKER - the file is missing', 'the file is missing'],
  ['BLOCKER. The file is missing', 'The file is missing'],
  ['BLOCKER, the file is missing', 'the file is missing'],
  ['BLOCKER\nthe file is missing', 'the file is missing'],
  ['BLOCKER — the file is missing', 'the file is missing'],
  ['**BLOCKER** the file is missing', 'the file is missing'],
  ['**BLOCKER**: the file is missing', 'the file is missing'],
  ['`BLOCKER` the file is missing', 'the file is missing'],
  ['(BLOCKER) the file is missing', 'the file is missing'],
  ['<BLOCKER> the file is missing', 'the file is missing'],
  ['[BLOCKER the file is missing', 'the file is missing'],
  ['BLOCKER] the file is missing', 'the file is missing'],
  ['BLOCKER: the file is missing [BLOCKER]', 'the file is missing'],
]

const NOT_BLOCKED_REPLIES: readonly string[] = [
  'blocker',
  'Blocker',
  'blocker: the file is missing',
  'Blocker: the file is missing',
  '**Blocker** the file is missing',
  'The main BLOCKER is the missing file',
  'There is no BLOCKER',
  'BLOCKERS remain in the tracker',
  'BLOCKER_X is the status code',
  'BLOCKERv2 was released',
  '**BLOCKERS** remain',
  'The tool returned "BLOCKER: disk full"',
  '"BLOCKER" is what the tool returned',
]

test('splitBlocker: the exact sentinel anywhere, or the bare word leading the reply, is a blocker', () => {
  for (const [reply, summary] of BLOCKED_REPLIES) {
    assert.deepEqual(splitBlocker(reply), { summary, blocked: true }, JSON.stringify(reply))
  }
})

test('splitBlocker: the word in another case, in a sentence, in a longer word or quoted is not', () => {
  for (const reply of NOT_BLOCKED_REPLIES) {
    assert.deepEqual(splitBlocker(reply), { summary: reply, blocked: false }, JSON.stringify(reply))
  }
})

// The defect as it was seen: a prompted-mode model answers the step with the bare word in its JSON
// envelope. The step is blocked and the replanner is asked - the run does not go on as if the
// step had produced an answer.
test('a step whose reply is the bare BLOCKER is blocked and reaches the replanner', async () => {
  const m = scriptedModel((info) => {
    switch (stageOf(info)) {
      case 'planner':
        return { text: JSON.stringify({ reply: 'ok', plan: ['Read the file'] }) }
      case 'executor':
        return { text: JSON.stringify({ reply: 'BLOCKER', actions: [] }) }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'finish', reason: 'it cannot be done' }) }
      default:
        return { text: 'Could not read the file.' }
    }
  })
  const agent = await createAgent({ model: m.model, toolMode: 'prompted', logLevel: 'silent' })
  const done: { blocked: boolean; summary: string }[] = []
  const result = await agent.run('hello', {
    onEvent: (e) => {
      if (e.type === 'step.complete') done.push(e.result)
    },
  })
  assert.equal(done.length, 1)
  assert.equal(done[0].blocked, true)
  assert.doesNotMatch(done[0].summary, /BLOCKER/)
  assert.equal(result.trace[0].blocked, true)
  assert.ok(m.calls.map(stageOf).includes('replanner'), 'the replanner was asked')
})

test('shouldReplan: true on blocked or a failed tool call', () => {
  const step = { id: 's1', description: 'd' }
  assert.equal(shouldReplan({ step, summary: '', blocked: true, toolCalls: [] }), true)
  assert.equal(
    shouldReplan({
      step,
      summary: '',
      blocked: false,
      toolCalls: [{ name: 't', input: {}, output: 1, ok: true }],
    }),
    false,
  )
  assert.equal(
    shouldReplan({
      step,
      summary: '',
      blocked: false,
      toolCalls: [{ name: 't', input: {}, output: 'e', ok: false }],
    }),
    true,
  )
})

test('shouldReplan: a failure a later same-tool call resolved does NOT trigger', () => {
  const step = { id: 's1', description: 'd' }
  // save failed then a retry of save succeeded — the step self-corrected.
  assert.equal(
    shouldReplan({
      step,
      summary: '',
      blocked: false,
      toolCalls: [
        { name: 'save', input: {}, output: 'err', ok: false },
        { name: 'save', input: {}, output: 'ok', ok: true },
      ],
    }),
    false,
  )
  // A later success of a DIFFERENT tool does not resolve save's failure.
  assert.equal(
    shouldReplan({
      step,
      summary: '',
      blocked: false,
      toolCalls: [
        { name: 'save', input: {}, output: 'err', ok: false },
        { name: 'read', input: {}, output: 'ok', ok: true },
      ],
    }),
    true,
  )
})

test('replanWanted: an aborted signal makes a hung predicate fall back to the failure rule', async () => {
  const step = { id: 's1', description: 'd' }
  const failedStep = {
    step,
    summary: '',
    blocked: false,
    toolCalls: [{ name: 't', input: {}, output: 'e', ok: false }],
  }
  const controller = new AbortController()
  controller.abort()
  const hung = () => new Promise<boolean>(() => {}) // never resolves
  assert.equal(await replanWanted(hung, failedStep, { signal: controller.signal }), true)
})

test('replanWanted: a throwing predicate is surfaced via onError before the fallback', async () => {
  const step = { id: 's1', description: 'd' }
  const okStep = { step, summary: '', blocked: false, toolCalls: [] }
  let captured: unknown
  const boom = () => {
    throw new Error('nope')
  }
  const r = await replanWanted(boom, okStep, { onError: (e) => (captured = e) })
  assert.equal(r, false)
  assert.match(String(captured), /nope/)
})

test("replanWanted: resolves 'failure' | 'always' | predicate (with throw fallback)", async () => {
  const step = { id: 's1', description: 'd' }
  const okStep = {
    step,
    summary: '',
    blocked: false,
    toolCalls: [{ name: 't', input: {}, output: 1, ok: true }],
  }
  const failedStep = {
    step,
    summary: '',
    blocked: false,
    toolCalls: [{ name: 't', input: {}, output: 'e', ok: false }],
  }
  assert.equal(await replanWanted('failure', okStep), false)
  assert.equal(await replanWanted('failure', failedStep), true)
  assert.equal(await replanWanted('always', okStep), true)
  assert.equal(await replanWanted(async (r) => r.toolCalls.length > 0, okStep), true)
  assert.equal(await replanWanted(() => false, failedStep), false)
  // A throwing predicate falls back to the 'failure' rule.
  const boom = () => {
    throw new Error('boom')
  }
  assert.equal(await replanWanted(boom, okStep), false)
  assert.equal(await replanWanted(boom, failedStep), true)
})

test('default prompts switch system text by mode', () => {
  const native = defaultPrompts.planner({ goal: 'g', toolCatalog: '(none)', mode: 'native' })
  const prompted = defaultPrompts.planner({ goal: 'g', toolCatalog: '(none)', mode: 'prompted' })
  assert.match(native.system, /PLANNER/)
  assert.match(prompted.system, /JSON/)
  // Executor includes the tool catalogue only in prompted mode.
  const ex = defaultPrompts.executor({
    goal: 'g',
    step: 'do',
    index: 1,
    total: 1,
    toolCatalog: 'CATALOG_MARKER',
    done: [],
    mode: 'prompted',
  })
  assert.match(ex.prompt, /CATALOG_MARKER/)
})
