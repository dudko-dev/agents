import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CHAT_CSS,
  ICON_SHAPES,
  RESET_TAGS,
  elementCss,
  hostPresetTokens,
  hostSkinTokens,
  presetTokens,
  shadowChatCss,
  skinTokens,
  shadowCss,
  splitSelectors,
  topLevelRules,
} from '../dist/element.js'

// The CSS the element puts into a page: it lives in the page's DOM, so nothing of it may style
// the page. Every selector is read.

/** Every selector of a sheet, @media / @supports blocks included (keyframes are not selectors). */
const selectorsOf = (css: string): string[] => {
  const out: string[] = []
  const walk = (text: string) => {
    for (const rule of topLevelRulesDeep(text)) {
      if (/^@(media|supports)/.test(rule.prelude)) walk(rule.body)
      else if (rule.prelude.startsWith('@')) continue
      else out.push(...splitTop(rule.prelude))
    }
  }
  walk(css)
  return out
}
const topLevelRulesDeep = (css: string) => {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const rules: { prelude: string; body: string }[] = []
  let i = 0
  while (i < text.length) {
    const open = text.indexOf('{', i)
    if (open < 0) break
    let depth = 1
    let j = open + 1
    while (j < text.length && depth) {
      if (text[j] === '{') depth += 1
      else if (text[j] === '}') depth -= 1
      j += 1
    }
    rules.push({ prelude: text.slice(i, open).trim(), body: text.slice(open + 1, j - 1) })
    i = j
  }
  return rules
}
const splitTop = (s: string): string[] => {
  const out: string[] = []
  let depth = 0
  let cur = ''
  for (const c of s) {
    if (c === '(' || c === '[') depth += 1
    if (c === ')' || c === ']') depth -= 1
    if (c === ',' && depth === 0) {
      out.push(cur.trim())
      cur = ''
    } else cur += c
  }
  out.push(cur.trim())
  return out.filter(Boolean)
}

test('guard scope: every rule of the element is under its tag', () => {
  for (const tag of ['dd-agent-chat', 'my-chat']) {
    const selectors = selectorsOf(elementCss(tag))
    assert.ok(selectors.length > 100)
    for (const sel of selectors) {
      assert.ok(
        sel.startsWith(`${tag} `) ||
          sel.startsWith(`${tag}:is(${tag}) `) ||
          sel.startsWith(`:where(${tag})`),
        `${sel} is not under <${tag}>`,
      )
    }
  }
})

