import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  AGENT_SKINS,
  CHAT_PRESETS,
  WCAG_AA_TEXT,
  chatPresetCss,
  chatPresetOf,
  contrastRatio,
  parseCssColor,
} from '../dist/index.js'

// The presets (src/presets.ts): data a host and the docs' configurator share. The full contrast
// maths over every surface, glass included, is the site's tests/configurator-presets.test.ts;
// here: the shape, the lookup, the CSS, every token one the chat's stylesheet has.

const css = readFileSync(new URL('../dist/styles.css', import.meta.url), 'utf8')

test('seven presets, each with an id of its own, a skin the stylesheet ships and a scheme', () => {
  assert.equal(CHAT_PRESETS.length, 7)
  assert.equal(new Set(CHAT_PRESETS.map((p) => p.id)).size, CHAT_PRESETS.length)
  for (const p of CHAT_PRESETS) {
    assert.match(p.id, /^[a-z]+$/)
    assert.ok(AGENT_SKINS.includes(p.skin), p.id)
    assert.ok(p.theme === 'light' || p.theme === 'dark', p.id)
    assert.ok(p.mood.length > 30, p.id)
  }
  assert.deepEqual(
    CHAT_PRESETS.map((p) => p.id),
    ['graphite', 'paper', 'liquid', 'frost', 'terminal', 'contrast', 'orchid'],
  )
})

test('every token of a preset is one the chat defines', () => {
  for (const p of CHAT_PRESETS)
    for (const name of Object.keys(p.tokens)) {
      assert.match(name, /^--awr-[a-z0-9-]+$/, `${p.id}: ${name}`)
      assert.ok(css.includes(`${name}:`), `${p.id}: ${name} is not in styles.css`)
    }
})

test('a solid preset: its text over its own surfaces is WCAG AA', () => {
  for (const p of CHAT_PRESETS.filter((x) => x.skin === 'default')) {
    const c = (name: string) => {
      const color = parseCssColor(p.tokens[name] ?? '')
      assert.ok(color, `${p.id}: ${name}`)
      return color
    }
    for (const surface of ['--awr-bg', '--awr-subtle', '--awr-card-bg', '--awr-assistant-bg'])
      for (const text of ['--awr-fg', '--awr-muted'])
        assert.ok(
          contrastRatio(c(text), c(surface)) >= WCAG_AA_TEXT,
          `${p.id}: ${text} over ${surface}`,
        )
    assert.ok(contrastRatio(c('--awr-accent-fg'), c('--awr-accent')) >= WCAG_AA_TEXT, p.id)
    assert.ok(contrastRatio(c('--awr-user-fg'), c('--awr-user-bg')) >= WCAG_AA_TEXT, p.id)
    assert.ok(contrastRatio(c('--awr-link'), c('--awr-bg')) >= WCAG_AA_TEXT, p.id)
  }
})

test('chatPresetOf finds a preset by its id, and nothing else', () => {
  assert.equal(chatPresetOf('paper')?.name, 'Paper')
  assert.equal(chatPresetOf('contrast')?.theme, 'light')
  assert.equal(chatPresetOf('nope'), undefined)
  assert.equal(chatPresetOf(''), undefined)
})

test('chatPresetCss: the comment, one rule on the selector, every token', () => {
  const paper = chatPresetOf('paper')!
  const text = chatPresetCss(paper)
  assert.match(text, /^\/\* Paper: <dd-agent-chat theme="light"> \*\/\ndd-agent-chat \{\n/)
  assert.ok(text.endsWith('\n}'))
  for (const [k, v] of Object.entries(paper.tokens)) assert.ok(text.includes(`  ${k}: ${v};`), k)
  const liquid = chatPresetCss(chatPresetOf('liquid')!, '.awr-chat[data-awr-theme]')
  assert.match(liquid, /skin="glass"/)
  assert.match(liquid, /\n\.awr-chat\[data-awr-theme\] \{\n/)
})
