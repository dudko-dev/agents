// The Design tab's presets (src/scripts/configurator/presets.ts): distinct, every text colour at
// WCAG AA over every surface it sits on (glass: over every fill composited over every part of the
// backdrop the chat paints), every token one the chat has, and the docs' "Presets" section on the
// styling page showing exactly these values.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  WCAG_AA_TEXT,
  compositeOver,
  contrastRatio,
  parseCssColor,
  type RgbaColor,
} from '@dudko.dev/agent-web-ui'
import { PRESETS, presetCss } from '../src/scripts/configurator/presets.ts'
import { ALL_TOKEN_CONTROLS } from '../src/scripts/configurator/tokens.ts'

const repo = new URL('../../../', import.meta.url)
const css = readFileSync(new URL('packages/agent-web-ui/src/styles.css', repo), 'utf8')

/** A token's default in a scheme (the base rule, or the dark one), resolved through var(). */
const defaults = (scheme: 'light' | 'dark'): Record<string, string> => {
  const body = (selector: string) => {
    const at = css.indexOf(`${selector} {`)
    return Object.fromEntries(
      css
        .slice(css.indexOf('{', at) + 1, css.indexOf('}', at))
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .split(';')
        .map((d) => d.split(/:(.*)/s).map((x) => x.trim()))
        .filter(([k]) => k?.startsWith('--')),
    )
  }
  const base = body(':where(.awr-chat, .awr-theme)')
  return scheme === 'dark'
    ? { ...base, ...body(":where(.awr-chat, .awr-theme)[data-awr-theme='dark']") }
    : base
}
const GLASS = ":where(.awr-chat, .awr-theme)[data-awr-skin='glass']"
const glassDefaults = (scheme: 'light' | 'dark'): Record<string, string> => {
  const rule = (selector: string) => {
    const at = css.indexOf(`${selector} {`)
    return Object.fromEntries(
      css
        .slice(css.indexOf('{', at) + 1, css.indexOf('}', at))
        .split(';')
        .map((d) => d.split(/:(.*)/s).map((x) => x.trim()))
        .filter(([k]) => k?.startsWith('--')),
    )
  }
  return scheme === 'dark' ? rule(`${GLASS}:where([data-awr-theme='dark'])`) : rule(GLASS)
}

const resolve = (tokens: Record<string, string>, name: string): RgbaColor => {
  let v = tokens[name]
  for (let i = 0; v?.startsWith('var(') && i < 5; i += 1) v = tokens[v.slice(4, -1).trim()]
  const c = v === undefined ? undefined : parseCssColor(v)
  assert.ok(c, `${name}: not a colour (${tokens[name]})`)
  return c
}
const ratio = (fg: RgbaColor, bg: RgbaColor) => contrastRatio(fg, bg)

test('7 presets, each a distinct look with a mood, a skin and a theme of its own', () => {
  assert.ok(PRESETS.length >= 6 && PRESETS.length <= 10)
  assert.equal(new Set(PRESETS.map((p) => p.id)).size, PRESETS.length)
  assert.equal(new Set(PRESETS.map((p) => JSON.stringify(p.tokens))).size, PRESETS.length)
  for (const p of PRESETS) assert.ok(p.mood.length > 30, p.id)
  // Both skins and both schemes are among them.
  assert.ok(PRESETS.some((p) => p.skin === 'glass' && p.theme === 'dark'))
  assert.ok(PRESETS.some((p) => p.skin === 'glass' && p.theme === 'light'))
  assert.ok(PRESETS.some((p) => p.skin === 'default' && p.theme === 'light'))
})

test('every token of a preset is one the chat has (and the Design tab edits)', () => {
  const known = new Set(ALL_TOKEN_CONTROLS.map((c) => c.name))
  for (const p of PRESETS)
    for (const name of Object.keys(p.tokens)) assert.ok(known.has(name), `${p.id}: ${name}`)
})

test('contrast: every text over every surface it sits on is WCAG AA', () => {
  for (const p of PRESETS.filter((x) => x.skin === 'default')) {
    const t = { ...defaults(p.theme), ...p.tokens }
    const texts = [
      '--awr-fg',
      '--awr-muted',
      '--awr-link',
      '--awr-ok',
      '--awr-warn',
      '--awr-danger',
      '--awr-icon',
    ]
    const surfaces = [
      '--awr-bg',
      '--awr-subtle',
      '--awr-card-bg',
      '--awr-assistant-bg',
      '--awr-composer-bg',
    ]
    for (const s of surfaces)
      for (const x of texts) {
        const r = ratio(resolve(t, x), resolve(t, s))
        assert.ok(r >= WCAG_AA_TEXT, `${p.id}: ${x} on ${s} is ${r.toFixed(2)}`)
      }
    for (const [fg, bg] of [
      ['--awr-user-fg', '--awr-user-bg'],
      ['--awr-accent-fg', '--awr-accent'],
      ['--awr-danger-fg', '--awr-danger'],
    ]) {
      const r = ratio(resolve(t, fg), resolve(t, bg))
      assert.ok(r >= WCAG_AA_TEXT, `${p.id}: ${fg} on ${bg} is ${r.toFixed(2)}`)
    }
    // The focus ring stands out from the page (3:1, a non-text contrast).
    assert.ok(ratio(resolve(t, '--awr-focus'), resolve(t, '--awr-bg')) >= 3, `${p.id}: focus`)
  }
})

test('contrast on glass: every text over every fill, over every part of the backdrop', () => {
  for (const p of PRESETS.filter((x) => x.skin === 'glass')) {
    const t = { ...glassDefaults(p.theme), ...p.tokens }
    const canvas = resolve(t, '--awr-glass-canvas')
    const t1 = resolve(t, '--awr-glass-tint-1')
    const t2 = resolve(t, '--awr-glass-tint-2')
    const backdrop = [
      canvas,
      compositeOver(t1, canvas),
      compositeOver(t2, canvas),
      compositeOver(t2, compositeOver(t1, canvas)),
    ]
    const texts = ['fg', 'muted', 'accent', 'ok', 'warn', 'danger'].map((x) => `--awr-glass-${x}`)
    for (const fill of ['fill', 'fill-strong', 'subtle', 'assistant'].map(
      (x) => `--awr-glass-${x}`,
    )) {
      const f = resolve(t, fill)
      assert.ok(f.a < 1, `${p.id}: ${fill} is translucent`)
      for (const under of backdrop)
        for (const x of texts) {
          const r = ratio(resolve(t, x), compositeOver(f, under))
          assert.ok(r >= WCAG_AA_TEXT, `${p.id}: ${x} over ${fill} is ${r.toFixed(2)}`)
        }
    }
    const r = ratio(resolve(t, '--awr-glass-accent-fg'), resolve(t, '--awr-glass-accent'))
    assert.ok(r >= WCAG_AA_TEXT, `${p.id}: accent-fg on accent is ${r.toFixed(2)}`)
  }
})

test('the styling page shows each preset exactly as the Design tab applies it', () => {
  const docs = readFileSync(new URL('packages/agent-web-ui/docs/styling.md', repo), 'utf8')
  for (const p of PRESETS) {
    assert.ok(docs.includes(presetCss(p)), `${p.id}: its CSS in docs/styling.md`)
    assert.ok(docs.includes(p.mood), `${p.id}: its mood in docs/styling.md`)
  }
})
