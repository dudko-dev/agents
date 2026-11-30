import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CHAT_CSS,
  ICON_SHAPES,
  RESET_TAGS,
  elementCss,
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
