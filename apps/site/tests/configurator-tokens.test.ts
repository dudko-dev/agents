// The Design tab edits every `--awr-*` token of the chat's stylesheet: read from
// @dudko.dev/agent-web-ui's styles.css (every token rule: the base, the dark scheme, the glass
// skin's palette, mapping and fallbacks), each name must be a control in tokens.ts or say in
// TOKENS_WITHOUT_CONTROL why it is not - so a token added to the ui package cannot be missed.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  ALL_TOKEN_CONTROLS,
  TOKENS_WITHOUT_CONTROL,
  TOKEN_GROUPS,
} from '../src/scripts/configurator/tokens.ts'

const css = readFileSync(
  new URL('../../../packages/agent-web-ui/src/styles.css', import.meta.url),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '')

/** Every custom property a token rule (`:where(.awr-chat, .awr-theme)...`) declares. */
const declared = (): Set<string> => {
  const out = new Set<string>()
  for (const m of css.matchAll(/:where\(\.awr-chat, \.awr-theme\)[^{]*\{([^}]*)\}/g))
    for (const d of m[1]!.matchAll(/(--awr-[a-z0-9-]+)\s*:/g)) out.add(d[1]!)
  return out
}

test('every token of the stylesheet has a control, or a reason it has none', () => {
  const tokens = declared()
  assert.ok(tokens.size > 60, `${tokens.size} tokens read`)
  const controls = new Set(ALL_TOKEN_CONTROLS.map((c) => c.name))
  const missing = [...tokens].filter((t) => !controls.has(t) && !(t in TOKENS_WITHOUT_CONTROL))
  assert.deepEqual(missing, [])
  // And nothing here that the stylesheet does not have.
  for (const name of [...controls, ...Object.keys(TOKENS_WITHOUT_CONTROL)])
    assert.ok(tokens.has(name), `${name} is not a token of styles.css`)
})

test('one control per token, groups for every part the owner asked for', () => {
  const names = ALL_TOKEN_CONTROLS.map((c) => c.name)
  assert.equal(new Set(names).size, names.length)
  const ids = TOKEN_GROUPS.map((g) => g.id)
  for (const id of ['surfaces', 'text', 'borders', 'states', 'shape', 'type', 'motion', 'glass'])
    assert.ok(ids.includes(id), id)
  for (const c of ALL_TOKEN_CONTROLS)
    if (c.kind === 'length' || c.kind === 'number')
      assert.ok(c.min !== undefined && c.max !== undefined && c.max > c.min, c.name)
})
