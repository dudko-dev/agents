import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  AGENT_SKINS,
  WCAG_AA_TEXT,
  agentSkinOf,
  compositeOver,
  contrastRatio,
  parseCssColor,
  skinAttribute,
  worstCaseContrast,
  type RgbaColor,
} from '../dist/index.js'

// Skins (src/skin.ts and the "Skins" section of styles.css): the default look untouched, `glass`
// translucent but readable over any page, one layer of blur, opaque where the device asks.

const css = readFileSync(new URL('../dist/styles.css', import.meta.url), 'utf8')
const noComments = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '')

const GLASS = ":where(.awr-chat, .awr-theme)[data-awr-skin='glass']"
// The scheme's part is weightless: every rule of the skin weighs one attribute, so a host's rule
// on `.awr-chat` after the sheet, and a preset, win over the dark palette as over the light one.
const GLASS_DARK_DEVICE = `${GLASS}:where(:not([data-awr-theme='light']))`
const GLASS_DARK = `${GLASS}:where([data-awr-theme='dark'])`

/** Every rule (at any depth) whose selector is exactly `selector`: its declarations. */
const rulesOf = (sheet: string, selector: string): Record<string, string>[] => {
  const out: Record<string, string>[] = []
  const text = noComments(sheet)
  let from = 0
  for (;;) {
    const at = text.indexOf(`${selector} {`, from)
    if (at < 0) return out
    from = at + selector.length
    // Exactly this selector: what precedes it ends a rule or opens a block.
    const before = text.slice(0, at).trimEnd().at(-1)
    if (before !== undefined && before !== '}' && before !== '{') continue
    const body = text.slice(text.indexOf('{', at) + 1, text.indexOf('}', at))
    const decls: Record<string, string> = {}
    for (const decl of body.split(';')) {
      const colon = decl.indexOf(':')
      if (colon > 0) decls[decl.slice(0, colon).trim()] = decl.slice(colon + 1).trim()
    }
    out.push(decls)
  }
}

/** The block of the at-rule starting with `head` (its braces balanced). */
const atBlock = (sheet: string, head: string): string => {
  const at = sheet.indexOf(head)
  assert.ok(at >= 0, `no ${head}`)
  let depth = 0
  for (let i = sheet.indexOf('{', at); i < sheet.length; i += 1) {
    if (sheet[i] === '{') depth += 1
    else if (sheet[i] === '}' && --depth === 0) return sheet.slice(at, i + 1)
  }
  throw new Error(`unclosed ${head}`)
}

const tokens = css.slice(
  css.indexOf('/* awr-skin-tokens:start */'),
  css.indexOf('/* awr-skin-tokens:end */'),
)
const [lightPalette, mapping] = rulesOf(tokens, GLASS)
const darkDevice = rulesOf(tokens, GLASS_DARK_DEVICE)[0]
const darkForced = rulesOf(tokens, GLASS_DARK)[0]

const PALETTE = [
  '--awr-glass-fg',
  '--awr-glass-muted',
  '--awr-glass-accent',
  '--awr-glass-accent-fg',
  '--awr-glass-danger',
  '--awr-glass-danger-fg',
  '--awr-glass-warn',
  '--awr-glass-ok',
  '--awr-glass-fill',
  '--awr-glass-fill-strong',
  '--awr-glass-solid',
  '--awr-glass-subtle',
  '--awr-glass-subtle-solid',
  '--awr-glass-assistant',
  '--awr-glass-assistant-solid',
  '--awr-glass-canvas',
  '--awr-glass-tint-1',
  '--awr-glass-tint-2',
  '--awr-glass-line',
  '--awr-glass-line-strong',
  '--awr-glass-highlight',
  '--awr-glass-edge',
  '--awr-glass-depth',
  '--awr-glass-shade',
]
/** The text colours of the skin and the fills they are drawn on. */
const TEXTS = ['fg', 'muted', 'accent', 'danger', 'warn', 'ok'].map((t) => `--awr-glass-${t}`)
const FILLS = [
  '--awr-glass-fill',
  '--awr-glass-fill-strong',
  '--awr-glass-subtle',
  '--awr-glass-assistant',
  '--awr-glass-solid',
  '--awr-glass-subtle-solid',
  '--awr-glass-assistant-solid',
]
/** Glass must look like glass: the main surface lets at least this much of the backdrop through. */
const MAX_SURFACE_ALPHA = 0.6

