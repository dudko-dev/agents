import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  normalizeSteps,
  parseExecutorResponse,
  parsePlainText,
  parsePlannerResponse,
  parseReplannerResponse,
} from '../dist/index.js'

test('planner: parses reply + plan', () => {
  const r = parsePlannerResponse('{ "reply": "ok", "plan": ["Add title", "Add total"] }')
  assert.equal(r.reply, 'ok')
  assert.deepEqual(r.plan, ['Add title', 'Add total'])
})

test('planner: greeting yields an empty plan (intent gate)', () => {
  const r = parsePlannerResponse('{ "reply": "Hi! What should I build?", "plan": [] }')
  assert.deepEqual(r.plan, [])
  assert.match(r.reply, /Hi/)
})

test('planner: de-duplicates repeated steps (case-insensitive)', () => {
  const r = parsePlannerResponse('{ "plan": ["Add title", "add title", "Add total"] }')
  assert.deepEqual(r.plan, ['Add title', 'Add total'])
})

test('planner: salvages a truncated / looping plan', () => {
  const truncated =
    '{ "reply": "I will build it.", "plan": ["Add a customer line", "Add a customer line", "Add a customer'
  const r = parsePlannerResponse(truncated)
  assert.equal(r.reply, 'I will build it.')
  assert.deepEqual(r.plan, ['Add a customer line'])
})

test('planner salvage: never sweeps fields that follow the plan array', () => {
  // Valid array, truncated LATER in the object — "reply" must not become a step.
  const r = parsePlannerResponse('{ "plan": ["Add title", "Add total"], "reply": "Sure, I')
  assert.deepEqual(r.plan, ['Add title', 'Add total'])
})

test('planner salvage: decodes JSON escapes in salvaged strings', () => {
  const r = parsePlannerResponse('{ "reply": "OK", "plan": ["Say \\"hi\\"", "Add a second')
  assert.deepEqual(r.plan, ['Say "hi"'])
  assert.equal(r.reply, 'OK')
})

test('planner: never surfaces raw JSON as the reply', () => {
  const r = parsePlannerResponse('{ "reply": "Ok", "plan": ["Set background", "Add title')
  assert.equal(r.reply, 'Ok')
  assert.ok(!r.reply.includes('{'))
})

test('executor: parses tool-call actions', () => {
  const r = parseExecutorResponse(
    '{ "reply": "done", "actions": [ { "tool": "add_text", "args": { "text": "Hi" } } ] }',
  )
  assert.equal(r.reply, 'done')
  assert.equal(r.actions.length, 1)
  assert.deepEqual(r.actions[0], { tool: 'add_text', args: { text: 'Hi' } })
})

test('executor: drops malformed actions, keeps valid ones', () => {
  const r = parseExecutorResponse(
    '{ "actions": [ { "tool": "a", "args": {} }, { "no": 1 }, { "tool": 5 } ] }',
  )
  assert.equal(r.actions.length, 1)
  assert.equal(r.actions[0].tool, 'a')
})

test('executor: recovers actions from a code-fenced object', () => {
  const raw = 'Sure:\n```json\n{ "actions": [ { "tool": "x" } ] }\n```'
  const r = parseExecutorResponse(raw)
  assert.equal(r.actions.length, 1)
  assert.deepEqual(r.actions[0], { tool: 'x', args: {} })
})

test('replanner: parses decisions and defaults to continue', () => {
  assert.equal(parseReplannerResponse('{ "decision": "finish" }').decision, 'finish')
  assert.equal(parseReplannerResponse('{ "decision": "revise", "plan": ["redo"] }').plan.length, 1)
  assert.equal(parseReplannerResponse('garbage').decision, 'continue')
})

test('plainText: returns prose, strips JSON', () => {
  assert.equal(parsePlainText('All done!'), 'All done!')
  assert.equal(parsePlainText('{ "reply": "Nice" }'), 'Nice')
  assert.equal(parsePlainText('{ "ops": [] }'), '')
})

test('plainText: an answer keeps its code blocks (the final text is the streamed text)', () => {
  const answer = 'Run this:\n\n```sql\nSELECT 1;\n```\n\nand then `x`.'
  assert.equal(parsePlainText(answer), answer)
  assert.equal(parsePlainText(`<think>hm</think>${answer}\n`), answer)
  // A fenced JSON reply is still unwrapped, and fenced JSON of another shape is still no answer.
  assert.equal(parsePlainText('```json\n{ "reply": "Nice" }\n```'), 'Nice')
  assert.equal(parsePlainText('```json\n{ "ops": [] }\n```'), '')
})

test('normalizeSteps: trims, de-dupes, caps', () => {
  assert.deepEqual(normalizeSteps(['a', ' a ', 'b', 5, null, ''], 2), ['a', 'b'])
})

