import assert from 'node:assert/strict'
import { test } from 'node:test'
import { linkHostAllowed, linkPolicyOf, parseLinkHosts } from '../dist/markdown.js'

/** The link allowlist of a public chat (`links.ts`): every rule is a guard. */

const HOSTS = [
  'dudko.dev',
  'agent.dudko.dev',
  'github.com/dudko-dev',
  'npmjs.com/package/@dudko.dev',
]

test('guard: a listed host is kept, any case; a path entry takes its prefix by whole segments', () => {
  for (const ok of [
    'https://dudko.dev',
    'https://dudko.dev/donate',
    'HTTPS://Agent.Dudko.DEV/docs/?q=1#x',
    'http://agent.dudko.dev/app/',
    'https://github.com/dudko-dev',
    'https://github.com/dudko-dev/agents/issues',
    'https://npmjs.com/package/@dudko.dev/agent',
  ]) {
    assert.equal(linkHostAllowed(ok, HOSTS), true, ok)
  }
})

test('guard: another host, a subdomain or a look-alike is text', () => {
  for (const no of [
    'https://evil.com',
    'https://evil.dudko.dev/',
    'https://dudko.dev.evil.com/',
    'https://xdudko.dev/',
    'https://github.com/',
    'https://github.com/someone-else/repo',
    'https://github.com/dudko-devil/agents',
    'https://npmjs.com/package/left-pad',
    'https://npmjs.com/package/@dudko.devil/x',
  ]) {
    assert.equal(linkHostAllowed(no, HOSTS), false, no)
  }
})

test('guard: a user, a password or a port in the address is text', () => {
  assert.equal(linkHostAllowed('https://dudko.dev@evil.com/', HOSTS), false)
  assert.equal(linkHostAllowed('https://user@dudko.dev/', HOSTS), false)
  assert.equal(linkHostAllowed('https://user:pw@dudko.dev/', HOSTS), false)
  assert.equal(linkHostAllowed('https://dudko.dev:8443/', HOSTS), false)
})

test('guard: http(s) only - mailto, javascript, data and the rest are text', () => {
  for (const no of [
    'mailto:me@dudko.dev',
    'javascript:alert(1)//dudko.dev',
    'data:text/html,dudko.dev',
    'ftp://dudko.dev/',
    '//dudko.dev/',
    '/relative',
    'not a url',
  ]) {
    assert.equal(linkHostAllowed(no, HOSTS), false, no)
  }
})

test('guard: the path is judged after the parser normalised it, never decoded past it', () => {
  // Dot segments climb out of the allowed prefix: refused.
  assert.equal(linkHostAllowed('https://github.com/dudko-dev/../evil/x', HOSTS), false)
  assert.equal(linkHostAllowed('https://github.com/dudko-dev/%2e%2e/evil', HOSTS), false)
  // An encoded slash is not a segment boundary of the prefix.
  assert.equal(linkHostAllowed('https://github.com/dudko-dev%2Fevil', HOSTS), false)
  // ...and into it: the same place as written plainly.
  assert.equal(linkHostAllowed('https://github.com/x/../dudko-dev/agents', HOSTS), true)
})

test('linkPolicyOf binds a list; an empty list keeps nothing', () => {
  assert.equal(linkPolicyOf(HOSTS)('https://dudko.dev/'), true)
  assert.equal(linkPolicyOf([])('https://dudko.dev/'), false)
})

test('guard: parseLinkHosts - commas or blanks; a malformed entry empties the list, never opens it', () => {
  assert.equal(parseLinkHosts(null), undefined)
  assert.equal(parseLinkHosts(undefined), undefined)
  assert.deepEqual(
    parseLinkHosts(' dudko.dev, github.com/dudko-dev\n npmjs.com/package/@dudko.dev '),
    ['dudko.dev', 'github.com/dudko-dev', 'npmjs.com/package/@dudko.dev'],
  )
  assert.deepEqual(parseLinkHosts(''), [])
  for (const bad of [
    'https://dudko.dev',
    'dudko.dev?x=1',
    'dudko.dev#x',
    'me@dudko.dev',
    'dudko.dev:80',
    '*',
  ]) {
    assert.deepEqual(parseLinkHosts(`agent.dudko.dev ${bad}`), [], bad)
  }
})