const color = (value: string | undefined, name: string): RgbaColor => {
  const c = value === undefined ? undefined : parseCssColor(value)
  assert.ok(c, `${name}: not a colour (${value})`)
  return c
}

test('the default look carries nothing of a skin: its token rule and the rules before Skins', () => {
  const base = rulesOf(css, ':where(.awr-chat, .awr-theme)')[0]!
  assert.ok(base['--awr-bg'])
  for (const name of Object.keys(base)) assert.doesNotMatch(name, /--awr-glass/)
  const before = noComments(css.slice(0, css.indexOf('/* ── Skins')))
  assert.ok(before.length > 10_000)
  assert.doesNotMatch(before, /data-awr-skin|--awr-glass|backdrop-filter:\s*var/)
})

test('guard default unchanged: every rule of the Skins section names a skin', () => {
  const skins = noComments(css.slice(css.indexOf('/* ── Skins'), css.indexOf('/* ── Presets')))
  for (const m of skins.matchAll(/([^{};]+)\{[^{}]*\}/g)) {
    const selector = m[1]!.trim()
    if (selector.startsWith('@')) continue
    assert.match(selector, /\[data-awr-skin='[a-z][a-z0-9-]*'\]/, selector)
  }
})

test('glass: the palette in both schemes, the device’s dark and a dark theme forced', () => {
  for (const [name, rule] of [
    ['light', lightPalette],
    ['dark (device)', darkDevice],
    ['dark (forced)', darkForced],
  ] as const) {
    assert.ok(rule, name)
    for (const token of PALETTE) assert.ok(rule[token], `${name}: ${token}`)
  }
  assert.deepEqual(darkDevice, darkForced)
  assert.ok(
    css.indexOf(`@media (prefers-color-scheme: dark) {\n  ${GLASS_DARK_DEVICE}`) > 0,
    'the device’s dark palette is under its media query',
  )
})

