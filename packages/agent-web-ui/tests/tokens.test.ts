import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// The parts' own tokens (styles.css, the base token rule): each declared with the default that
// keeps the look as it was, and each used by its part - so a host changes one part alone.

const css = readFileSync(new URL('../dist/styles.css', import.meta.url), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
)
const base = (() => {
  const at = css.indexOf(':where(.awr-chat, .awr-theme) {')
  const body = css.slice(css.indexOf('{', at) + 1, css.indexOf('}', at))
  return Object.fromEntries(
    body
      .split(';')
      .map((d) => d.split(/:(.*)/s).map((x) => x.trim()))
      .filter(([k]) => k?.startsWith('--')),
  ) as Record<string, string>
})()
/** The declarations of the first rule whose selector is exactly `selector`. */
const rule = (selector: string): string => {
  const at = css.indexOf(`\n${selector} {`)
  assert.ok(at >= 0, selector)
  return css.slice(at, css.indexOf('}', at))
}

const PARTS: [string, string, [string, RegExp][]][] = [
  ['--awr-card-bg', 'var(--awr-subtle)', [['.awr-activity', /background: var\(--awr-card-bg\)/]]],
  [
    '--awr-card-border',
    'var(--awr-border)',
    [
      ['.awr-activity', /border: 1px solid var\(--awr-card-border\)/],
      ['.awr-filechip', /border: 1px solid var\(--awr-card-border\)/],
      ['.awr-approval', /var\(--awr-card-border\)/],
      ['.awr-question', /var\(--awr-card-border\)/],
    ],
  ],
  [
    '--awr-composer-bg',
    'var(--awr-bg)',
    [['.awr-composer2', /background: var\(--awr-composer-bg\)/]],
  ],
  [
    '--awr-user-bg',
    'var(--awr-accent)',
    [['.awr-msg--user .awr-msg__bubble', /background: var\(--awr-user-bg\)/]],
  ],
  [
    '--awr-user-fg',
    'var(--awr-accent-fg)',
    [['.awr-msg--user .awr-msg__bubble', /color: var\(--awr-user-fg\)/]],
  ],
  [
    '--awr-code-bg',
    'color-mix(in srgb, var(--awr-fg) 6%, transparent)',
    [[':where(.awr-md) :where(pre)', /background: var\(--awr-code-bg/]],
  ],
  [
    '--awr-link',
    'var(--awr-accent)',
    [
      ['.awr-linkbtn', /color: var\(--awr-link\)/],
      [':where(.awr-md) :where(a)', /color: var\(--awr-link/],
    ],
  ],
  [
    '--awr-radius-card',
    '10px',
    [
      ['.awr-activity', /border-radius: var\(--awr-radius-card\)/],
      ['.awr-approval', /border-radius: var\(--awr-radius-card\)/],
    ],
  ],
  [
    '--awr-radius-bubble',
    '14px',
    [
      ['.awr-msg__bubble', /border-radius: var\(--awr-radius-bubble\)/],
      ['.awr-composer2', /border-radius: var\(--awr-radius-bubble\)/],
    ],
  ],
  [
    '--awr-radius-control',
    '8px',
    [
      ['.awr-iconbtn', /border-radius: var\(--awr-radius-control\)/],
      ['.awr-btn', /border-radius: var\(--awr-radius-control/],
    ],
  ],
  ['--awr-font-size', '14px', [['.awr-chat', /font-size: var\(--awr-font-size\)/]]],
  [
    '--awr-shadow',
    'none',
    [
      ['.awr-activity', /box-shadow: var\(--awr-shadow\)/],
      ['.awr-composer2', /box-shadow: var\(--awr-shadow\)/],
    ],
  ],
]

for (const [token, value, uses] of PARTS)
  test(`${token}: declared as ${value}, used by its parts`, () => {
    assert.equal(base[token], value)
    for (const [selector, use] of uses) assert.match(rule(selector), use, selector)
  })

test('--awr-focus: every focus ring the chat draws is in it (the accent by default)', () => {
  assert.equal(base['--awr-focus'], 'var(--awr-accent)')
  assert.doesNotMatch(css, /outline: 2px solid var\(--awr-accent\)/)
  assert.ok(
    (css.match(/outline: 2px solid var\(--awr-focus, var\(--awr-accent\)\)/g) ?? []).length >= 8,
  )
})