// Phi-4-mini-instruct on the device (temperature 0) answered the planner's `"plan": ["step text"]`
// with objects. Each is one step, not nothing: an empty plan cost a second planner call.
test('normalizeSteps: an object item is one step from its string and number values, in order', () => {
  // One string.
  assert.deepEqual(normalizeSteps([{ step: ' Look up the order ' }]), ['Look up the order'])
  // Several strings (the measured reply).
  assert.deepEqual(
    normalizeSteps([{ step: 'lookup_order', detail: "!lookup_order(order_id: 'A-1042')" }]),
    ["lookup_order: !lookup_order(order_id: 'A-1042')"],
  )
  // Numbers: an integer without a fraction, a fraction as it is; an exponent-sized one left out.
  assert.deepEqual(
    normalizeSteps([{ id: 1, step: 'Look up', weight: 2.5, whole: 3.0, big: 1e21, tiny: 1e-9 }]),
    ['1: Look up: 2.5: 3'],
  )
  // Nested objects and arrays, booleans, nulls and blank strings are ignored.
  assert.deepEqual(
    normalizeSteps([
      {
        step: 'Call the tool',
        args: { id: 'A-1042' },
        tools: ['lookup'],
        done: false,
        x: null,
        y: ' ',
      },
    ]),
    ['Call the tool'],
  )
  // Nothing usable: dropped, as are an array item and a bare number.
  assert.deepEqual(normalizeSteps([{}, { args: { a: 'b' } }, { ok: true }, ['a'], 5, null]), [])
})

test('normalizeSteps: strings and objects mixed - order kept, de-duplicated across both, capped', () => {
  assert.deepEqual(
    normalizeSteps(['First', { step: 'Second' }, { step: 'first' }, ' third ', { a: 'x', b: 'y' }]),
    ['First', 'Second', 'third', 'x: y'],
  )
  assert.deepEqual(normalizeSteps([{ step: 'a' }, 'b', { step: 'c' }, 'd'], 2), ['a', 'b'])
  const many = Array.from({ length: 20 }, (_, i) => ({ step: `s${i}` }))
  assert.equal(normalizeSteps(many).length, 12)
  // Strings alone behave as before.
  assert.deepEqual(normalizeSteps(['a', ' a ', 'b', 5, null, ''], 2), ['a', 'b'])
})

test('planner / replanner: a plan of objects is a plan; skills stay names', () => {
  const r = parsePlannerResponse(
    `{ "reply": "", "plan": [ { "step": "lookup_order", "detail": "!lookup_order(order_id: 'A-1042')" } ], "skills": [ { "name": "orders" }, "billing" ] }`,
  )
  assert.deepEqual(r.plan, ["lookup_order: !lookup_order(order_id: 'A-1042')"])
  assert.deepEqual(r.skills, ['billing'])
  const re = parseReplannerResponse(
    '{ "decision": "revise", "reason": "r", "plan": [ { "step": "Retry", "n": 2 }, "Report" ] }',
  )
  assert.deepEqual(re.plan, ['Retry: 2', 'Report'])
})

test('parsers never throw on garbage', () => {
  assert.doesNotThrow(() => parsePlannerResponse('{ broken ]['))
  assert.doesNotThrow(() => parseExecutorResponse(''))
  assert.doesNotThrow(() => parseReplannerResponse('...'))
})

// Real outputs of local reasoning models (WebLLM's Qwen3 / Qwen3.5 with thinking on, DeepSeek-R1
// distills behind llama.cpp): their thoughts are never the answer - whole, cut off by the output
// cap before `</think>`, or with the opener left in the prompt template.
test('plainText: inline thoughts are never the answer - closed, unterminated (the output cap), opener in the template, <thinking>', () => {
  const qwen3 =
    '<think>\nOkay, the user is asking for a bicycle. Let me check the system prompt: "You are the SYNTHESIZER..." I should answer briefly.\n</think>\n\nHere is the bicycle you asked for.'
  assert.equal(parsePlainText(qwen3), 'Here is the bicycle you asked for.')
  // Qwen3.5 9B on the device, cut off by the output cap while it thought (the owner's report).
  const cut =
    '<think>\nThinking Process:\n\n1.  **Analyze the Request:**\n    *   GOAL: draw a bicycle.\n    *   SYSTEM: "You are the SYNTHESIZER. Answer the user\'s goal from what the agent did'
  assert.equal(parsePlainText(cut), '')
  assert.equal(parsePlainText(`  ${cut}`), '')
  // Text before a block that never ends is kept; the block is not.
  assert.equal(parsePlainText('Done.\n<think>\nwait, did I'), 'Done.')
  // DeepSeek-R1 distill: the template opened the block, the output starts inside it.
  const r1 = 'Okay, so the user wants the capital of France. That is Paris.\n</think>\n\nParis.'
  assert.equal(parsePlainText(r1), 'Paris.')
  assert.equal(parsePlainText('<THINK>x</THINK>Yes.'), 'Yes.')
  assert.equal(parsePlainText('<thinking>\nhm\n</thinking>\nYes.'), 'Yes.')
  assert.equal(parsePlainText('<thinking>\nstill going'), '')
  // A JSON reply after the thoughts is still unwrapped.
  assert.equal(parsePlainText('<think>plan</think>{ "reply": "Nice" }'), 'Nice')
})
