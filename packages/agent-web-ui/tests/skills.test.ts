import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentEvent, McpSkillConsentView } from '@dudko.dev/agent-web'
import {
  agentStateReducer,
  createInitialAgentState,
  type AgentAction,
  type AgentUiState,
} from '../dist/index.js'

// An MCP server's skill about to enter the agent's context (the core's `tool.approval-requested`
// with `skill`): what the reducer keeps - the server's text only while the request is open - and
// the card, which says whose skill it is, shows its text as text, and answers through the same
// approve / deny as a tool call. e2e/mcp.spec.ts drives it in the demo against a real server.

const event = (state: AgentUiState, e: AgentEvent): AgentUiState =>
  agentStateReducer(state, { type: 'event', event: e } as AgentAction)

const BODY = '# PDF processing\n\nFill the form. <img src=x onerror=alert(1)> PDF-PROCESSING-BODY'
const view = (over: Partial<McpSkillConsentView> = {}): McpSkillConsentView => ({
  server: 'docs',
  name: 'docs/pdf-processing',
  skill: 'pdf-processing',
  uri: 'skill://pdf-processing/SKILL.md',
  description: 'Extract, fill and assemble PDF documents',
  size: 1234,
  totalSize: 1500,
  files: ['references/FORMS.md', 'scripts/extract.py'],
  fileCount: 2,
  body: BODY,
  consent: 'once-per-skill',
  ...over,
})
const requested = (skill: McpSkillConsentView, id = 'q1'): AgentEvent => ({
  type: 'tool.approval-requested',
  id,
  name: 'load_skill',
  input: { name: skill.name },
  readOnly: true,
  skill,
})

test('reducer: a skill request keeps the view while pending, drops the text once decided', () => {
  let s = event(createInitialAgentState(), { type: 'run.start', goal: 'fill it', runId: 'r1' })
  s = event(s, requested(view()))
  const pending = s.approvals[0]
  assert.equal(pending.status, 'pending')
  assert.equal(pending.name, 'load_skill')
  assert.equal(pending.skill?.name, 'docs/pdf-processing')
  assert.equal(pending.skill?.body, BODY)
  s = event(s, {
    type: 'tool.approval-resolved',
    id: 'q1',
    name: 'load_skill',
    approved: true,
    automatic: false,
  })
  const decided = s.approvals[0]
  assert.equal(decided.status, 'approved')
  assert.equal(decided.skill?.name, 'docs/pdf-processing', 'who and what are kept')
  assert.equal(decided.skill?.body, undefined, 'the server text is not')
  // Nor on the run's message (a saved conversation).
  const message = s.messages.find((m) => m.approvals?.length)
  assert.ok(message)
  assert.ok(!JSON.stringify(message).includes('PDF-PROCESSING-BODY'))
})

test('reducer: a stop denies a pending skill request and drops its text; a helper asking says so', () => {
  let s = event(createInitialAgentState(), { type: 'run.start', goal: 'go', runId: 'r1' })
  s = event(s, requested(view()))
  s = event(s, { type: 'stopped' })
  assert.equal(s.approvals[0].status, 'denied')
  assert.equal(s.approvals[0].skill?.body, undefined)
  // A helper the model started asks through the run's gate: lifted from its envelope.
  let h = event(createInitialAgentState(), { type: 'run.start', goal: 'go', runId: 'r2' })
  h = event(h, {
    type: 'subagent.event',
    id: 'sub-1',
    name: 'helper',
    event: { ...requested(view(), 'q2'), subagent: { id: 'sub-1', depth: 1 } } as AgentEvent,
  } as AgentEvent)
  assert.equal(h.approvals[0].skill?.body, BODY)
  assert.equal(h.approvals[0].subagent?.id, 'sub-1')
  h = event(h, {
    type: 'subagent.event',
    id: 'sub-1',
    name: 'helper',
    event: {
      type: 'tool.approval-resolved',
      id: 'q2',
      name: 'load_skill',
      approved: false,
      automatic: false,
    },
  } as AgentEvent)
  assert.equal(h.approvals[0].status, 'denied')
  assert.equal(h.approvals[0].skill?.body, undefined)
})

test('reducer: a generated skill keeps dynamic once decided - only the text is dropped', () => {
  let s = event(createInitialAgentState(), { type: 'run.start', goal: 'go', runId: 'r1' })
  s = event(s, requested(view({ dynamic: true, noFileListing: true })))
  assert.equal(s.approvals[0].skill?.dynamic, true)
  s = event(s, {
    type: 'tool.approval-resolved',
    id: 'q1',
    name: 'load_skill',
    approved: true,
    automatic: false,
  })
  assert.deepEqual(
    [
      s.approvals[0].skill?.dynamic,
      s.approvals[0].skill?.noFileListing,
      s.approvals[0].skill?.body,
    ],
    [true, true, undefined],
  )
})
