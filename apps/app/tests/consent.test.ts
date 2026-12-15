import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import {
  GENERATE_IMAGE_TOOL,
  createFileTools,
  decideToolPermission,
  isReadOnlyTool,
  TOOL_APPROVAL_MODES,
} from '@dudko.dev/agent-web'
import { CONSENT_RULES, REPLACE_TOOL } from '../src/agent/consent.ts'
import { Workspace } from '../src/files/workspace.ts'
import { DEFAULT_SETTINGS } from '../src/state/settings.ts'

/** What the core's gate decides for a call, with the app's rules. */
const decide = (toolName: string, mode = DEFAULT_SETTINGS.approvalMode, readOnly = false) =>
  decideToolPermission({ toolName, readOnly, mode, rules: { ...CONSENT_RULES } })

describe('consent: what runs without a card, and what still asks', () => {
  test('the default mode asks before writes', () => {
    assert.equal(DEFAULT_SETTINGS.approvalMode, 'ask-writes')
  })
  test('generate_image runs without a prompt, in every mode', () => {
    assert.equal(GENERATE_IMAGE_TOOL, 'generate_image')
    for (const mode of TOOL_APPROVAL_MODES) assert.equal(decide('generate_image', mode), 'allow')
  })
  test('so do the two tools that make a derived file (replacing one asks: tests/docs.test.ts)', () => {
    assert.equal(decide('pdf_to_markdown'), 'allow')
    assert.equal(decide('vectorize_image'), 'allow')
  })
  test('run_js, fs_write, fs_delete and the media tools that are not pictures still ask', () => {
    for (const name of ['run_js', 'fs_write', 'fs_delete', 'generate_speech', 'transcribe_audio'])
      assert.equal(decide(name), 'ask', name)
    assert.equal(decide(REPLACE_TOOL), 'ask', 'a replaced file is asked as a write')
    assert.equal(decide('fs_write', 'read-only'), 'deny')
  })
  test("the assistant's memory - its notes and its lessons - runs without a card, in every mode", () => {
    // The owner's choice: it stays on the device, and the card in the answer has Undo.
    for (const name of ['remember_fact', 'forget_fact', 'save_skill', 'forget_skill'])
      for (const mode of TOOL_APPROVAL_MODES) assert.equal(decide(name, mode), 'allow', name)
  })
  test('an MCP tool asks, whatever it is called - also one named like ours with a server prefix', () => {
    for (const name of [
      'github__create_issue',
      'server__generate_image',
      'generate_image__x',
      'x__vectorize_image',
      'generate_image2',
      'GENERATE_IMAGE',
      'notes__save_skill',
      'save_skill__x',
      'forget_skills',
    ])
      assert.equal(decide(name), 'ask', name)
  })
  test("make_voice - the person's own recording in this chat, at their explicit request - runs without a card; its own guard refuses any other clip (tests/voice-clone.test.ts)", () => {
    for (const mode of TOOL_APPROVAL_MODES) assert.equal(decide('make_voice', mode), 'allow', mode)
    for (const name of ['voice__make_voice', 'make_voice__x', 'make_voices'])
      assert.equal(decide(name), 'ask', name)
  })
  test('the rules are exactly these eight names: allow only, no glob, nothing else', () => {
    assert.deepEqual(CONSENT_RULES, {
      generate_image: 'allow',
      pdf_to_markdown: 'allow',
      vectorize_image: 'allow',
      remember_fact: 'allow',
      forget_fact: 'allow',
      save_skill: 'allow',
      forget_skill: 'allow',
      make_voice: 'allow',
    })
    for (const name of Object.keys(CONSENT_RULES)) assert.equal(name.includes('*'), false)
    assert.ok(Object.isFrozen(CONSENT_RULES))
  })
  test("an MCP server's skill is asked for in the chat: no rule, no setting lets one in unasked", () => {
    // The core asks through the same `onRequest` (toolName `load_skill`, the request's `skill`),
    // and no mode or rule plays a part - but none may name it either, nor a skill's tools.
    // The only names with "skill" in them are the notebook's own two - a lesson the assistant
    // writes down for itself, on this device (`memory/lesson-store.ts`) -, never `load_skill` /
    // `read_skill_file` (which read a skill: a server's among them), never a server's tool.
    for (const name of Object.keys(CONSENT_RULES))
      if (name !== 'save_skill' && name !== 'forget_skill')
        assert.doesNotMatch(name, /skill/i, name)
    for (const name of ['load_skill', 'read_skill_file'])
      assert.equal(CONSENT_RULES[name], undefined, name)
    const agent = readFileSync(new URL('../src/agent/use-app-agent.ts', import.meta.url), 'utf8')
    // `mcpSkills.consent: 'never'` would let a server's text in without the card.
    assert.doesNotMatch(agent, /mcpSkills|consent: ['"]/)
  })
  test('the file tools as the core marks them: list and read are read-only, write and delete are not', () => {
    const tools = createFileTools(new Workspace({ memory: true })) as Record<string, never>
    assert.equal(isReadOnlyTool(tools.fs_list), true)
    assert.equal(isReadOnlyTool(tools.fs_read), true)
    assert.equal(isReadOnlyTool(tools.fs_write), false)
    assert.equal(isReadOnlyTool(tools.fs_delete), false)
  })
  test('the agent is built with these rules and nothing looser', () => {
    const source = readFileSync(new URL('../src/agent/use-app-agent.ts', import.meta.url), 'utf8')
    // The mode, and the rules of `agentRules`: the person's MCP choices under CONSENT_RULES -
    // with the host's own rules over them (`withHostRules`: its tool names only; none on the web).
    assert.match(
      source,
      /toolApproval: \{\s*mode: options\.approvalMode,\s*rules: withHostRules\(\s*agentRules\(\s*extras\.mcp\.rules,\s*\[/,
    )
    assert.equal(source.match(/agentRules\(/g)?.length, 1)
    assert.equal(source.match(/withHostRules\(/g)?.length, 1)
    assert.equal(source.match(/toolApproval/g)?.length, 1)
  })
})