test('glass: the mapping gives the chat’s own tokens from the palette, the blur and the backdrop', () => {
  assert.ok(mapping)
  for (const t of ['fg', 'muted', 'accent', 'accent-fg', 'danger', 'danger-fg', 'warn', 'ok'])
    assert.equal(mapping[`--awr-${t}`], `var(--awr-glass-${t})`, t)
  assert.equal(mapping['--awr-subtle'], 'var(--awr-glass-subtle)')
  assert.equal(mapping['--awr-assistant-bg'], 'var(--awr-glass-assistant)')
  assert.equal(mapping['--awr-border'], 'var(--awr-glass-line)')
  assert.equal(mapping['--awr-glass-surface'], 'var(--awr-glass-fill)')
  assert.match(mapping['--awr-glass-filter']!, /^blur\(var\(--awr-glass-blur\)\) saturate\(/)
  assert.match(mapping['--awr-glass-backdrop']!, /var\(--awr-glass-canvas\)$/)
  // The palette and the mapping never declare the same token: a fallback (one class's weight)
  // must not lose to a dark palette (two).
  for (const token of Object.keys(mapping)) assert.equal(darkForced![token], undefined, token)
})

test('guard contrast: every text over every fill, over every part of the backdrop, is WCAG AA', () => {
  for (const [scheme, rule] of [
    ['light', lightPalette!],
    ['dark', darkForced!],
  ] as const) {
    // The backdrop the chat paints behind its glass: the canvas, each tint over it, both tints.
    const canvas = color(rule['--awr-glass-canvas'], 'canvas')
    const t1 = color(rule['--awr-glass-tint-1'], 'tint-1')
    const t2 = color(rule['--awr-glass-tint-2'], 'tint-2')
    const backdrop = [
      canvas,
      compositeOver(t1, canvas),
      compositeOver(t2, canvas),
      compositeOver(t2, compositeOver(t1, canvas)),
    ]
    for (const fill of FILLS) {
      const f = color(rule[fill], `${scheme} ${fill}`)
      for (const under of backdrop)
        for (const text of TEXTS) {
          const ratio = contrastRatio(color(rule[text], text), compositeOver(f, under))
          assert.ok(
            ratio >= WCAG_AA_TEXT,
            `${scheme}: ${text} over ${fill} is ${ratio.toFixed(2)}:1 at worst`,
          )
        }
    }
    // Text on the solid colours: the send button, the stop button.
    for (const [fg, bg] of [
      ['--awr-glass-accent-fg', '--awr-glass-accent'],
      ['--awr-glass-danger-fg', '--awr-glass-danger'],
    ]) {
      const ratio = contrastRatio(color(rule[fg], fg), color(rule[bg], bg))
      assert.ok(ratio >= WCAG_AA_TEXT, `${scheme}: ${fg} on ${bg} is ${ratio.toFixed(2)}:1`)
    }
    // Text straight on the backdrop (the transcript).
    for (const under of backdrop)
      for (const text of TEXTS) {
        const ratio = contrastRatio(color(rule[text], text), under)
        assert.ok(
          ratio >= WCAG_AA_TEXT,
          `${scheme}: ${text} on the backdrop is ${ratio.toFixed(2)}`,
        )
      }
  }
})

test('guard translucency: the glass surfaces let the backdrop through', () => {
  for (const rule of [lightPalette!, darkForced!]) {
    const { a } = color(rule['--awr-glass-fill'], 'fill')
    assert.ok(a <= MAX_SURFACE_ALPHA, `--awr-glass-fill: alpha ${a} > ${MAX_SURFACE_ALPHA}`)
    for (const fill of FILLS.filter((f) => !f.endsWith('-solid')))
      assert.ok(color(rule[fill], fill).a < 1, `${fill} is opaque`)
  }
})

test('guard fallbacks: no backdrop-filter, less transparency, more contrast, forced colours', () => {
  const fallback = (head: string): Record<string, string> => {
    const block = atBlock(tokens, head)
    const rule = rulesOf(block, GLASS)[0]
    assert.ok(rule, head)
    assert.equal(rule['--awr-glass-filter'], 'none', `${head}: blur kept`)
    return rule
  }
  const solid = (rule: Record<string, string>, head: string) => {
    assert.equal(rule['--awr-glass-surface'], 'var(--awr-glass-solid)', head)
    assert.equal(rule['--awr-glass-surface-strong'], 'var(--awr-glass-solid)', head)
    assert.equal(rule['--awr-subtle'], 'var(--awr-glass-subtle-solid)', head)
    assert.equal(rule['--awr-assistant-bg'], 'var(--awr-glass-assistant-solid)', head)
  }
  const noSupport = '@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter'
  solid(fallback(noSupport), noSupport)
  const reduced = fallback('@media (prefers-reduced-transparency: reduce)')
  solid(reduced, 'reduced transparency')
  assert.equal(reduced['--awr-glass-backdrop'], 'var(--awr-glass-canvas)')
  const more = fallback('@media (prefers-contrast: more)')
  solid(more, 'more contrast')
  assert.equal(more['--awr-glass-ring'], 'var(--awr-glass-line-strong)')
  assert.equal(more['--awr-border'], 'var(--awr-glass-line-strong)')
  const forced = fallback('@media (forced-colors: active)')
  assert.equal(forced['--awr-glass-surface'], 'Canvas')
  // After the mapping: the same weight, later.
  for (const head of [
    noSupport,
    '@media (prefers-reduced-transparency',
    '@media (prefers-contrast',
  ])
    assert.ok(tokens.indexOf(head) > tokens.indexOf('--awr-glass-filter: blur('), head)
})

test('the token block holds token rules only, on the skin’s selectors', () => {
  assert.ok(tokens.length > 1000)
  for (const m of noComments(tokens).matchAll(/([^{};]+)\{([^{}]*)\}/g)) {
    const selector = m[1]!.trim()
    assert.ok([GLASS, GLASS_DARK, GLASS_DARK_DEVICE].includes(selector), selector)
    for (const decl of m[2]!.split(';').map((d) => d.trim()))
      if (decl) assert.match(decl, /^--awr-[\w-]+\s*:/, decl)
  }
})

const SURFACES = [
  '.awr-chat__sidebar',
  '.awr-chat__files',
  '.awr-menu',
  '.awr-approval',
  '.awr-question',
  '.awr-elicit',
  '.awr-filedialog__panel',
]

test('glass surfaces: blurred and translucent, the header and the message box on ::before', () => {
  const skins = noComments(css.slice(css.indexOf('/* ── Skins')))
  const rules = [...skins.matchAll(/([^{};]+)\{([^{}]*)\}/g)].map((m) => ({
    selector: m[1]!.replace(/\s+/g, ' ').trim(),
    body: m[2]!,
  }))
  const blurred = rules.find(
    (r) =>
      /backdrop-filter: var\(--awr-glass-filter\)/.test(r.body) && r.selector.includes('.awr-menu'),
  )
  assert.ok(blurred)
  for (const s of SURFACES) assert.ok(blurred.selector.includes(s), s)
  assert.match(blurred.body, /-webkit-backdrop-filter: var\(--awr-glass-filter\)/)
  assert.match(blurred.body, /background: var\(--awr-glass-surface\)/)
  assert.match(blurred.body, /inset 0 1px 0 var\(--awr-glass-highlight\)/)
  const layer = rules.find(
    (r) => r.selector.endsWith('::before') && /var\(--awr-glass-filter\)/.test(r.body),
  )
  assert.ok(layer)
  assert.match(layer.selector, /\.awr-chat__header, \.awr-composer2\)::before$/)
  assert.match(layer.body, /z-index: -1/)
  // Guard containing block: the header and the message box hold fixed menus - never a
  // backdrop-filter on the element itself.
  for (const r of rules)
    if (/backdrop-filter: var/.test(r.body)) {
      const inner = r.selector.slice(r.selector.lastIndexOf(':is('))
      assert.ok(
        r.selector.endsWith('::before') || !/awr-chat__header|awr-composer2/.test(inner),
        r.selector,
      )
    }
  // The backdrop behind the chat.
  assert.ok(
    rules.some(
      (r) =>
        r.selector === ".awr-chat:where([data-awr-skin='glass'])" &&
        /background: var\(--awr-glass-backdrop\)/.test(r.body),
    ),
  )
})

