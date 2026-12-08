import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import {
  CHAT_PRESETS,
  WCAG_AA_TEXT,
  compositeOver,
  contrastRatio,
  parseCssColor,
  type RgbaColor,
} from '@dudko.dev/agent-web-ui'
import {
  APPEARANCES,
  DEFAULT_SETTINGS,
  appearanceOf,
  migrateSettings,
  parseSettings,
} from '../src/state/settings.ts'
import {
  appTokensOf,
  appearanceChip,
  appearanceCss,
  appearanceSkin,
  appearanceTheme,
  appearanceThemeColor,
  applyAppearance,
  presetOfAppearance,
} from '../src/ui/appearance.ts'

// Settings → Appearance (src/ui/appearance.ts, app.css' "Appearance" section): the setting and
// how an old record reads it, the presets taken from the ui package (never a copy), the CSS a
// look writes, the document it changes, every text of each look at WCAG AA, Glass's fallbacks.

const css = readFileSync(new URL('../src/app.css', import.meta.url), 'utf8')
const glassCss = css.slice(css.lastIndexOf('/*', css.indexOf('── Appearance')))
const noComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '')

const color = (value: string): RgbaColor => {
  const c = parseCssColor(value)
  assert.ok(c, `not a colour: ${value}`)
  return c
}
/** A custom property's value in the first rule of `selector` in `text`. */
const tokenIn = (text: string, selector: string, name: string): string => {
  const at = text.indexOf(`${selector} {`)
  assert.ok(at >= 0, selector)
  const body = text.slice(at, text.indexOf('\n}', at))
  const m = new RegExp(`${name}:\\s*([^;]+);`).exec(body)
  assert.ok(m, `${selector}: ${name}`)
  return m[1].trim()
}
const ROOT = ":root[data-appearance='glass']"
const APP_ROOT = noComments(css.slice(0, css.indexOf("/* The service bar's side inset")))
const appToken = (name: string) => tokenIn(APP_ROOT, ':root', name)

describe('the setting', () => {
  test('four looks, Standard first and the default', () => {
    assert.deepEqual([...APPEARANCES], ['standard', 'glass', 'paper', 'contrast'])
    assert.equal(DEFAULT_SETTINGS.appearance, 'standard')
    assert.equal(parseSettings(null).appearance, 'standard')
  })

  test('added without a version: every record before it reads as Standard, and stays so', () => {
    // Each earlier version, migrated: nothing else changes, the look is today's.
    for (const stored of [
      { operator: 'google' },
      { v: 1, roles: { chat: 'google' } },
      { v: 2, roles: { chat: 'google' }, chatModel: {} },
      { v: 3, roles: { chat: 'google' } },
      { v: 4, roles: { chat: 'google' } },
      { v: 5, roles: { chat: 'google' } },
    ]) {
      const settings = parseSettings(JSON.stringify(stored))
      assert.equal(settings.appearance, 'standard', JSON.stringify(stored))
      assert.equal(settings.roles.chat, 'google')
    }
    // The migration itself never invents one.
    assert.equal('appearance' in migrateSettings({ v: 4 }), false)
  })

  test('a stored look is kept; anything else is Standard', () => {
    for (const look of APPEARANCES)
      assert.equal(parseSettings(JSON.stringify({ v: 5, appearance: look })).appearance, look)
    for (const junk of ['Glass', 'liquid', 'frost', '', 1, null, true, {}, ['glass']])
      assert.equal(appearanceOf(junk), 'standard', JSON.stringify(junk))
    // A record the migration brings up from version 4 keeps its look (a backup's settings).
    assert.equal(parseSettings(JSON.stringify({ v: 4, appearance: 'paper' })).appearance, 'paper')
  })
})

