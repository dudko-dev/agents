// `<AgentChat preset>`: a whole look by its id - `data-awr-preset` on the root (the stylesheet's
// "Presets" section draws it), the preset's theme and skin unless `theme` / `skin` are given, the
// host's own `style` left as it is (inline, it wins over the sheet's tokens), an unknown id ignored.
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AgentChat, createInitialAgentState } from '../dist/index.js'

type Props = Parameters<typeof AgentChat>[0]

const controller = {
  ...createInitialAgentState(),
  pendingApprovals: [],
  pendingQuestions: [],
  approvalMode: 'ask-writes',
  isRunning: false,
  isReady: true,
  agent: undefined,
} as unknown as Props['controller']

/** The attributes of the chat's root (`<div class="awr-chat…">`). */
const rootOf = (props: Partial<Props>): Record<string, string> => {
  const html = renderToStaticMarkup(
    createElement(AgentChat, { controller, composer: false, history: false, ...props } as Props),
  )
  const tag = /<div class="awr-chat[^"]*"[^>]*>/.exec(html)?.[0]
  assert.ok(tag, 'no chat root')
  return Object.fromEntries(
    [...tag.matchAll(/([a-z-]+)="([^"]*)"/g)].map((m) => [m[1]!, m[2]!.replace(/&quot;/g, '"')]),
  )
}

test('no preset: the chat as it was - no preset attribute, the theme of the device, no skin', () => {
  const root = rootOf({})
  assert.equal(root['data-awr-preset'], undefined)
  assert.equal(root['data-awr-theme'], undefined)
  assert.equal(root['data-awr-skin'], undefined)
})

test('a preset: its id on the root, its theme and its skin', () => {
  const paper = rootOf({ preset: 'paper' })
  assert.equal(paper['data-awr-preset'], 'paper')
  assert.equal(paper['data-awr-theme'], 'light')
  assert.equal(paper['data-awr-skin'], undefined)
  const liquid = rootOf({ preset: 'liquid' })
  assert.equal(liquid['data-awr-preset'], 'liquid')
  assert.equal(liquid['data-awr-theme'], 'dark')
  assert.equal(liquid['data-awr-skin'], 'glass')
})

test('guard precedence: an explicit theme / skin wins over the preset; the tokens stay', () => {
  const root = rootOf({ preset: 'liquid', theme: 'light', skin: 'default' })
  assert.equal(root['data-awr-preset'], 'liquid')
  assert.equal(root['data-awr-theme'], 'light')
  assert.equal(root['data-awr-skin'], undefined)
  // `'auto'` given is a choice too: no theme attribute (the device's scheme), not the preset's.
  assert.equal(rootOf({ preset: 'paper', theme: 'auto' })['data-awr-theme'], undefined)
  assert.equal(rootOf({ preset: 'paper', skin: 'glass' })['data-awr-skin'], 'glass')
})

test("guard the host's style: the preset puts no token inline, the host's own stay as given", () => {
  const root = rootOf({
    preset: 'paper',
    style: { height: 520, ['--awr-accent' as string]: '#0a7f5a' } as Props['style'],
  })
  assert.equal(root['data-awr-preset'], 'paper')
  // Only the host's: an inline preset token would beat the host's CSS on `.awr-chat`.
  assert.equal(root.style, 'height:520px;--awr-accent:#0a7f5a')
  assert.equal(rootOf({ preset: 'paper' }).style, undefined)
})

test('an unknown preset is ignored: the chat as it was, a warning in development', () => {
  const root = rootOf({ preset: 'liquid-glass' as Props['preset'] })
  assert.equal(root['data-awr-preset'], undefined)
  assert.equal(root['data-awr-theme'], undefined)
  assert.equal(rootOf({ preset: ' Paper ' as Props['preset'] })['data-awr-preset'], 'paper')
})