test('guard one layer of blur: a glass surface inside another is not blurred', () => {
  const skins = noComments(css.slice(css.indexOf('/* ── Skins')))
  const nested = [...skins.matchAll(/([^{};]+)\{([^{}]*)\}/g)].filter(
    (m) => /backdrop-filter: none/.test(m[2]!) && /-webkit-backdrop-filter: none/.test(m[2]!),
  )
  assert.equal(nested.length, 2)
  const lists = (m: RegExpMatchArray) => [...m[1]!.matchAll(/:is\(([^()]*)\)/g)].map((l) => l[1]!)
  const [own, layer] = nested.map(lists)
  // The outer list names every blurred part; the inner one every part blurred itself.
  for (const s of [...SURFACES, '.awr-chat__header', '.awr-composer2']) {
    assert.ok(own![0]!.includes(s), `outer: ${s}`)
    assert.ok(layer![0]!.includes(s), `outer (::before): ${s}`)
  }
  for (const s of SURFACES) assert.ok(own![1]!.includes(s), `inner: ${s}`)
  assert.match(layer![1]!, /^\s*\.awr-chat__header, \.awr-composer2\s*$/)
  assert.match(nested[1]![1]!, /::before\s*$/)
  for (const m of nested) assert.match(m[2]!, /background: var\(--awr-glass-surface-strong\)/)
})

test('agentSkinOf / skinAttribute: built-in names, a custom name passes through', () => {
  assert.deepEqual([...AGENT_SKINS], ['default', 'glass'])
  assert.equal(agentSkinOf(' Glass '), 'glass')
  assert.equal(agentSkinOf('DEFAULT'), 'default')
  assert.equal(agentSkinOf('ocean'), 'ocean')
  assert.equal(agentSkinOf('brand-2'), 'brand-2')
  for (const bad of ['', ' ', '2fast', 'glass!', "a'] *", 'a b', 'x'.repeat(65), 1, null])
    assert.equal(agentSkinOf(bad), undefined, String(bad))
  assert.equal(skinAttribute('default'), undefined)
  assert.equal(skinAttribute(undefined), undefined)
  assert.equal(skinAttribute('glass'), 'glass')
  assert.equal(skinAttribute('Ocean'), 'ocean')
  assert.equal(skinAttribute('no way'), undefined)
})

