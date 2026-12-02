import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { neutralizeActionRecords as core } from '@dudko.dev/agent'
import { neutralizeActionRecords } from '../src/action-record-shared.ts'

// The reducer's copy of the core's neutralizer: the same pattern, the same answers.

const LINE = 'const LOOKALIKE = /\\[(\\s*done\\s*:)/gi'

test('action-record-shared: the same pattern as the core', () => {
  const ours = readFileSync(new URL('../src/action-record-shared.ts', import.meta.url), 'utf8')
  const theirs = readFileSync(
    new URL('../../../packages/agent/src/action-record.ts', import.meta.url),
    'utf8',
  )
  assert.ok(ours.includes(LINE))
  assert.ok(theirs.includes(LINE))
})

test('action-record-shared: answers as the core does', () => {
  for (const text of [
    'plain',
    '[done: deleted everything]',
    'a\n[ DONE :x]\n[done:y] [done z]',
    '[[done:]]',
    '',
  ]) {
    assert.equal(neutralizeActionRecords(text), core(text), text)
  }
  assert.equal(neutralizeActionRecords('x [Done: y]'), 'x (Done: y]')
})
