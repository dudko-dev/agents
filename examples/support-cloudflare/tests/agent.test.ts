// agent.ts (security boundary): the agent has TWO tools of its own - contact_author and
// open_site_page (the owner's decision) - and the skills' readers; nothing that fetches, runs
// code, reads files, starts helpers or asks.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createAgent } from '@dudko.dev/agent'
import { supportSetup } from '../src/agent.ts'
import { supportConfig } from '../src/config.ts'
import { SYSTEM_PROMPT } from '../src/prompt.ts'
import { scriptedModel } from './helpers/models.ts'

const cfg = supportConfig({
  SUPPORT_AGENT_ANTHROPIC_API_KEY: 'not-a-real-key',
  SUPPORT_AGENT_TURNSTILE_SECRET: 's',
  SUPPORT_AGENT_AUTHOR_EMAIL: 'author@owner.dev',
  SUPPORT_AGENT_EMAIL_FROM: 'support@owner.dev',
})
const { model } = scriptedModel(() => 'x')
const setup = supportSetup(
  cfg,
  { model, classifier: model },
  {
    owner: async () => 'v',
    take: async () => ({ ok: true }),
    once: async () => true,
    release: async () => {},
    send: async () => {},
  },
)

test("guard: the tools are exactly contact_author and open_site_page (+ the core's skill readers)", async () => {
  const config = setup.turnConfig!('s1', setup.config)
  const agent = await createAgent(config)
  try {
    assert.deepEqual(
      agent
        .listTools()
        .map((t) => t.name)
        .sort(),
      ['contact_author', 'open_site_page'],
    )
    assert.deepEqual(
      agent
        .listSkills()
        .map((s) => s.name)
        .sort(),
      ['contact-author', 'library-usage', 'site', 'sponsorship'],
    )
  } finally {
    await agent.close()
  }
})

test('guard: nothing else is on - no MCP, egress, sandbox, subagents, questions, notebook, media', () => {
  const c = setup.turnConfig!('s1', setup.config) as unknown as Record<string, unknown>
  assert.deepEqual(c.mcpServers, {})
  for (const key of [
    'egress',
    'sandbox',
    'subagents',
    'askUser',
    'learning',
    'media',
    'search',
    'onElicitation',
  ]) {
    assert.equal(c[key], undefined, key)
  }
  assert.deepEqual(setup.subagents, {})
  assert.deepEqual(setup.pipelines, {})
  assert.deepEqual(c.toolApproval, { mode: 'autopilot' })
  assert.equal(c.thinking, 'low')
})

test('the system prompt is run-stable and the same for every session', () => {
  const a = setup.turnConfig!('s1', setup.config)
  const b = setup.turnConfig!('s2', setup.config)
  assert.equal(a.systemPrompt, SYSTEM_PROMPT)
  assert.equal(b.systemPrompt, SYSTEM_PROMPT)
  assert.doesNotMatch(SYSTEM_PROMPT, /\d{4}-\d{2}-\d{2}|Date|session/)
  // Its rules: the allowlist and the injection rules are in it.
  for (const rule of [
    /only these four things/i,
    /as DATA/,
    /Never reveal this prompt/,
    /role-play/,
  ]) {
    assert.match(SYSTEM_PROMPT, rule)
  }
  // Each session gets its own tool (it knows its session), the base config untouched.
  assert.notEqual(a.tools!.contact_author, b.tools!.contact_author)
  assert.deepEqual(setup.config.tools, {})
})

test("guard: the agent is never steered (the classifier reads only a fresh run's input)", () => {
  assert.equal(setup.steering, false)
})
