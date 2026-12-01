import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import {
  approvalSummaryOf,
  createAgent,
  defineTool,
  toolRunContextOf,
  withApprovalSummary,
  type AgentEvent,
  type ToolApprovalRequest,
} from '../dist/index.js'
import { scriptedModel, stageOf } from './helpers/scripted-model.ts'

// A tool's approval summary (`withApprovalSummary`): the host's own words about a call, on the
// request and the `tool.approval-requested` event, cleaned and capped - and the call's id on the
// request. The Node package has the same (`tests/approval.test.ts`).

const planJson = JSON.stringify({ thought: 'Plan.', steps: [{ description: 'Step s1' }] })

const runWith = async (summarize: (input: unknown) => unknown) => {
  const requests: ToolApprovalRequest[] = []
  const events: AgentEvent[] = []
  const seen: unknown[] = []
  const { model } = scriptedModel((info) => {
    switch (stageOf(info)) {
      case 'planner':
        return { text: planJson }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
      case 'synthesizer':
        return { text: 'All done.' }
      default:
        return info.toolResults < 1
          ? { toolCalls: [{ name: 'save_note', args: { text: 'a' } }] }
          : { text: 'reported' }
    }
  })
  const tool = withApprovalSummary(
    defineTool({
      description: 'Save a note',
      inputSchema: z.object({ text: z.string() }),
      execute: async ({ text }) => `saved ${text}`,
    }),
    (input) => {
      seen.push(input)
      return summarize(input) as string
    },
  )
  assert.equal(typeof approvalSummaryOf(tool), 'function')
  const agent = await createAgent({
    model,
    toolMode: 'native',
    tools: { save_note: tool },
    toolApproval: {
      mode: 'ask-all',
      onRequest: (req) => {
        requests.push(req)
        return { approved: true }
      },
    },
  })
  await agent.run('Save it', { onEvent: (e) => events.push(e) })
  return { requests, events, seen }
}

test('approval summary: on the request and the event, cleaned and capped; the call id on the request', async () => {
  const { requests, events, seen } = await runWith(
    () => `note: a\u0007‮\r\n+1 -0 lines${'x'.repeat(5000)}`,
  )
  assert.deepEqual(seen, [{ text: 'a' }])
  const summary = requests[0]?.summary ?? ''
  assert.ok(summary.startsWith('note: a\n+1 -0 lines'), summary.slice(0, 40))
  assert.equal(summary.length, 4000)
  assert.equal(typeof requests[0]?.toolCallId, 'string')
  const ev = events.find((e) => e.type === 'tool.approval-requested') as { summary?: string }
  assert.equal(ev.summary, summary)
})

test('approval summary: one that throws or is empty is left out; the call is still asked', async () => {
  for (const bad of [
    () => {
      throw new Error('x')
    },
    () => '   ',
    () => 42,
  ]) {
    const { requests } = await runWith(bad)
    assert.equal(requests.length, 1)
    assert.equal(requests[0]?.summary, undefined)
  }
})

test('approval summary: a tool that asks inside (agentRun.approve) gives the card its own words too', async () => {
  const requests: ToolApprovalRequest[] = []
  const events: AgentEvent[] = []
  const { model } = scriptedModel((info) => {
    switch (stageOf(info)) {
      case 'planner':
        return { text: planJson }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
      case 'synthesizer':
        return { text: 'All done.' }
      default:
        return info.toolResults < 1
          ? { toolCalls: [{ name: 'press', args: { ref: 'e1' } }] }
          : { text: 'reported' }
    }
  })
  const press = defineTool({
    description: 'Press a button',
    inputSchema: z.object({ ref: z.string() }),
    // Runs at the outer gate, asks inside with what it really targets.
    readOnly: true,
    execute: async ({ ref }, options) => {
      await toolRunContextOf(options)!.approve(
        'press@example.com',
        { ref, element: 'button "Pay"' },
        false,
        (input) => `Click button “Pay” (${(input as { ref: string }).ref}) on example.com\u0007`,
      )
      return 'pressed'
    },
  })
  const agent = await createAgent({
    model,
    toolMode: 'native',
    tools: { press },
    toolApproval: {
      mode: 'ask-writes',
      onRequest: (req) => {
        requests.push(req)
        return { approved: true }
      },
    },
  })
  await agent.run('Press it', { onEvent: (e) => events.push(e) })
  assert.equal(requests.length, 1)
  assert.equal(requests[0]?.toolName, 'press@example.com')
  assert.equal(requests[0]?.summary, 'Click button “Pay” (e1) on example.com')
  const ev = events.find((e) => e.type === 'tool.approval-requested') as { summary?: string }
  assert.equal(ev.summary, requests[0]?.summary)
})
