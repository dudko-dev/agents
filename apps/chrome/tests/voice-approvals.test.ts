import assert from 'node:assert/strict'
import { test } from 'node:test'
import { decideToolPermission } from '@dudko.dev/agent-web'
import { voiceAutopilotStep } from '@dudko.dev/agent-web-ui/voice-session'
import { PAGE_TOOL_SPECS } from '../src/page-tools.ts'
import { pageGateName } from '../src/site-rules.ts'
import { DESTRUCTIVE_RULES, TOOL_RULES, TOOL_SPECS } from '../src/tools.ts'
import { needsPress, VOICE_APPROVALS } from '../src/voice-approvals.ts'

const SITE = 'https://example.com'
const asks = (name: string) => needsPress({ name })

test('guard: closing a window or tabs takes a press, whatever else the tab tools do not', () => {
  assert.equal(asks('tabs_close'), true)
  assert.equal(asks('windows_close'), true)
  for (const name of Object.keys(TOOL_SPECS))
    assert.equal(asks(name), Object.hasOwn(DESTRUCTIVE_RULES, name), name)
})

test('guard: a secret field takes a press, by whichever tool it is typed into', () => {
  for (const tool of Object.keys(PAGE_TOOL_SPECS))
    assert.equal(asks(pageGateName(`${tool}_secret`, SITE)), true, tool)
})

test('guard: running code on a page takes a press; other page actions take a spoken yes', () => {
  assert.equal(asks(pageGateName('page_run_js', SITE)), true)
  for (const [tool, spec] of Object.entries(PAGE_TOOL_SPECS))
    assert.equal(asks(pageGateName(tool, SITE)), spec.kind === 'code', tool)
  // A site's own tool, a server's tool, the app's tools: as on the web.
  for (const name of [pageGateName('site_tool_call', SITE), 'server__send', 'fs_write'])
    assert.equal(asks(name), false, name)
  // A site whose name says "_secret" makes no card of another tool button-only.
  assert.equal(asks(pageGateName('page_click', 'https://a_secret')), false)
})

test('guard: both voice modes get the press rule, and an autopilot that follows the chat', () => {
  assert.equal(VOICE_APPROVALS.needsPress, needsPress)
  assert.equal(VOICE_APPROVALS.autopilotFollowsChat, true)
})

test('guard: in the chat’s Auto a voice autopilot runs what Auto runs, and no card’s call', () => {
  // Every name a call of the extension's that may change something reaches the gate under.
  const names = [
    ...Object.entries(TOOL_SPECS).flatMap(([name, spec]) => (spec.readOnly ? [] : [name])),
    ...Object.keys(PAGE_TOOL_SPECS).flatMap((tool) => [
      pageGateName(tool, SITE),
      pageGateName(`${tool}_secret`, SITE),
    ]),
    pageGateName('site_tools_list', SITE),
    pageGateName('site_tool_call', SITE),
  ]
  const runs: string[] = []
  for (const name of names) {
    const auto = decideToolPermission({
      toolName: name,
      readOnly: false,
      mode: 'autopilot',
      rules: TOOL_RULES,
    })
    const step = voiceAutopilotStep(
      {
        id: 'a',
        name,
        input: {},
        readOnly: false,
        status: 'pending',
        // Auto asks here only where a rule does, and the request then names the rule.
        ...(auto === 'ask' ? { rule: 'a rule' } : {}),
      },
      {
        autopilot: true,
        mode: 'autopilot',
        undoable: false,
        earlier: false,
        needsPress: needsPress({ name }),
      },
    )
    assert.equal(step === 'run', auto === 'allow', name)
    if (step === 'run') runs.push(name)
  }
  // Nothing on a page and no closing: opening, moving and focusing.
  assert.deepEqual(runs.sort(), [
    'tabs_focus',
    'tabs_move',
    'tabs_open',
    'windows_create',
    'windows_focus',
  ])
})
