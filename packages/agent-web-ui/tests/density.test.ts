import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// `--awr-density` (styles.css): one token scales the chat's spacing - the paddings and gaps of its
// header, transcript, answers, activity, cards and composer. 1 is the look the chat always had;
// a part used outside `.awr-chat` / `.awr-theme` (no token declared) keeps that look too.

const css = readFileSync(new URL('../dist/styles.css', import.meta.url), 'utf8')

/** The declarations of the top-level rules whose selector line is exactly `selector`, merged. */
const ruleOf = (selector: string): Record<string, string> => {
  const out: Record<string, string> = {}
  let at = css.indexOf(`\n${selector} {`)
  assert.ok(at >= 0, `no rule ${selector}`)
  while (at >= 0) {
    const body = css.slice(css.indexOf('{', at) + 1, css.indexOf('}', at))
    for (const decl of body.replace(/\/\*[\s\S]*?\*\//g, '').split(';')) {
      const colon = decl.indexOf(':')
      if (colon > 0) out[decl.slice(0, colon).trim()] = decl.slice(colon + 1).trim()
    }
    at = css.indexOf(`\n${selector} {`, at + 1)
  }
  return out
}

const SCALED: [string, string[]][] = [
  ['.awr-chat__header', ['gap', 'padding']],
  ['.awr-chat__body', ['gap', '--awr-chat-pad-top', 'padding']],
  ['.awr-messages', ['gap']],
  ['.awr-msg__bubble', ['padding']],
  ['.awr-msg__col', ['gap']],
  ['.awr-activity', ['gap', 'padding']],
  ['.awr-steps', ['gap']],
  ['.awr-chat__footer', ['gap', 'padding']],
  ['.awr-approval', ['gap', 'padding']],
  ['.awr-question', ['gap', 'padding']],
  ['.awr-composer2', ['gap', 'padding']],
]

test('the token is declared with the theme tokens, at 1', () => {
  assert.equal(ruleOf(':where(.awr-chat, .awr-theme)')['--awr-density'], '1')
})

test("the chat's spacing is multiplied by it, with 1 where it is not declared", () => {
  for (const [selector, props] of SCALED) {
    const rule = ruleOf(selector)
    for (const prop of props) {
      const value = rule[prop]
      assert.ok(value, `${selector} has no ${prop}`)
      // Every length of the value goes through the token (a bare px would not scale).
      assert.doesNotMatch(
        value.replace(/calc\(\d+px \* var\(--awr-density, 1\)\)/g, '').replace(/var\([^)]*\)/g, ''),
        /\d+px/,
        `${selector} ${prop}: ${value}`,
      )
      if (prop !== 'padding' || selector !== '.awr-chat__body')
        assert.match(value, /var\(--awr-density, 1\)/, `${selector} ${prop}: ${value}`)
    }
  }
})

test('at 1 the chat keeps its spacing (the values multiplied are the old ones)', () => {
  assert.equal(
    ruleOf('.awr-chat__header').padding,
    'calc(8px * var(--awr-density, 1)) calc(12px * var(--awr-density, 1))',
  )
  assert.equal(ruleOf('.awr-msg__bubble').padding, ruleOf('.awr-chat__header').padding)
  assert.equal(
    ruleOf('.awr-chat__body')['--awr-chat-pad-top'],
    'calc(16px * var(--awr-density, 1))',
  )
})