test('colour maths: parse, composite, WCAG contrast, the worst case over white and black', () => {
  assert.deepEqual(parseCssColor('#fff'), { r: 255, g: 255, b: 255, a: 1 })
  assert.deepEqual(parseCssColor('#00000080')!.a.toFixed(2), '0.50')
  assert.deepEqual(parseCssColor('rgb(255 255 255 / 0.82)'), { r: 255, g: 255, b: 255, a: 0.82 })
  assert.deepEqual(parseCssColor('rgba(10, 20, 30, 0.5)'), { r: 10, g: 20, b: 30, a: 0.5 })
  assert.deepEqual(parseCssColor('rgb(10 20 30 / 50%)'), { r: 10, g: 20, b: 30, a: 0.5 })
  assert.equal(parseCssColor('var(--x)'), undefined)
  assert.equal(parseCssColor('red'), undefined)
  const white = parseCssColor('#fff')!
  const black = parseCssColor('#000')!
  assert.equal(contrastRatio(white, black).toFixed(1), '21.0')
  assert.equal(contrastRatio(white, white), 1)
  // White text on a half-clear black fill: fine over black, poor over white.
  const half = parseCssColor('rgb(0 0 0 / 0.5)')!
  assert.ok(worstCaseContrast(white, [half]) < 4.5)
  assert.ok(worstCaseContrast(white, [parseCssColor('rgb(0 0 0 / 0.9)')!]) >= 4.5)
  // A stack: an opaque fill hides what is under it.
  assert.equal(worstCaseContrast(white, [half, black]).toFixed(1), '21.0')
})

test('glass: no opaque block of --awr-bg on the glass - the small parts take the translucent fill', () => {
  const skins = noComments(css.slice(css.indexOf('/* ── Skins')))
  // Every rule of the default look that paints one of these parts with the background colour.
  const parts = [
    'awr-tool__name',
    'awr-filechip',
    'awr-chip',
    'awr-source',
    'awr-seg',
    'awr-question__option',
    'awr-question__input',
    'awr-elicit__input',
  ]
  const before = noComments(css.slice(0, css.indexOf('/* ── Skins')))
  for (const part of parts)
    assert.match(before, new RegExp(`\\.${part} \\{[^}]*background: var\\(--awr-bg\\)`), part)
  const glassRule = [...skins.matchAll(/([^{};]+)\{([^{}]*)\}/g)].find(
    ([, selector, body]) =>
      selector!.includes("[data-awr-skin='glass']") &&
      parts.every((p) => selector!.includes(`.${p},`) || selector!.includes(`.${p}\n`)) &&
      /background:\s*var\(--awr-subtle\)/.test(body!),
  )
  assert.ok(glassRule, 'a glass rule gives every part --awr-subtle')
  // A plain button: its background is --awr-bg in the default look, --awr-subtle on glass.
  assert.match(before, /\.awr-btn \{[^}]*background: var\(--awr-bg, #fff\)/)
  assert.match(
    skins,
    /\[data-awr-skin='glass'\]\) \.awr-btn:where\(:not\(\.awr-btn--primary, \.awr-btn--ghost\)\) \{\s*background: var\(--awr-subtle\);/,
  )
  // --awr-subtle is translucent on glass (and the fallbacks make it solid: tested above).
  assert.equal(mapping!['--awr-subtle'], 'var(--awr-glass-subtle)')
  for (const rule of [lightPalette!, darkForced!])
    assert.ok(color(rule['--awr-glass-subtle'], 'subtle').a < 1)
})

test('icons: the icon buttons take --awr-icon, which is the secondary text colour by default', () => {
  const base = rulesOf(css, ':where(.awr-chat, .awr-theme)')[0]!
  assert.equal(base['--awr-icon'], 'var(--awr-muted)')
  const iconbtn = rulesOf(css, '.awr-iconbtn')[0]!
  assert.equal(iconbtn.color, 'var(--awr-icon)')
})

test('glass: the activity box (plan and steps) is a glass surface too', () => {
  const skins = noComments(css.slice(css.indexOf('/* ── Skins')))
  const surface = [...skins.matchAll(/([^{};]+)\{([^{}]*)\}/g)].find(
    ([, selector, body]) =>
      selector!.includes("[data-awr-skin='glass']") &&
      selector!.includes('.awr-activity') &&
      /background: var\(--awr-glass-surface\)/.test(body!) &&
      /backdrop-filter: var\(--awr-glass-filter\)/.test(body!),
  )
  assert.ok(surface)
})
