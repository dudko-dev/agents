import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  acceptReport,
  addressForContext,
  CONTEXT_CHANNEL,
  contextEntries,
  contextOn,
  contextScriptNeeded,
  parseContextSwitches,
  type ContextReport,
} from '../src/page-context.ts'

const ID = 'abcdefghijklmnopabcdefghijklmnop'
const report = (over: Partial<ContextReport> = {}): ContextReport => ({
  channel: CONTEXT_CHANNEL,
  v: 1,
  selection: 'picked text',
  focus: { role: 'textbox', label: 'Search', type: 'input:text' },
  ...over,
})
const tab = { id: 7, url: 'https://shop.example/cart?token=SECRET#x', title: 'Cart' }

test('every switch is off by default, and only true turns one on', () => {
  assert.deepEqual(parseContextSwitches(undefined), { tab: false, selection: false, focus: false })
  assert.deepEqual(parseContextSwitches({ tab: 'yes', selection: 1, focus: true }), {
    tab: false,
    selection: false,
    focus: true,
  })
  assert.equal(contextOn(parseContextSwitches({})), false)
  assert.equal(contextScriptNeeded({ tab: true, selection: false, focus: false }), false)
  assert.equal(contextScriptNeeded({ tab: false, selection: true, focus: false }), true)
})

test('guard: off shares nothing', () => {
  const reports = new Map([[7, report()]])
  assert.deepEqual(
    contextEntries({ switches: parseContextSwitches({}), rules: {}, tab, reports }),
    {},
  )
})

test('guard: the address without its query or fragment; each switch adds only its own part', () => {
  const reports = new Map([[7, report()]])
  assert.equal(addressForContext(tab.url), 'https://shop.example/cart')
  const onlyTab = contextEntries({
    switches: { tab: true, selection: false, focus: false },
    rules: {},
    tab,
    reports,
  })
  assert.deepEqual(onlyTab, { url: 'https://shop.example/cart', title: 'Cart' })
  assert.doesNotMatch(JSON.stringify(onlyTab), /SECRET/)
  assert.deepEqual(
    contextEntries({
      switches: { tab: false, selection: true, focus: true },
      rules: {},
      tab,
      reports,
    }),
    {
      selection: 'picked text',
      'focus.role': 'textbox',
      'focus.label': 'Search',
      'focus.type': 'input:text',
    },
  )
})

test('guard: nothing from a protected page, a denied site, or another tab’s report', () => {
  const all = { tab: true, selection: true, focus: true }
  const reports = new Map([[7, report()]])
  assert.deepEqual(
    contextEntries({ switches: all, rules: {}, tab: { id: 7, url: 'chrome://settings' }, reports }),
    {},
  )
  assert.deepEqual(
    contextEntries({ switches: all, rules: { 'shop.example': 'deny' }, tab, reports }),
    {},
  )
  const other = contextEntries({ switches: all, rules: {}, tab: { ...tab, id: 8 }, reports })
  assert.equal(other.selection, undefined)
  assert.equal(other['focus.role'], undefined)
})

test('guard: a report is taken only from this extension, a tab’s top frame, a readable page, in the strict shape', () => {
  const sender = { id: ID, tab: { id: 7, url: 'https://shop.example/' }, frameId: 0 }
  assert.deepEqual(acceptReport(report(), sender, ID), { tabId: 7, report: report() })
  assert.equal(acceptReport(report(), { ...sender, id: 'other' }, ID), undefined)
  assert.equal(acceptReport(report(), { ...sender, frameId: 3 }, ID), undefined)
  assert.equal(acceptReport(report(), { id: ID }, ID), undefined)
  assert.equal(
    acceptReport(report(), { ...sender, tab: { id: 7, url: 'chrome-extension://x/a.html' } }, ID),
    undefined,
  )
  for (const bad of [
    { ...report(), extra: 1 },
    { ...report(), selection: 'x'.repeat(501) },
    { ...report(), focus: { role: 'textbox', label: 'a', type: 'b', value: 'typed secret' } },
    { ...report(), v: 2 },
    { ...report(), channel: 'dd-agent/browser' },
  ])
    assert.equal(acceptReport(bad, sender, ID), undefined, JSON.stringify(bad))
})
