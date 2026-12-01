import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CHAT_CSS,
  ICON_SHAPES,
  RESET_TAGS,
  elementCss,
  shadowChatCss,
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
    assert.match(rule.prelude, /^:host(\(|$)/, `${rule.prelude} sets a theme token`)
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
  // Nothing of the modes is left on a part of the chat.
  assert.doesNotMatch(css, /\.awr-theme\)\[data-awr-motion=/)
})

test('guard: parsing a sheet is linear - comment and motion-rule scans never backtrack', () => {
  const evil = '/*' + 'a/*'.repeat(200_000)
  const motion = ":where(.awr-chat, .awr-theme)[data-awr-motion='none']{{".repeat(50_000)
  const started = performance.now()
  topLevelRules(evil)
  assert.throws(() => shadowChatCss(motion + evil))
  assert.ok(performance.now() - started < 1000, 'a hostile sheet must parse in linear time')
})
