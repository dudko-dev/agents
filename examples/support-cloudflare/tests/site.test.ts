// open_site_page (security boundary): only a path of the generated list of the site's pages, a
// docs page with an optional #anchor - and `{ url }` on agent.dudko.dev, nothing performed. Every
// kind of bad path is refused; each rule has a mutation check (take it out: a test here fails).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { linkHostAllowed } from '@dudko.dev/agent-web-ui/markdown'
import { LINK_HOSTS } from '../src/links.ts'
import { KNOWLEDGE, siteSkill } from '../src/skills.ts'
import {
  OPEN_RESULTS,
  SITE_ORIGIN,
  SITE_PATHS,
  openSitePageTool,
  sitePageUrl,
} from '../src/site.ts'

const run = async (path: unknown) => {
  const t = openSitePageTool() as unknown as {
    execute: (input: { path: unknown }, options: unknown) => Promise<unknown>
  }
  return t.execute({ path }, { toolCallId: 'c1', messages: [] })
}

test("the paths are the site's pages: the app, the demo, the Studio, the docs, the terms, /support/", () => {
  for (const path of [
    '/',
    '/app/',
    '/demo/',
    '/studio/',
    '/docs/',
    '/docs/react/chat/',
    '/docs/deploy/cloudflare/',
    '/terms/',
    '/support/',
    '/license/',
  ]) {
    assert.ok(SITE_PATHS.includes(path), path)
  }
  // No route of the Worker, no file for machines.
  for (const path of SITE_PATHS) {
    assert.doesNotMatch(path, /^\/mcp\b|\.(txt|xml|json|webmanifest)$/, path)
    assert.match(path, /^\/(?:[a-z0-9][a-z0-9-]*\/)*$/, path)
  }
})

test('guard: a listed path opens as a URL on agent.dudko.dev; the tool performs nothing else', async () => {
  assert.equal(sitePageUrl('/studio/'), 'https://agent.dudko.dev/studio/')
  assert.equal(sitePageUrl('/'), 'https://agent.dudko.dev/')
  assert.deepEqual(await run('/studio/'), { url: 'https://agent.dudko.dev/studio/' })
  assert.equal(SITE_ORIGIN, 'https://agent.dudko.dev')
})

test('guard: a docs page may carry a #anchor of lower-case letters, digits and dashes', () => {
  assert.equal(sitePageUrl('/docs/element/#events'), 'https://agent.dudko.dev/docs/element/#events')
  assert.equal(
    sitePageUrl('/docs/react/chat/#label-reference-2'),
    'https://agent.dudko.dev/docs/react/chat/#label-reference-2',
  )
  // Not on a page that is not the docs'.
  for (const path of ['/app/#settings', '/terms/#support', '/#x']) {
    assert.equal(sitePageUrl(path), undefined, path)
  }
  // Not an anchor of anything but [a-z0-9-] (first a letter or digit), at most 80.
  for (const path of [
    '/docs/#',
    '/docs/#-x',
    '/docs/#A',
    '/docs/#a b',
    '/docs/#a?b=1',
    '/docs/#a/b',
    '/docs/#a#b',
    '/docs/#a%20',
    '/docs/#a"onload',
    `/docs/#${'a'.repeat(81)}`,
  ]) {
    assert.equal(sitePageUrl(path), undefined, path)
  }
  assert.ok(sitePageUrl(`/docs/#${'a'.repeat(80)}`))
})

test('guard: every other kind of path is refused - no host, scheme, climb, query or lookalike', async () => {
  for (const path of [
    '',
    'studio',
    'studio/',
    '/studio',
    '/Studio/',
    '/studio/?x=1',
    // The pipeline editor's old address: moved to /studio/ (the site's _redirects), not a page.
    '/pipeline/',
    '/studio/index.html',
    '/studio//',
    '//evil.example/',
    '//agent.dudko.dev/studio/',
    '\\\\evil.example\\',
    '/\\evil.example/',
    '/docs/../mcp/demo',
    '/docs/./',
    '/docs/%2e%2e/',
    '/mcp/demo',
    '/mcp/demo/',
    '/llms.txt',
    '/robots.txt',
    '/sitemap-index.xml',
    '/manifest.webmanifest',
    '/@evil.example/',
    '/studio/@evil.example',
    'https://agent.dudko.dev/studio/',
    'https://evil.example/',
    'javascript:alert(1)',
    'data:text/html,x',
    '/studio/\u0000',
    '/studio/\n',
    ' /studio/',
    '/studio/ ',
    '/app/‮',
    '/nope/',
  ]) {
    assert.equal(sitePageUrl(path), undefined, JSON.stringify(path))
    assert.deepEqual(await run(path), { opened: false, reason: OPEN_RESULTS.refused }, path)
  }
  for (const value of [undefined, null, 1, ['/app/'], { path: '/app/' }]) {
    assert.equal(sitePageUrl(value), undefined, String(value))
  }
})

test('guard: the list is the one given - a path of another list is refused', () => {
  assert.equal(sitePageUrl('/app/', ['/demo/']), undefined)
  assert.equal(sitePageUrl('/demo/', ['/demo/']), 'https://agent.dudko.dev/demo/')
})

test('the site skill: every page with its link, the terms in short and not as legal advice', () => {
  const content = (siteSkill() as unknown as { content: string }).content
  for (const p of KNOWLEDGE.site.pages) assert.ok(content.includes(`- ${p.path}: `), p.path)
  assert.match(content, /open_site_page/)
  assert.match(content, /not legal advice/)
  assert.match(content, new RegExp(`last updated ${KNOWLEDGE.site.terms.updated}`))
  assert.ok(KNOWLEDGE.site.terms.sections.length >= 5)
  // Every page's link is one the chat draws as a link.
  for (const p of KNOWLEDGE.site.pages) {
    assert.ok(linkHostAllowed(`${SITE_ORIGIN}${p.path}`, LINK_HOSTS), p.path)
  }
})