describe('the looks', () => {
  test("Paper and High contrast are the ui package's presets, the same object", () => {
    assert.equal(
      presetOfAppearance('paper'),
      CHAT_PRESETS.find((p) => p.id === 'paper'),
    )
    assert.equal(
      presetOfAppearance('contrast'),
      CHAT_PRESETS.find((p) => p.id === 'contrast'),
    )
    assert.equal(presetOfAppearance('standard'), undefined)
    assert.equal(presetOfAppearance('glass'), undefined)
  })

  test('scheme, skin and theme colour of each look', () => {
    assert.deepEqual(
      APPEARANCES.map((a) => [appearanceTheme(a), appearanceSkin(a)]),
      [
        ['dark', 'default'],
        ['dark', 'glass'],
        ['light', 'default'],
        ['light', 'default'],
      ],
    )
    assert.equal(appearanceThemeColor('standard'), appToken('--c-bg'))
    assert.equal(appearanceThemeColor('glass'), appToken('--c-bg'))
    assert.equal(appearanceThemeColor('paper'), '#fbf7ef')
    assert.equal(appearanceThemeColor('contrast'), '#ffffff')
  })

  test('the CSS of a preset look: the app tokens on :root, every preset token on the chat', () => {
    assert.equal(appearanceCss('standard'), '')
    assert.equal(appearanceCss('glass'), '')
    for (const look of ['paper', 'contrast'] as const) {
      const text = appearanceCss(look)
      const preset = presetOfAppearance(look)!
      const root = `:root[data-appearance='${look}']`
      for (const [k, v] of Object.entries(appTokensOf(preset)))
        assert.equal(tokenIn(text, root, k), v, `${look}: ${k}`)
      assert.match(text, /color-scheme: light;/)
      for (const [k, v] of Object.entries(preset.tokens))
        assert.equal(tokenIn(text, `${root} :is(.app .awr-chat, .awr-theme)`, k), v, k)
      // Only custom properties and the select's arrow: nothing that moves or lays out.
      assert.doesNotMatch(text, /animation|transition|(?<![\w-])(width|height|margin|padding)\s*:/)
    }
  })

  test('every app token Standard defines, a preset look defines too (nothing left dark)', () => {
    const names = [
      ...APP_ROOT.slice(0, APP_ROOT.indexOf('--font-sans')).matchAll(/(--c-[a-z0-9-]+):/g),
    ].map((m) => m[1])
    assert.ok(names.length >= 20)
    for (const look of ['paper', 'contrast'] as const) {
      const tokens = appTokensOf(presetOfAppearance(look)!)
      for (const name of names) assert.ok(tokens[name], `${look}: ${name}`)
    }
  })

  test('a preview chip per look, in its own colours', () => {
    const chips = APPEARANCES.map(appearanceChip)
    assert.equal(new Set(chips.map((c) => c.bg)).size, 4)
    assert.equal(appearanceChip('paper').bg, '#fbf7ef')
    assert.equal(appearanceChip('contrast').text, '#000000')
    assert.match(appearanceChip('glass').bg, /radial-gradient/)
  })
})

describe('contrast: WCAG AA for every text of every look', () => {
  const aa = (fg: RgbaColor, bg: RgbaColor, what: string) => {
    const ratio = contrastRatio(compositeOver(fg, bg), bg)
    assert.ok(ratio >= WCAG_AA_TEXT, `${what}: ${ratio.toFixed(2)}`)
  }

  test('Paper and High contrast: the app screens on the derived tokens', () => {
    for (const look of ['paper', 'contrast'] as const) {
      const t = appTokensOf(presetOfAppearance(look)!)
      for (const surface of ['--c-bg', '--c-surface', '--c-surface-2'])
        for (const text of ['--c-text', '--c-text-muted', '--c-accent-strong'])
          aa(color(t[text]), color(t[surface]), `${look}: ${text} on ${surface}`)
      aa(color(t['--c-on-accent']), color(t['--c-accent']), `${look}: a primary button`)
      for (const state of ['--c-ok', '--c-warn', '--c-danger'])
        aa(color(t[state]), color(t['--c-bg']), `${look}: ${state}`)
    }
  })

  test('Glass: every text over every pane over every part of the field it lies on', () => {
    // The field: the page colour and each tint over it at its strongest.
    const canvas = color(appToken('--c-bg'))
    const ambient = tokenIn(glassCss, ROOT, '--g-ambient')
    const tints = [...ambient.matchAll(/rgb\([^)]+\)/g)].map((m) => color(m[0]))
    assert.equal(tints.length, 3)
    const field = [canvas, ...tints.map((t) => compositeOver(t, canvas))]
    // What scrolls under the service bar and the composer: the answer's bubble, the activity box,
    // the person's message (the accent), code; and the field.
    const content = [
      color(appToken('--c-surface-2')),
      color(appToken('--c-surface')),
      color(appToken('--c-code-bg')),
      color(appToken('--c-accent')),
    ]
    const fill = color(tokenIn(glassCss, ROOT, '--g-fill'))
    const strong = color(tokenIn(glassCss, ROOT, '--g-fill-strong'))
    assert.ok(fill.a >= 0.5 && fill.a < 1, 'the pane lets the field through')
    const texts = {
      text: color(appToken('--c-text')),
      muted: color(tokenIn(glassCss, ROOT, '--c-text-muted')),
      link: color(appToken('--c-accent-strong')),
      ok: color(appToken('--c-ok')),
      warn: color(appToken('--c-warn')),
      danger: color(tokenIn(glassCss, ROOT, '--c-danger')),
    }
    for (const [name, fg] of Object.entries(texts)) {
      for (const under of [...field, ...content])
        aa(fg, compositeOver(fill, under), `${name} on the pane`)
      // The strong pane (side panels over the transcript, the settings' header, dialogs) holds
      // AA over anything at all: white and black.
      for (const under of [...field, ...content, color('#ffffff'), color('#000000')])
        aa(fg, compositeOver(strong, under), `${name} on the strong pane`)
    }
  })
})