test('guard scope: every rule of the chat sheet names an awr- class', () => {
  const selectors = selectorsOf(CHAT_CSS)
  assert.ok(selectors.length > 500)
  for (const sel of selectors) assert.match(sel, /\.awr-|\[data-awr-/, sel)
})

test('a tag name is checked before it becomes a selector', () => {
  assert.throws(() => elementCss('div'))
  assert.throws(() => elementCss('x-a{}body'))
  assert.throws(() => elementCss('X-Chat'))
  assert.match(elementCss('my.chat-x'), /my\\\.chat-x/)
})

test('the reset: the tags a page styles, never svg or iframe, never the page’s own nodes', () => {
  const tags = RESET_TAGS.split(', ')
  for (const t of ['button', 'input', 'textarea', 'p', 'ul', 'li', 'div', 'span', 'a', 'table'])
    assert.ok(tags.includes(t), t)
  for (const t of ['svg', 'path', 'iframe', 'g']) assert.ok(!tags.includes(t), t)
  const css = elementCss('dd-agent-chat')
  assert.match(
    css,
    /dd-agent-chat :is\([^)]*\):not\(:where\(\.awr-element__slot \*, \.awr-element__node \*\)\) \{\s*all: revert;\s*box-sizing: border-box;/,
  )
  assert.match(css, /dd-agent-chat \[hidden\]:not\([^{]*\{\s*display: none !important;/)
})

test('the Markdown block and the tokens rule get the tag’s weight', () => {
  const css = elementCss('dd-agent-chat')
  const md = topLevelRules(CHAT_CSS).filter((r) => r.prelude.startsWith(':where(.awr-md'))
  assert.ok(md.length > 10)
  for (const r of md) {
    const all = splitSelectors(r.prelude)
    assert.ok(
      css.includes(all.map((sel) => `dd-agent-chat:is(dd-agent-chat) ${sel}`).join(', ')),
      r.prelude,
    )
  }
  // A comma inside :where() is not a list's comma.
  assert.deepEqual(splitSelectors(':where(.a) :where(ul, ol), .b[x="1,2"]'), [
    ':where(.a) :where(ul, ol)',
    '.b[x="1,2"]',
  ])
  assert.match(
    css,
    /:where\(dd-agent-chat\) :is\(\.awr-chat, \.awr-theme\) \{\s*color: var\(--awr-fg\);/,
  )
})

test('the icons: their shapes read off the React package’s build, each said again', () => {
  assert.ok(ICON_SHAPES.length > 40)
  const css = elementCss('dd-agent-chat')
  assert.ok(ICON_SHAPES.some(([s, a, v]) => s === 'path' && a === 'd' && v === 'M22 2 11 13'))
  assert.ok(css.includes('dd-agent-chat svg path[d="M22 2 11 13"]'))
  assert.match(css, /svg path\[d="M22 2 11 13"\][^{]*\{ d: path\("M22 2 11 13"\); \}/)
  assert.match(css, /svg circle\[cx="12"\][^{]*\{ cx: 12px; \}/)
  assert.match(css, /svg\[width="16"\][^{]*\{ width: 16px; \}/)
  assert.match(css, /svg\[fill="none"\][^{]*\{ fill: none; \}/)
})

// ── In a shadow root (the default) ──────────────────────────────────────────────────────────────

/** The `--awr-*` names a block of declarations sets. */
const tokensIn = (body: string): string[] =>
  [...body.matchAll(/(--awr-[a-z0-9-]+)\s*:/g)].map((m) => m[1]).sort()

test('shadow: the theme tokens are the host’s - none is declared on a part of the chat', () => {
  const css = shadowChatCss(CHAT_CSS)
  // The theme's tokens: what the light sheet's token rule declares.
  const lightTokens = tokensIn(
    topLevelRules(CHAT_CSS).find((r) => r.prelude === ':where(.awr-chat, .awr-theme)')!.body,
  )
  assert.ok(lightTokens.length > 10)
  // Every rule that sets one is a :host rule (a page's rule on the element wins over it).
  for (const rule of topLevelRules(css.replace(/@media[^{]*\{/g, ''))) {
    if (!tokensIn(rule.body).some((t) => lightTokens.includes(t))) continue
    // (A block's closing brace, left by taking its `@media` head out, is not the selector.)
    const prelude = rule.prelude.replace(/^[}\s]+/, '')
    assert.match(prelude, /^:host(\(|$)/, `${prelude} sets a theme token`)
  }
  const hostRules = topLevelRules(css).filter((r) => r.prelude.startsWith(':host'))
  assert.deepEqual(tokensIn(hostRules.find((r) => r.prelude === ':host')!.body), lightTokens)
  for (const prelude of [
    ':host(:state(dark))',
    ":host([theme='dark']), :host([data-awr-theme='dark'])",
  ])
    assert.ok(
      tokensIn(hostRules.find((r) => r.prelude === prelude)!.body).includes('--awr-bg'),
      prelude,
    )
  // The device's dark scheme on the host, and what is not a token kept on the chat.
  assert.match(css, /@media \(prefers-color-scheme: dark\) \{\s*:host \{[^}]*--awr-bg/)
  assert.match(
    css,
    /:where\(\.awr-chat, \.awr-theme\) \{\s*color: var\(--awr-fg\);\s*font-family: var\(--awr-font\);\s*\}/,
  )
  // The element's property wins over the attributes: the states come last.
  assert.ok(css.lastIndexOf(':host(:state(dark))') > css.lastIndexOf(":host([theme='dark'])"))
})

test('shadow: a sheet without the three token rules is refused, not shipped without colours', () => {
  assert.throws(() => shadowChatCss('.awr-chat { color: red }'), /token rules/)
  const two = CHAT_CSS.replace(":where(.awr-chat, .awr-theme)[data-awr-theme='dark']", '.x')
  assert.throws(() => shadowChatCss(two), /2 token rules/)
})

test('shadow: the element’s own rules name the host or the chat’s parts, never the page', () => {
  for (const sel of selectorsOf(shadowCss()))
    assert.match(sel, /^(:host|:where\(\*|\.awr-element__)/, sel)
  // The page's nodes moved into the chat keep their own box.
  assert.match(shadowCss(), /:not\(:where\(\.awr-element__node \*\)\)/)
})

test('shadow: motion modes are the host’s - attributes, then the states (the property wins)', () => {
  const css = shadowChatCss(CHAT_CSS)
  const body = (prelude: string): string => {
    const rule = topLevelRules(css.replace(/@media[^{]*\{/g, '')).find((r) => r.prelude === prelude)
    assert.ok(rule, prelude)
    return rule.body
  }
  assert.match(
    body(":host([motion='none']), :host([data-awr-motion='none'])"),
    /--awr-motion-duration-base: 0ms/,
  )
  assert.match(
    body(":host([motion='reduced']), :host([data-awr-motion='reduced'])"),
    /--awr-motion-rise: 0px/,
  )
  // A state declares every motion token: `reduced` keeps the durations, `none` keeps the distances.
  assert.match(
    body(':host(:state(motion-reduced))'),
    /--awr-motion-duration-base: 220ms[\s\S]*--awr-motion-rise: 0px/,
  )
  assert.match(
    body(':host(:state(motion-none))'),
    /--awr-motion-rise: 6px[\s\S]*--awr-motion-duration-base: 0ms/,
  )
  assert.match(body(':host(:state(motion-auto))'), /--awr-motion-duration-base: 220ms/)
  assert.ok(css.indexOf(':host(:state(motion-none))') > css.indexOf(":host([motion='none'])"))
  // The device's reduced motion, for a host whose motion is not none, after the states.
  assert.match(
    css,
    /@media \(prefers-reduced-motion: reduce\) \{\s*:host\(:not\(\[motion='none'\], \[data-awr-motion='none'\], :state\(motion-none\)\)\) \{[^}]*--awr-motion-rise: 0px/,
  )
  assert.ok(css.lastIndexOf('prefers-reduced-motion') > css.indexOf(':host(:state(motion-auto))'))
  // No mode's own rule (its tokens) is left on a part of the chat; what a mode says of a part
  // inside (`…[data-awr-motion='none'] .part`) stays: the chat drawn has the attribute.
  assert.doesNotMatch(css, /\.awr-theme\)\[data-awr-motion='[a-z]+'\]\s*\{/)
})

test('guard: parsing a sheet is linear - comment and motion-rule scans never backtrack', () => {
  const evil = '/*' + 'a/*'.repeat(200_000)
  const motion = ":where(.awr-chat, .awr-theme)[data-awr-motion='none']{{".repeat(50_000)
  const tokens = ':where(.awr-chat, .awr-theme){{'.repeat(50_000)
  const started = performance.now()
  topLevelRules(evil)
  assert.throws(() => shadowChatCss(motion + evil))
  assert.throws(() => shadowChatCss(tokens))
  assert.ok(performance.now() - started < 1000, 'a hostile sheet must parse in linear time')
})

test('shadow: skins are the host’s - by its custom states, by its attributes without them', () => {
  const css = shadowChatCss(CHAT_CSS)
  // Nothing of a skin's tokens is left on a part of the chat (it would hide the page's rule on
  // the element); its surface rules stay there.
  assert.doesNotMatch(
    css.replace(/\/\*[\s\S]*?\*\//g, ''),
    /:where\(\.awr-chat, \.awr-theme\)\[data-awr-skin=/,
  )
  assert.match(css, /\.awr-chat:where\(\[data-awr-skin='glass'\]\)/)
  // The palette and the mapping on the host, by state - after the theme's states, so a forced
  // theme's base tokens do not undo them.
  const light = css.indexOf(':host(:state(skin-glass)) {')
  assert.ok(light > css.lastIndexOf(':host(:state(dark)) {'), 'after the theme')
  assert.match(css.slice(light), /--awr-glass-fill: rgb\(255 255 255 \/ 0\.5\)/)
  assert.match(
    css,
    /:host\(:state\(skin-glass\):state\(dark\)\) \{[^}]*--awr-glass-fill: rgb\(22 25 34/,
  )
  assert.match(
    css,
    /@media \(prefers-color-scheme: dark\) \{\s*:host\(:state\(skin-glass\):not\(:state\(light\)\)\) \{/,
  )
  assert.match(css, /:host\(:state\(skin-glass\)\) \{[^}]*--awr-muted: var\(--awr-glass-muted\)/)
  // The fallbacks keep their at-rules, on the host.
  assert.match(
    css,
    /@media \(prefers-reduced-transparency: reduce\) \{\s*:host\(:state\(skin-glass\)\) \{[^}]*--awr-glass-filter: none/,
  )
  // Without custom states: the attributes, inside `@supports not selector(:state(…))` only - in a
  // browser with them, the property (the state) decides, never a stale attribute.
  const fallback = css.slice(css.indexOf('@supports not selector(:state(a)) {'))
  assert.ok(fallback.length > 1000)
  assert.match(fallback, /:host\(\[skin='glass'\]\), :host\(\[data-awr-skin='glass'\]\) \{/)
  assert.match(
    fallback,
    /:host\(\[skin='glass'\]:is\(\[theme='dark'\], \[data-awr-theme='dark'\]\)\)/,
  )
  const outside = css.slice(0, css.indexOf('@supports not selector(:state(a)) {'))
  assert.doesNotMatch(outside, /:host\(\[skin=/)
})

test('skins: a custom skin name passes through the host rules; others are left alone', () => {
  const block = `:where(.awr-chat, .awr-theme)[data-awr-skin='ocean'] { --awr-accent: teal; }
@media (prefers-color-scheme: dark) {
  :where(.awr-chat, .awr-theme)[data-awr-skin='ocean']:not([data-awr-theme='light']) { --awr-accent: cyan; }
}
:where(.awr-chat, .awr-theme)[data-awr-skin='ocean'][data-awr-theme='dark'] { --awr-accent: cyan; }
:where(.awr-chat, .awr-theme)[data-awr-skin='Bad Name'] { --awr-accent: red; }`
  const state = hostSkinTokens(block, 'state')
  assert.match(state, /:host\(:state\(skin-ocean\)\) \{ --awr-accent: teal; \}/)
  assert.match(state, /:host\(:state\(skin-ocean\):not\(:state\(light\)\)\) \{ --awr-accent: cyan/)
  assert.match(state, /:host\(:state\(skin-ocean\):state\(dark\)\) \{ --awr-accent: cyan/)
  // A name that is not a skin's stays as it was (and so matches nothing on the host).
  assert.match(state, /\[data-awr-skin='Bad Name'\] \{ --awr-accent: red/)
  const attr = hostSkinTokens(block, 'attribute')
  assert.match(
    attr,
    /:host\(\[skin='ocean'\]\), :host\(\[data-awr-skin='ocean'\]\) \{ --awr-accent: teal/,
  )
  assert.match(
    attr,
    /:host\(\[skin='ocean'\]:not\(\[theme='light'\], \[data-awr-theme='light'\]\)\)/,
  )
})

test('skins: the sheet must carry its skin tokens; their scan is linear', () => {
  assert.ok(skinTokens(CHAT_CSS)?.block.includes("[data-awr-skin='glass']"))
  assert.throws(() => shadowChatCss(CHAT_CSS.replace('/* awr-skin-tokens:start */', '')))
  const evil = ":where(.awr-chat, .awr-theme)[data-awr-skin='a".repeat(40_000)
  const started = performance.now()
  hostSkinTokens(evil + "'".repeat(1000), 'state')
  hostSkinTokens(":where(.awr-chat, .awr-theme)[data-awr-skin='a']".repeat(40_000), 'state')
  assert.ok(performance.now() - started < 1000, 'a hostile sheet must parse in linear time')
})

test('guard presets in a shadow root: the host’s, by state then attribute, after the theme and skins', () => {
  const css = shadowChatCss(CHAT_CSS)
  // Nothing of the presets is declared on the chat's own root: a page's rule on the element wins.
  assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ''), /\[data-awr-preset=/)
  const ids = ['graphite', 'paper', 'liquid', 'frost', 'terminal', 'contrast', 'orchid']
  for (const id of ids) {
    const state = `:host(:state(preset-${id}):state(preset-${id})) {`
    const attr = `:host([preset='${id}'][preset]) {`
    assert.ok(css.includes(state), state)
    assert.ok(css.includes(attr), attr)
    // After every theme and skin rule on the host (equal or lower weight: later wins).
    assert.ok(css.indexOf(state) > css.lastIndexOf(':host(:state(skin-glass)'), id)
    assert.ok(css.indexOf(state) > css.lastIndexOf(':host(:state(dark))'), id)
  }
  // The attribute only where the browser has no custom states.
  const outside = css.slice(0, css.lastIndexOf('@supports not selector(:state(a)) {'))
  assert.doesNotMatch(outside, /:host\(\[preset=/)
  // The preset's own tokens, as the sheet has them.
  const liquid = topLevelRules(css).find(
    (r) => r.prelude === ':host(:state(preset-liquid):state(preset-liquid))',
  )
  assert.match(liquid!.body, /--awr-glass-fg: #f6f4ff;/)
  assert.match(liquid!.body, /--awr-radius: 22px;/)
})

test('presets: the sheet must carry them; a bad id is left alone; the scan is linear', () => {
  assert.ok(presetTokens(CHAT_CSS)?.block.includes("[data-awr-preset='paper']"))
  assert.throws(
    () => shadowChatCss(CHAT_CSS.replace('/* awr-preset-tokens:start */', '')),
    /preset tokens/,
  )
  const block = `:where(.awr-chat, .awr-theme)[data-awr-preset='mine'] { --awr-accent: teal; }
:where(.awr-chat, .awr-theme)[data-awr-preset='Bad Name'] { --awr-accent: red; }`
  assert.match(
    hostPresetTokens(block, 'state'),
    /:host\(:state\(preset-mine\):state\(preset-mine\)\) \{ --awr-accent: teal/,
  )
  assert.match(
    hostPresetTokens(block, 'state'),
    /\[data-awr-preset='Bad Name'\] \{ --awr-accent: red/,
  )
  assert.match(hostPresetTokens(block, 'attribute'), /:host\(\[preset='mine'\]\[preset\]\) \{/)
  const started = performance.now()
  hostPresetTokens(":where(.awr-chat, .awr-theme)[data-awr-preset='a".repeat(40_000), 'state')
  assert.ok(performance.now() - started < 1000, 'a hostile sheet must parse in linear time')
})

test('presets in the light DOM: the chat’s sheet as it is - one attribute’s weight, last', () => {
  // A page's `dd-agent-chat .awr-chat { … }` (a class and a tag) outweighs them.
  const rules = topLevelRules(CHAT_CSS).filter((r) => r.prelude.includes('data-awr-preset'))
  assert.equal(rules.length, 7)
  for (const r of rules)
    assert.match(r.prelude, /^:where\(\.awr-chat, \.awr-theme\)\[data-awr-preset='[a-z]+'\]$/)
})
