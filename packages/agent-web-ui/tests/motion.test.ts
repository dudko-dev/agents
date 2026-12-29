import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  AGENT_MOTIONS,
  agentMotionOf,
  enteringMessageIds,
  exitDurationMs,
  motionAttribute,
} from '../dist/index.js'

// Motion (src/motion.ts and the "Motion" section of styles.css): soft by default, changeable by
// the host, off with `none`, no movement with `reduced` or the device's reduced-motion setting,
// and nothing on the screen at the first paint animated.

const css = readFileSync(new URL('../dist/styles.css', import.meta.url), 'utf8')

/** The declarations of the first rule whose selector (exactly) is `selector`. */
const ruleOf = (sheet: string, selector: string): Record<string, string> => {
  const at = sheet.indexOf(`${selector} {`)
  assert.ok(at >= 0, `no rule ${selector}`)
  const body = sheet.slice(sheet.indexOf('{', at) + 1, sheet.indexOf('}', at))
  const out: Record<string, string> = {}
  for (const decl of body.replace(/\/\*[\s\S]*?\*\//g, '').split(';')) {
    const colon = decl.indexOf(':')
    if (colon > 0) out[decl.slice(0, colon).trim()] = decl.slice(colon + 1).trim()
  }
  return out
}

const TOKENS = [
  '--awr-motion-duration-fast',
  '--awr-motion-duration-base',
  '--awr-motion-duration-slow',
  '--awr-motion-duration-exit',
  '--awr-motion-ease-out',
  '--awr-motion-ease-in-out',
  '--awr-motion-ease-in',
  '--awr-motion-rise',
  '--awr-motion-shift',
  '--awr-motion-sheet',
  '--awr-motion-scale',
  '--awr-motion-travel',
]
const DURATIONS = TOKENS.filter((t) => t.includes('duration'))
const DISTANCES = [
  '--awr-motion-rise',
  '--awr-motion-shift',
  '--awr-motion-sheet',
  '--awr-motion-travel',
]

const ms = (value: string): number =>
  value.endsWith('ms') ? Number.parseFloat(value) : Number.parseFloat(value) * 1000

test('the built sheet declares every motion token with the theme tokens', () => {
  const tokens = ruleOf(css, ':where(.awr-chat, .awr-theme)')
  for (const token of TOKENS) assert.ok(tokens[token], `${token} missing`)
  // Soft, short, and the exit shorter than the entry.
  assert.equal(ms(tokens['--awr-motion-duration-fast']!), 150)
  assert.equal(ms(tokens['--awr-motion-duration-base']!), 220)
  assert.equal(ms(tokens['--awr-motion-duration-slow']!), 320)
  assert.ok(ms(tokens['--awr-motion-duration-exit']!) < ms(tokens['--awr-motion-duration-base']!))
  // Movement never on the browser's `ease` / `linear`: a curve of ours.
  for (const ease of ['--awr-motion-ease-out', '--awr-motion-ease-in-out', '--awr-motion-ease-in'])
    assert.match(tokens[ease]!, /^cubic-bezier\(/)
})

test("guard motion none: data-awr-motion='none' makes every duration 0", () => {
  const none = ruleOf(css, ":where(.awr-chat, .awr-theme)[data-awr-motion='none']")
  for (const token of DURATIONS) assert.equal(ms(none[token] ?? 'x'), 0, token)
})

test("guard reduced: data-awr-motion='reduced' keeps the fade and drops every movement", () => {
  const reduced = ruleOf(css, ":where(.awr-chat, .awr-theme)[data-awr-motion='reduced']")
  for (const token of DISTANCES) assert.equal(Number.parseFloat(reduced[token] ?? 'x'), 0, token)
  assert.equal(reduced['--awr-motion-scale'], '1')
  for (const token of DURATIONS) assert.equal(reduced[token], undefined, `${token} kept`)
})

test('guard prefers-reduced-motion: the default follows the device (no movement)', () => {
  const at = css.indexOf(
    '@media (prefers-reduced-motion: reduce) {\n  :where(.awr-chat, .awr-theme)',
  )
  assert.ok(at >= 0, 'no reduced-motion block for the tokens')
  const block = css.slice(at, css.indexOf('}\n}', at) + 3)
  const rule = ruleOf(block, ":where(.awr-chat, .awr-theme):not([data-awr-motion='none'])")
  for (const token of DISTANCES) assert.equal(Number.parseFloat(rule[token] ?? 'x'), 0, token)
  assert.equal(rule['--awr-motion-scale'], '1')
})

test('animations and transitions read the tokens - no fixed duration, no ease / linear', () => {
  const motion = css.slice(css.indexOf('/* ── Motion'))
  assert.ok(motion.length > 1000)
  for (const m of css.matchAll(/(?:^|[;{\s])(animation|transition)\s*:\s*([^;]+);/g)) {
    const value = m[2]!
    // The status spinners and pulses keep their own loop (`infinite`).
    if (/infinite/.test(value) || value.trim() === 'none') continue
    assert.match(value, /var\(--awr-motion-duration-/, `${m[1]}: ${value}`)
    assert.doesNotMatch(value, /\b(ease|linear)\b(?!-)/, `${m[1]}: ${value}`)
  }
})

test('what is on the screen at the first paint never animates: entering classes only', () => {
  const motion = css.slice(css.indexOf('/* ── Motion'))
  for (const m of motion.matchAll(/([^{}]+)\{[^}]*animation:[^}]*\}/g)) {
    const selector = m[1]!.replace(/\/\*[\s\S]*?\*\//g, '').trim()
    if (selector.startsWith('from') || selector.startsWith('to')) continue
    // Panels and the shade at the first paint, the transcript's messages: never without a class
    // given when they arrive later.
    if (/awr-chat__(sidebar|files|scrim)/.test(selector))
      assert.match(selector, /\.is-(entering|closing)/, selector)
    if (/\.awr-msg\b/.test(selector) && !/is-pending/.test(selector))
      assert.match(selector, /awr-msg--enter/, selector)
  }
})

test('agentMotionOf / motionAttribute', () => {
  assert.deepEqual([...AGENT_MOTIONS], ['auto', 'reduced', 'none'])
  assert.equal(agentMotionOf(' None '), 'none')
  assert.equal(agentMotionOf('REDUCED'), 'reduced')
  assert.equal(agentMotionOf('fast'), undefined)
  assert.equal(agentMotionOf(1), undefined)
  assert.equal(motionAttribute('auto'), undefined)
  assert.equal(motionAttribute(undefined), undefined)
  assert.equal(motionAttribute('reduced'), 'reduced')
  assert.equal(motionAttribute('none'), 'none')
})

const msg = (id: string, pending?: boolean) => (pending ? { id, pending } : { id })

test('guard first paint: nothing enters on the first drawing, whatever is there', () => {
  assert.deepEqual(enteringMessageIds(undefined, [msg('a'), msg('b', true)]), [])
})

test('a turn begun: the person’s message and the answer being written enter', () => {
  assert.deepEqual(enteringMessageIds([], [msg('u'), msg('a', true)]), ['u', 'a'])
  assert.deepEqual(
    enteringMessageIds(['u', 'a'], [msg('u'), msg('a'), msg('u2'), msg('a2', true)]),
    ['u2', 'a2'],
  )
  assert.deepEqual(enteringMessageIds(['u'], [msg('u'), msg('a', true)]), ['a'])
})

test('guard saved chat: a transcript replaced, cut, or grown by finished messages - nothing enters', () => {
  // A saved chat opened in a new conversation: finished messages only.
  assert.deepEqual(enteringMessageIds([], [msg('u'), msg('a')]), [])
  // Another chat opened: the earlier messages are gone.
  assert.deepEqual(enteringMessageIds(['x', 'y'], [msg('u'), msg('a'), msg('b', true)]), [])
  // A long history at once.
  assert.deepEqual(enteringMessageIds([], [msg('1'), msg('2'), msg('3', true)]), [])
  // Nothing new.
  assert.deepEqual(enteringMessageIds(['u'], [msg('u', true)]), [])
})

test('exitDurationMs: delay + duration, 0 without an animation', () => {
  const style = (animationName: string, animationDuration: string, animationDelay = '0s') => ({
    animationName,
    animationDuration,
    animationDelay,
  })
  assert.equal(exitDurationMs(style('none', '0s')), 0)
  assert.equal(exitDurationMs(style('awr-fade-out', '0.16s')), 160)
  assert.equal(exitDurationMs(style('awr-fade-out', '220ms', '30ms')), 250)
  assert.equal(exitDurationMs(style('a, b', '0.1s, 0.3s')), 300)
  assert.equal(exitDurationMs(style('awr-fade-out', '0s')), 0)
})

test('what leaves has an exit: menus shrink, dialogs fade, the sheet slides down, cards fold', () => {
  const rules = [...css.matchAll(/([^{}]+)\{([^}]*animation:[^}]*)\}/g)]
    .map((m) => ({ selector: m[1]!.replace(/\/\*[\s\S]*?\*\//g, '').trim(), body: m[2]! }))
    .filter((r) => r.selector.includes('.is-leaving'))
  const exitOf = (cls: string): string | undefined =>
    rules.find((r) => r.selector.includes(cls))?.body.match(/animation:\s*([\w-]+)/)?.[1]
  assert.equal(exitOf('.awr-menu'), 'awr-pop-out')
  assert.equal(exitOf('.awr-pagectx__details'), 'awr-pop-out')
  assert.equal(exitOf('.awr-viewer'), 'awr-fade-out')
  assert.equal(exitOf('.awr-filedialog'), 'awr-fade-out')
  assert.equal(exitOf('.awr-chat__appsheet'), 'awr-sheet-out-down')
  for (const card of ['.awr-approval', '.awr-question', '.awr-elicit', '.awr-notice'])
    assert.equal(exitOf(card), 'awr-fold-out', card)
  // Every exit on the exit token or a shorter-than-entry one, never a fixed time.
  for (const r of rules) assert.match(r.body, /var\(--awr-motion-duration-(exit|base)/)
})
