import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  AGENT_SKINS,
  CHAT_PRESETS,
  CHAT_PRESET_IDS,
  WCAG_AA_TEXT,
  chatPresetCss,
  chatPresetIdOf,
  chatPresetLook,
  chatPresetOf,
  chatPresetSelector,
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

test('the default look: secondary text over every surface it sits on is WCAG AA, light and dark', () => {
  // The sheet's first block (light) and the forced dark one. The muted text sits on the page, the
  // cards (the activity's summary) and an answer's bubble (where the Flutter chat draws the
  // activity): #6b7280 measured 4.39:1 over the light bubble.
  const block = (selector: string) => {
    const start = css.indexOf(selector)
    assert.ok(start >= 0, selector)
    const body = css.slice(start, css.indexOf('}', start))
    const tokens: Record<string, string> = {}
    for (const m of body.matchAll(/(--awr-[a-z0-9-]+):\s*([^;]+);/g)) tokens[m[1]] = m[2].trim()
    return tokens
  }
  const light = block(':where(.awr-chat, .awr-theme) {')
  const dark = { ...light, ...block(":where(.awr-chat, .awr-theme)[data-awr-theme='dark'] {") }
  for (const [scheme, t] of [
    ['light', light],
    ['dark', dark],
  ] as const) {
    const c = (name: string) => {
      const color = parseCssColor(t[name] ?? '')
      assert.ok(color, `${scheme}: ${name}`)
      return color
    }
    for (const surface of ['--awr-bg', '--awr-subtle', '--awr-assistant-bg'])
      for (const text of ['--awr-fg', '--awr-muted']) {
        const ratio = contrastRatio(c(text), c(surface))
        assert.ok(ratio >= WCAG_AA_TEXT, `${scheme}: ${text} over ${surface}: ${ratio.toFixed(2)}`)
      }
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

test('the ids: CHAT_PRESET_IDS is the presets, in order; chatPresetIdOf takes only those', () => {
  assert.deepEqual(
    CHAT_PRESETS.map((p) => p.id),
    [...CHAT_PRESET_IDS],
  )
  assert.equal(chatPresetIdOf('paper'), 'paper')
  assert.equal(chatPresetIdOf('  Liquid '), 'liquid')
  for (const bad of ['', ' ', 'nope', 'paper2', 'liquid-glass', null, undefined, 3, {}])
    assert.equal(chatPresetIdOf(bad), undefined, String(bad))
})

test('guard chatPresetLook: an explicit theme / skin wins over the preset, the preset over the defaults', () => {
  const liquid = chatPresetOf('liquid')!
  // The preset alone: its scheme and skin.
  assert.deepEqual(chatPresetLook(liquid), { theme: 'dark', skin: 'glass' })
  assert.deepEqual(chatPresetLook(liquid, {}), { theme: 'dark', skin: 'glass' })
  // What the host said wins, each on its own.
  assert.deepEqual(chatPresetLook(liquid, { theme: 'light' }), { theme: 'light', skin: 'glass' })
  assert.deepEqual(chatPresetLook(liquid, { skin: 'default' }), { theme: 'dark', skin: 'default' })
  assert.deepEqual(chatPresetLook(liquid, { theme: 'auto', skin: 'mine' }), {
    theme: 'auto',
    skin: 'mine',
  })
  // `undefined` is "not set": the preset's.
  assert.deepEqual(chatPresetLook(liquid, { theme: undefined, skin: undefined }), {
    theme: 'dark',
    skin: 'glass',
  })
  // No preset: the chat's own defaults, or what was set.
  assert.deepEqual(chatPresetLook(undefined), { theme: 'auto', skin: 'default' })
  assert.deepEqual(chatPresetLook(undefined, { theme: 'dark' }), { theme: 'dark', skin: 'default' })
})

/** The `--awr-*` declarations of a rule body. */
const declsOf = (body: string): Record<string, string> =>
  Object.fromEntries(
    body
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split(';')
      .map((d) => d.trim())
      .filter(Boolean)
      .map((d) => {
        const colon = d.indexOf(':')
        return [
          d.slice(0, colon).trim(),
          d
            .slice(colon + 1)
            .trim()
            .replace(/\s+/g, ' '),
        ]
      }),
  )

const START = '/* awr-preset-tokens:start */'
const END = '/* awr-preset-tokens:end */'

test('guard the sheet: the "Presets" section is CHAT_PRESETS, one rule each, last in the sheet', () => {
  const start = css.indexOf(START)
  const end = css.indexOf(END)
  assert.ok(start > 0 && end > start, 'the markers')
  // Last: nothing but blanks after it, and nothing before it names a preset.
  assert.equal(css.slice(end + END.length).trim(), '')
  assert.ok(
    !css
      .slice(0, start)
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .includes('data-awr-preset'),
    'a preset named before its section',
  )
  const block = css.slice(start + START.length, end).replace(/\/\*[\s\S]*?\*\//g, '')
  const rules = [...block.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
    selector: m[1]!.trim(),
    decls: declsOf(m[2]!),
  }))
  assert.deepEqual(
    rules.map((r) => r.selector),
    CHAT_PRESETS.map((p) => chatPresetSelector(p.id)),
  )
  for (const [i, p] of CHAT_PRESETS.entries())
    assert.deepEqual(
      rules[i]!.decls,
      Object.fromEntries(Object.entries(p.tokens).map(([k, v]) => [k, v.replace(/\s+/g, ' ')])),
      `${p.id}: styles.css' rule is not the preset's tokens`,
    )
})

/** Specificity (a, b, c) of a simple selector of this sheet: ids, classes / attributes, types. */
const weightOf = (selector: string): [number, number, number] => {
  const bare = selector.replace(/:where\((?:[^()]|\([^()]*\))*\)/g, '')
  return [
    (bare.match(/#/g) ?? []).length,
    // :not() / :is() weigh what is in them (counted here); any other pseudo-class one.
    (bare.match(/\.[a-z]|\[|:(?!:|not\(|is\()[a-z]/g) ?? []).length,
    (bare.match(/(^|[\s>+~])[a-z]/g) ?? []).length,
  ]
}

test('guard the weight: a preset beats every token rule of the theme and the skins, a host rule beats it', () => {
  const preset = weightOf(chatPresetSelector('liquid'))
  assert.deepEqual(preset, [0, 1, 0])
  // Every rule that declares a token, before the section, weighs at most as much (and comes earlier).
  const before = css.slice(0, css.indexOf(START)).replace(/\/\*[\s\S]*?\*\//g, '')
  let checked = 0
  for (const m of before.matchAll(/([^{};]+)\{([^{}]*)\}/g)) {
    if (!/(^|;)\s*--awr-/.test(m[2]!)) continue
    for (const selector of m[1]!.split(/,(?![^()]*\))/).map((x) => x.trim())) {
      if (!/awr-chat|awr-theme/.test(selector) || /\s/.test(selector.replace(/\([^()]*\)/g, '')))
        continue
      checked += 1
      const w = weightOf(selector)
      assert.ok(w[0] === 0 && w[1] <= 1, `${selector}: heavier than a preset`)
    }
  }
  assert.ok(checked > 8, `only ${checked} token rules found`)
  // A host's rule on the chat after the sheet: one class - the same weight, later: it wins.
  assert.deepEqual(weightOf('.awr-chat'), [0, 1, 0])
})
