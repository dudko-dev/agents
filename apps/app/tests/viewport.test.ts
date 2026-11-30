import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { appHeightOf, KEYBOARD_MIN_PX, windowMovedOf } from '../src/pwa/viewport.ts'

/** The installed app's window: its height above a keyboard, and what the shell declares. */

describe('the height left above an on-screen keyboard', () => {
  test('a keyboard over the page: the visible height', () => {
    assert.equal(appHeightOf({ layout: 874, visual: 538, scale: 1 }), 538)
    assert.equal(appHeightOf({ layout: 874, visual: 538.4, scale: 1 }), 538)
  })
  test('no keyboard: left to CSS', () => {
    assert.equal(appHeightOf({ layout: 874, visual: 874, scale: 1 }), undefined)
    // A toolbar's worth, or rounding, is not a keyboard.
    assert.equal(appHeightOf({ layout: 874, visual: 874 - KEYBOARD_MIN_PX, scale: 1 }), undefined)
    // The page resized with the keyboard (older Chrome on Android): nothing is covered.
    assert.equal(appHeightOf({ layout: 538, visual: 538, scale: 1 }), undefined)
  })
  test('a pinch-zoom makes the visual viewport smaller too, and is not a keyboard', () => {
    assert.equal(appHeightOf({ layout: 874, visual: 437, scale: 2 }), undefined)
    assert.equal(appHeightOf({ layout: 874, visual: 800, scale: 1.09 }), undefined)
  })
})

describe('the window moved off the top while the chat is shown', () => {
  test('a pan left over after the keyboard went is put back', () => {
    assert.equal(windowMovedOf({ scrollY: 25, offsetTop: 0, scale: 1 }), true)
    assert.equal(windowMovedOf({ scrollY: 0, offsetTop: 25, scale: 1 }), true)
    assert.equal(windowMovedOf({ scrollY: 0.6, offsetTop: 0, scale: 1 }), true)
  })
  test('at the top: nothing to do', () => {
    assert.equal(windowMovedOf({ scrollY: 0, offsetTop: 0, scale: 1 }), false)
    assert.equal(windowMovedOf({ scrollY: 0.2, offsetTop: 0, scale: 1 }), false)
  })
  test('a pinch-zoom moves the visual viewport on purpose, and is left be', () => {
    assert.equal(windowMovedOf({ scrollY: 0, offsetTop: 120, scale: 2 }), false)
  })
})

describe('the shell', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  const css = readFileSync(new URL('../src/app.css', import.meta.url), 'utf8')
  const meta = (name: string) =>
    new RegExp(`<meta\\s+name="${name}"\\s+content="([^"]*)"`).exec(html)?.[1]

  test('the page may use the whole screen, and is not drawn under the status bar', () => {
    assert.match(meta('viewport') ?? '', /viewport-fit=cover/)
    assert.equal(meta('apple-mobile-web-app-capable'), 'yes')
    assert.equal(meta('mobile-web-app-capable'), 'yes')
    assert.equal(meta('apple-mobile-web-app-status-bar-style'), 'black')
    assert.equal(meta('theme-color'), '#04070e')
  })

  test('the window is as tall as the dynamic viewport, and every edge keeps its safe area', () => {
    assert.match(
      css,
      /@supports \(height: 100dvh\) \{\s*html \{\s*height: var\(--app-height, 100dvh\);/,
    )
    assert.doesNotMatch(css, /height:\s*100vh/)
    for (const edge of ['top', 'bottom', 'left', 'right'])
      assert.ok(css.includes(`env(safe-area-inset-${edge}`), `no safe area on the ${edge}`)
  })
})
