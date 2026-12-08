// The chat configurator on the docs pages: a README's marker (`<!-- chat-configurator: vue -->`)
// becomes the poster in the generated page (scripts/chat-configurator.mjs through sync-docs.mjs),
// that page drops its table of contents, and each component page has exactly one, with its own
// framework's code first.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  CONFIGURATOR_FRAMEWORKS,
  CONFIGURATOR_TABS,
  configuratorPoster,
  placeConfigurator,
} from '../scripts/chat-configurator.mjs'
import { PAGES, frontmatter, maintainerOnly, pageMarkdown } from '../scripts/sync-docs.mjs'

const repo = new URL('../../../', import.meta.url)

/** The component pages and the framework each shows first. */
const ON = {
  'packages/agent-web-react/README.md': 'react',
  'packages/agent-web-element/README.md': 'element',
  'packages/agent-web-vue/README.md': 'vue',
  'packages/agent-web-angular/README.md': 'angular',
  'packages/agent-web-svelte/README.md': 'svelte',
  // The styling page: the element's code, the Design tab first (the page is about the look).
  'packages/agent-web-ui/docs/styling.md': 'element design',
} as Record<string, string>

test('the marker becomes the poster: one block of raw HTML, its framework, nothing else changed', () => {
  const md = 'Before.\n\n<!-- chat-configurator: vue -->\n\nAfter.\n'
  const { text, placed } = placeConfigurator(md)
  assert.equal(placed, true)
  assert.ok(text.startsWith('Before.\n\n<div class="ccfg not-content" id="chat-configurator"'))
  assert.ok(text.endsWith('</div>\n\nAfter.\n'))
  assert.match(text, /data-chat-configurator data-framework="vue"/)
  assert.match(text, /<button type="button" class="ccfg__open">Open the configurator<\/button>/)
  assert.doesNotMatch(text, /chat-configurator:/)
  // A Markdown HTML block ends at a blank line, and an indented line could become code.
  const poster = configuratorPoster('vue')
  assert.doesNotMatch(poster, /\n\s*\n/)
  assert.doesNotMatch(poster, /\n {4}/)
})

test('a marker in a code fence, or not on a line of its own, is left as it is', () => {
  for (const md of [
    '```html\n<!-- chat-configurator: vue -->\n```\n',
    'Text <!-- chat-configurator: vue --> inline.\n',
  ]) {
    const { text, placed } = placeConfigurator(md)
    assert.equal(placed, false, md)
    assert.equal(text, md)
  }
})

test('a marker may name the tab shown first; an unknown one fails the sync', () => {
  const { text } = placeConfigurator('<!-- chat-configurator: element design -->\n')
  assert.match(text, /data-framework="element" data-tab="design"/)
  assert.match(text, /<span class="is-on">Design<\/span>/)
  assert.doesNotMatch(placeConfigurator('<!-- chat-configurator: vue -->\n').text, /data-tab/)
  assert.throws(() => placeConfigurator('<!-- chat-configurator: vue colours -->\n'), /unknown tab/)
  for (const t of CONFIGURATOR_TABS) assert.doesNotThrow(() => configuratorPoster('vue', t))
})

test('an unknown framework or two blocks on a page fail the sync', () => {
  assert.throws(() => placeConfigurator('<!-- chat-configurator: solid -->\n'), /unknown framework/)
  assert.throws(
    () =>
      placeConfigurator('<!-- chat-configurator: vue -->\n\n<!-- chat-configurator: react -->\n'),
    /one block per page/,
  )
  for (const f of CONFIGURATOR_FRAMEWORKS) assert.doesNotThrow(() => configuratorPoster(f))
})

test('a page with the block has no table of contents; the others keep theirs', () => {
  const page = PAGES[0]
  assert.match(frontmatter(page, { configurator: true }), /\ntableOfContents: false\n---/)
  assert.doesNotMatch(frontmatter(page), /tableOfContents/)
})

test('each component page carries one block, its framework first; no other page does', () => {
  for (const page of PAGES) {
    const source = readFileSync(new URL(page.source, repo), 'utf8')
    const { body, configurator } = pageMarkdown(source, page)
    const [framework, tab] = (ON[page.source] ?? '').split(' ')
    assert.equal(configurator, Boolean(framework), page.source)
    if (!framework) continue
    assert.equal(body.match(/data-chat-configurator/g)?.length, 1, page.source)
    assert.match(body, new RegExp(`data-framework="${framework}"`), page.source)
    if (tab) assert.match(body, new RegExp(`data-tab="${tab}"`), page.source)
    else assert.doesNotMatch(body, /data-tab=/, page.source)
    // The poster is not maintainer material either.
    assert.deepEqual(maintainerOnly(body, page.source), [], page.source)
  }
  // The README keeps a comment only: nothing of the poster on npm or GitHub.
  for (const [source, framework] of Object.entries(ON)) {
    const text = readFileSync(new URL(source, repo), 'utf8')
    assert.ok(text.includes(`<!-- chat-configurator: ${framework} -->`), source)
    assert.doesNotMatch(text, /data-chat-configurator/, source)
  }
})
