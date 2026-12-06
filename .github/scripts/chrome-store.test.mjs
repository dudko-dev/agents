// node --test .github/scripts/chrome-store.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compareVersions, decide, summarize } from './chrome-store.mjs'

const rev = (state, ...versions) => ({
  state,
  distributionChannels: versions.map((crxVersion) => ({ crxVersion, deployPercentage: 100 })),
})

test('versions compare number by number, a missing part as 0', () => {
  assert.equal(compareVersions('0.1.0', '0.1.0'), 0)
  assert.equal(compareVersions('0.1', '0.1.0.0'), 0)
  assert.equal(compareVersions('0.1.10', '0.1.9'), 1) // not a string compare
  assert.equal(compareVersions('0.1.9', '0.1.10'), -1)
  assert.equal(compareVersions('1.0', '0.99.99.99'), 1)
  assert.equal(compareVersions('0.2.0.1', '0.2.0'), 1)
})

test('a version Chrome would not take is refused, not compared', () => {
  for (const bad of ['', '1.2.3.4.5', 'v1.0', '1.0-beta', '1..2', undefined, '123456']) {
    assert.throws(() => compareVersions(bad, '1.0'), /not a Chrome extension version/, String(bad))
  }
  assert.throws(() => decide({}, '1.0-beta'), /not a Chrome extension version/)
})

test('a new item version is published', () => {
  assert.equal(decide({}, '0.1.0').action, 'publish')
  const status = { publishedItemRevisionStatus: rev('PUBLISHED', '0.1.0') }
  assert.equal(decide(status, '0.1.1').action, 'publish')
  assert.equal(decide(status, '0.2').action, 'publish')
})

test('the published version is skipped', () => {
  const d = decide({ publishedItemRevisionStatus: rev('PUBLISHED', '0.1.0') }, '0.1.0')
  assert.equal(d.action, 'skip')
  assert.match(d.reason, /already published/)
  // to trusted testers counts too
  assert.equal(
    decide({ publishedItemRevisionStatus: rev('PUBLISHED_TO_TESTERS', '0.1.0') }, '0.1.0').action,
    'skip',
  )
})

test('the same version in review or staged is skipped', () => {
  const base = { publishedItemRevisionStatus: rev('PUBLISHED', '0.1.0') }
  const pending = decide(
    { ...base, submittedItemRevisionStatus: rev('PENDING_REVIEW', '0.1.1') },
    '0.1.1',
  )
  assert.deepEqual(pending.action, 'skip')
  assert.match(pending.reason, /pending review/)
  const staged = decide({ ...base, submittedItemRevisionStatus: rev('STAGED', '0.1.1') }, '0.1.1')
  assert.equal(staged.action, 'skip')
  assert.match(staged.reason, /staged/)
})

test('a rejected or cancelled submission of this version does not block a new one', () => {
  const base = { publishedItemRevisionStatus: rev('PUBLISHED', '0.1.0') }
  for (const state of ['REJECTED', 'CANCELLED']) {
    const d = decide({ ...base, submittedItemRevisionStatus: rev(state, '0.1.1') }, '0.1.1')
    assert.equal(d.action, 'publish', state)
  }
})

test('a version older than the published one is refused, naming the fix', () => {
  const d = decide({ publishedItemRevisionStatus: rev('PUBLISHED', '0.1.10') }, '0.1.9')
  assert.equal(d.action, 'refuse')
  assert.match(d.reason, /older than the published 0\.1\.10/)
  assert.match(d.reason, /manifest\.json/)
})

test('another version still in review or staged is refused: a person decides first', () => {
  const base = { publishedItemRevisionStatus: rev('PUBLISHED', '0.1.0') }
  for (const state of ['PENDING_REVIEW', 'STAGED']) {
    const d = decide({ ...base, submittedItemRevisionStatus: rev(state, '0.1.1') }, '0.1.2')
    assert.equal(d.action, 'refuse', state)
    assert.match(d.reason, /0\.1\.1/)
  }
})

test('a taken-down item and an upload still processing are refused', () => {
  assert.equal(decide({ takenDown: true }, '0.1.0').action, 'refuse')
  assert.equal(decide({ lastAsyncUploadState: 'IN_PROGRESS' }, '0.1.0').action, 'refuse')
  assert.equal(decide({ lastAsyncUploadState: 'SUCCEEDED' }, '0.1.0').action, 'publish')
  assert.equal(decide({ lastAsyncUploadState: 'FAILED' }, '0.1.0').action, 'publish')
})

test('the summary names both revisions and their states', () => {
  const md = summarize({
    publishedItemRevisionStatus: rev('PUBLISHED', '0.1.0'),
    submittedItemRevisionStatus: rev('PENDING_REVIEW', '0.1.1'),
    warned: true,
  })
  assert.match(md, /\| Published \| 0\.1\.0 \| published \|/)
  assert.match(md, /\| Submitted \| 0\.1\.1 \| pending review \|/)
  assert.match(md, /Warned/)
  assert.match(summarize({}), /\| Published \| - \| - \|/)
})
