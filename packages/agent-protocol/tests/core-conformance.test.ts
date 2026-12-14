// Core conformance: both existing cores - the Node core (@dudko.dev/agent) and the browser core
// (@dudko.dev/agent-web, run under Node) - pass every scenario of conformance/core/scenarios
// through their harnesses, the common expectation and their own (`expect.cores`: the recorded
// differences). And the runner fails a harness that breaks the contract.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PROTOCOL_VERSION } from '../src/conformance.ts'
import { loadCoreScenarios, runCoreConformance } from '../conformance/core-runner.ts'
import { PACKAGE_ROOT } from '../src/paths.ts'

const harness = (file: string): string =>
  `node --experimental-strip-types --disable-warning=ExperimentalWarning conformance/core/${file}`

test('the core scenarios are well formed', () => {
  const scenarios = loadCoreScenarios()
  assert.ok(scenarios.length >= 8)
  const names = new Set<string>()
  for (const s of scenarios) {
    assert.equal(s.protocolVersion, PROTOCOL_VERSION)
    assert.ok(!names.has(s.name), s.name)
    names.add(s.name)
    assert.ok(s.goal && s.description && s.model && s.expect, s.name)
    for (const [core, own] of Object.entries(s.expect.cores ?? {})) {
      assert.ok(own.note.length > 10, `${s.name}: the ${core} difference says what it is`)
    }
  }
  for (const want of [
    'direct-answer',
    'plan-two-steps',
    'tool-call',
    'failed-step-replan',
    'ask-user-answered',
    'approval-denied',
    'compaction-triggered',
    'output-cap-hit',
    'subagent-spawned',
    'subagent-refused',
    'triage-direct',
    'tool-search',
    'mcp-tool-call',
    'mcp-legacy-sse',
    'mcp-legacy-sse-drop',
    'mcp-enterprise',
    'mcp-skill-read',
    'learned-lesson',
    'bare-blocker',
  ]) {
    assert.ok(names.has(want), `no core scenario ${want}`)
  }
})

for (const [core, file] of [
  ['node', 'harness-node.ts'],
  ['web', 'harness-web.ts'],
] as const) {
  test(`the ${core} core passes every core scenario`, async () => {
    const results = await runCoreConformance({
      harness: harness(file),
      cwd: PACKAGE_ROOT,
      print: () => {},
    })
    assert.equal(results.length, loadCoreScenarios().length)
    for (const r of results) {
      assert.equal(r.core, core, r.name)
      assert.deepEqual(r.failures, [], `${r.name}\n${r.stderr}`)
    }
  })
}

test('the runner fails a harness that breaks the contract', async () => {
  // Prints its name and a result, but no event, and a stray line.
  const script = [
    "process.stdin.resume();process.stdin.on('end',()=>{",
    "console.log(JSON.stringify({harness:{core:'fake',version:'0'}}));",
    "console.log('not json');",
    "console.log(JSON.stringify({result:{text:'',steps:0,stopped:false,usage:{inputTokens:0,outputTokens:0,totalTokens:0}}}))",
    '})',
  ].join('')
  const [result] = await runCoreConformance({
    harness: `node -e "${script}"`,
    only: ['tool-call'],
    print: () => {},
  })
  assert.equal(result?.ok, false)
  const text = result!.failures.join('\n')
  assert.match(text, /stdout line 2 is not JSON/)
  assert.match(text, /events: expected \{"type":"step.tool-call"/)
  assert.match(text, /result text/)
})