describe("Glass's fallbacks and cost", () => {
  const block = (marker: string) => {
    const at = glassCss.indexOf(marker)
    assert.ok(at >= 0, marker)
    let depth = 0
    for (let i = glassCss.indexOf('{', at); i < glassCss.length; i++) {
      if (glassCss[i] === '{') depth++
      if (glassCss[i] === '}' && --depth === 0) return glassCss.slice(at, i + 1)
    }
    throw new Error(marker)
  }

  test('no backdrop-filter in the browser: every pane solid, no blur', () => {
    const b = block('@supports not ((backdrop-filter: blur(1px))')
    assert.match(b, /--g-fill: var\(--g-solid\);/)
    assert.match(b, /--g-fill-strong: var\(--g-solid\);/)
    assert.match(b, /--g-filter: none;/)
  })

  test('less transparency, more contrast, forced colours: solid, no blur, no field', () => {
    const b = block('@media (prefers-reduced-transparency: reduce)')
    assert.match(b, /prefers-contrast: more/)
    assert.match(b, /forced-colors: active/)
    assert.match(b, /--g-fill: var\(--g-solid\);/)
    assert.match(b, /--g-fill-strong: var\(--g-solid\);/)
    assert.match(b, /--g-filter: none;/)
    assert.match(b, /body::before \{\s*display: none;/)
    assert.equal(color(tokenIn(glassCss, ROOT, '--g-solid')).a, 1)
  })

  test('every blur of the app reads --g-filter (so the fallbacks reach it); nothing moves', () => {
    const own = noComments(glassCss.slice(0, glassCss.indexOf('/* Settings → Appearance')))
    for (const m of own.matchAll(/^\s*(?:-webkit-)?backdrop-filter:\s*([^;]+);$/gm))
      assert.ok(['var(--g-filter)', 'none'].includes(m[1].trim()), m[0])
    assert.doesNotMatch(own, /animation|transition|@keyframes|will-change/)
    // The field is a fixed layer, painted once - never a background that scrolls or is fixed to
    // a scrolling box.
    assert.doesNotMatch(own, /background-attachment/)
    assert.match(own, /body::before \{[^}]*position: fixed;/)
  })

  test("the answer's bubble is solid in Glass, also where the skin would make it glass", () => {
    const chat = `${ROOT} :is(.app .awr-chat, .awr-theme)`
    assert.equal(tokenIn(glassCss, chat, '--awr-glass-assistant'), 'var(--c-surface-2)')
    assert.equal(tokenIn(glassCss, chat, '--awr-glass-assistant-solid'), 'var(--c-surface-2)')
    assert.equal(color(appToken('--c-surface-2')).a, 1)
  })

  test('the service bar: only its surface - Glass never sets a box property on it', () => {
    for (const sel of [`${ROOT} .app .awr-chat__header`, `${ROOT} .page__bar`]) {
      const at = glassCss.indexOf(`${sel} {`)
      const body = glassCss.slice(at, glassCss.indexOf('}', at))
      assert.doesNotMatch(
        body,
        /^\s*(height|min-height|width|margin|padding|inset|top|border|border-width|border-radius)\s*:/m,
        sel,
      )
    }
  })
})

describe('applyAppearance on a document', () => {
  const fakeDocument = () => {
    const attrs = new Map<string, string>()
    const metas: Record<string, string> = { 'theme-color': '#04070e', 'color-scheme': 'dark' }
    const head: { id: string; textContent: string; remove: () => void }[] = []
    const doc = {
      documentElement: {
        setAttribute: (k: string, v: string) => void attrs.set(k, v),
        removeAttribute: (k: string) => void attrs.delete(k),
      },
      head: { append: (el: (typeof head)[number]) => void head.push(el) },
      getElementById: (id: string) => head.find((el) => el.id === id) ?? null,
      createElement: () => {
        const el = {
          id: '',
          textContent: '',
          remove: () => void head.splice(head.indexOf(el), 1),
        }
        return el
      },
      querySelector: (sel: string) => {
        const name = /name="([^"]+)"/.exec(sel)?.[1] ?? ''
        return name in metas
          ? { setAttribute: (_: string, v: string) => void (metas[name] = v) }
          : null
      },
    }
    return { doc: doc as unknown as Document, attrs, metas, head }
  }

  test('each look on <html>, its style, the browser colours; Standard leaves nothing', () => {
    const { doc, attrs, metas, head } = fakeDocument()
    applyAppearance('glass', doc)
    assert.equal(attrs.get('data-appearance'), 'glass')
    assert.equal(head.length, 0)
    assert.equal(metas['color-scheme'], 'dark')
    applyAppearance('paper', doc)
    assert.equal(attrs.get('data-appearance'), 'paper')
    assert.equal(head.length, 1)
    assert.equal(head[0].id, 'app-appearance')
    assert.equal(head[0].textContent, appearanceCss('paper'))
    assert.deepEqual(metas, { 'theme-color': '#fbf7ef', 'color-scheme': 'light' })
    applyAppearance('contrast', doc)
    assert.equal(head.length, 1, 'one style element, rewritten')
    assert.equal(head[0].textContent, appearanceCss('contrast'))
    applyAppearance('standard', doc)
    assert.equal(attrs.has('data-appearance'), false)
    assert.equal(head.length, 0)
    assert.deepEqual(metas, { 'theme-color': '#04070e', 'color-scheme': 'dark' })
  })
})
