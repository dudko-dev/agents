// A test run's result as the chat shows it (`src/test-run.ts`): the counts read from the runner's
// summary, the view built from the tool's result - which is data, so a wrong shape shows nothing
// and a place is text.
import assert from 'node:assert/strict'
import test from 'node:test'
import { SHOWN_FAILURES, testCounts, testRunView } from '../src/test-run.ts'

test("the counts from the runner's summary: vitest, jest, node:test, pytest, mocha, cargo", () => {
  assert.deepEqual(testCounts(' Test Files  1 failed (1)\n      Tests  1 failed | 3 passed (4)'), {
    passed: 3,
    failed: 1,
  })
  assert.deepEqual(testCounts('Tests:       2 failed, 10 passed, 12 total'), {
    passed: 10,
    failed: 2,
  })
  assert.deepEqual(testCounts('# tests 5\n# pass 4\n# fail 1\n'), { passed: 4, failed: 1 })
  assert.deepEqual(testCounts('==== 1 failed, 7 passed in 0.12s ===='), { passed: 7, failed: 1 })
  assert.deepEqual(testCounts('  3 passing (20ms)\n  1 failing'), { passed: 3, failed: 1 })
  assert.deepEqual(testCounts('test result: FAILED. 8 passed; 2 failed; 0 ignored'), {
    passed: 8,
    failed: 2,
  })
  assert.deepEqual(testCounts('all good: 6 passed'), { passed: 6 })
  assert.equal(testCounts('compiling…\ndone'), undefined)
})

test('the view: state, counts, the first failure places, the rest counted', () => {
  const failures = Array.from({ length: SHOWN_FAILURES + 3 }, (_, i) => ({
    path: `src/t${i}.test.ts`,
    line: i + 1,
  }))
  const v = testRunView({ passed: false, exitCode: 1, counts: { failed: 8, passed: 2 }, failures })!
  assert.equal(v.state, 'failed')
  assert.equal(v.summary, '8 failed · 2 passed')
  assert.deepEqual(
    v.failures,
    failures.slice(0, SHOWN_FAILURES).map((f) => `${f.path}:${f.line}`),
  )
  assert.equal(v.more, 3)
  assert.deepEqual(testRunView({ passed: true, exitCode: 0, failures: [] }), {
    state: 'passed',
    summary: 'exit code 0',
    failures: [],
    more: 0,
  })
  assert.equal(testRunView({ passed: false, timedOut: true })!.state, 'timed out')
  assert.equal(testRunView({ passed: false, stopped: true })!.state, 'stopped')
})

test('guard: the result is data - a wrong shape shows nothing, odd places are left out', () => {
  for (const bad of [undefined, null, 'passed', 42, {}, { passed: 'yes' }, { error: 'refused' }]) {
    assert.equal(testRunView(bad), undefined, JSON.stringify(bad))
  }
  const v = testRunView({
    passed: false,
    counts: { failed: -1, passed: 'x' },
    failures: [{ path: 'a.ts', line: 'x' }, { path: 1, line: 2 }, null, { path: 'b.ts', line: 3 }],
  })!
  assert.deepEqual(v.failures, ['b.ts:3'])
  assert.equal(v.summary, '')
})
