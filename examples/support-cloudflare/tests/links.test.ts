// The link allowlist: the demo page carries LINK_HOSTS, and every link the bot is given (the
// sponsorship links, the repository, the site) is one it may draw.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { linkHostAllowed, parseLinkHosts } from '@dudko.dev/agent-web-ui/markdown'
import { LINK_HOSTS } from '../src/links.ts'
import { KNOWLEDGE } from '../src/skills.ts'

test("the demo page's link-hosts is LINK_HOSTS", () => {
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8')
  const attr = /link-hosts="([^"]*)"/.exec(html)?.[1]
  assert.deepEqual(parseLinkHosts(attr), [...LINK_HOSTS])
})

test('every link the bot is given is allowed; others are not', () => {
  for (const l of KNOWLEDGE.sponsorship.links)
    assert.ok(linkHostAllowed(l.href, LINK_HOSTS), l.href)
  for (const href of [
    KNOWLEDGE.sponsorship.page,
    KNOWLEDGE.sponsorship.repo,
    'https://github.com/dudko-dev/agents/issues',
    'https://www.npmjs.com/package/@dudko.dev/agent',
    'https://agent.dudko.dev/docs/',
    'https://chromewebstore.google.com/detail/agent-by-dudkodev/jkkejkcocnbfmijgepkmophoamgkngll',
  ]) {
    assert.ok(linkHostAllowed(href, LINK_HOSTS), href)
  }
  for (const href of [
    'https://github.com/',
    'https://evil.example/',
    'https://www.npmjs.com/package/x',
    'https://chromewebstore.google.com/detail/other-extension/aaaabbbbccccddddeeeeffffgggghhhh',
    'https://chromewebstore.google.com/',
  ]) {
    assert.equal(linkHostAllowed(href, LINK_HOSTS), false, href)
  }
})
