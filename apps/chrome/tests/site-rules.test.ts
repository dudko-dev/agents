import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  MAX_SITE_RULES,
  PAGE_GATE_RULES,
  deniedSites,
  pageConsent,
  pageGateName,
  parseSiteRules,
  ruleFor,
  siteOf,
} from '../src/site-rules.ts'

test('siteOf: the host of an http(s) address, lower-cased, no trailing dot, no port', () => {
  assert.equal(siteOf('https://Example.COM./a?b'), 'example.com')
  assert.equal(siteOf('http://127.0.0.1:8080/'), '127.0.0.1')
  assert.equal(siteOf('example.com'), 'example.com')
  for (const bad of [
    undefined,
    '',
    'chrome://settings',
    'chrome-extension://abc/x.html',
    'file:///etc/passwd',
    'https://user:pw@example.com/',
    'javascript:alert(1)',
  ])
    assert.equal(siteOf(bad), undefined, String(bad))
})

test('guard: parseSiteRules keeps only exact hosts with a known rule, and at most MAX_SITE_RULES', () => {
  assert.deepEqual(
    parseSiteRules({
      'example.com': 'allow',
      'Example.org': 'allow', // not canonical: dropped
      'evil.com': 'always', // unknown rule
      'chrome://settings': 'allow',
      'a.com/path': 'allow',
      'ok.net': 'deny',
    }),
    { 'example.com': 'allow', 'ok.net': 'deny' },
  )
  for (const junk of [null, 'allow', ['example.com'], 42])
    assert.deepEqual(parseSiteRules(junk), {})
  const many = Object.fromEntries(
    Array.from({ length: MAX_SITE_RULES + 50 }, (_, i) => [`s${i}.com`, 'allow']),
  )
  assert.equal(Object.keys(parseSiteRules(many)).length, MAX_SITE_RULES)
  // A rule named like a prototype key is not one (own keys only).
  assert.equal(
    ruleFor(parseSiteRules(JSON.parse('{"__proto__":"allow"}')), 'https://x.com/'),
    'ask',
  )
})

test('guard: ruleFor - the exact host, else ask; a page that is no site is denied', () => {
  const rules = { 'example.com': 'allow', 'bad.com': 'deny' } as const
  assert.equal(ruleFor(rules, 'https://example.com/x'), 'allow')
  assert.equal(ruleFor(rules, 'https://sub.example.com/'), 'ask')
  assert.equal(ruleFor(rules, 'https://bad.com/'), 'deny')
  assert.equal(ruleFor(rules, 'https://other.org/'), 'ask')
  assert.equal(ruleFor(rules, 'chrome://settings'), 'deny')
  assert.equal(ruleFor(rules, undefined), 'deny')
})

test('guard: pageConsent - deny refuses all; reads follow the rule; actions ask unless allowed; secrets always ask', () => {
  const table: [Parameters<typeof pageConsent>[0], string][] = [
    [{ rule: 'deny', kind: 'read', mode: 'autopilot' }, 'deny'],
    [{ rule: 'deny', kind: 'act', mode: 'autopilot' }, 'deny'],
    [{ rule: 'deny', kind: 'secret', mode: 'ask-all' }, 'deny'],
    [{ rule: 'ask', kind: 'read', mode: 'autopilot' }, 'ask'],
    [{ rule: 'allow', kind: 'read', mode: 'read-only' }, 'allow'],
    [{ rule: 'ask', kind: 'read', mode: 'read-only' }, 'ask'],
    // The chat's Auto mode never skips a card on a page: only the person's site rule does.
    [{ rule: 'ask', kind: 'act', mode: 'autopilot' }, 'ask'],
    [{ rule: 'ask', kind: 'act', mode: 'ask-writes' }, 'ask'],
    [{ rule: 'allow', kind: 'act', mode: 'ask-writes' }, 'allow'],
    [{ rule: 'allow', kind: 'act', mode: 'read-only' }, 'deny'],
    // A password / card / code field: asked every time, even on an allowed site in Auto.
    [{ rule: 'allow', kind: 'secret', mode: 'autopilot' }, 'ask'],
    [{ rule: 'allow', kind: 'secret', mode: 'read-only' }, 'deny'],
    // Code the model wrote, run in the page: asked every time, like a secret field.
    [{ rule: 'allow', kind: 'code', mode: 'autopilot' }, 'ask'],
    [{ rule: 'ask', kind: 'code', mode: 'autopilot' }, 'ask'],
    [{ rule: 'allow', kind: 'code', mode: 'read-only' }, 'deny'],
    [{ rule: 'deny', kind: 'code', mode: 'autopilot' }, 'deny'],
  ]
  for (const [input, want] of table) assert.equal(pageConsent(input), want, JSON.stringify(input))
})

test('the gate asks every page call by an explicit rule (no "Always allow")', () => {
  assert.equal(pageGateName('page_click', 'example.com'), 'page_click@example.com')
  assert.deepEqual(PAGE_GATE_RULES, { '*@*': 'ask' })
})

test('deniedSites: the sites set to Deny, sorted - what web_fetch is kept from', () => {
  const rules = parseSiteRules({
    'b.example': 'deny',
    'a.example': 'deny',
    'c.example': 'ask',
    'd.example': 'allow',
  })
  assert.deepEqual(deniedSites(rules), ['a.example', 'b.example'])
  assert.deepEqual(deniedSites({}), [])
})
