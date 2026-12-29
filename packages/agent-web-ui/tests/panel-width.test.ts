import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clampPanelWidth, panelWidthValue, softPanelWidth } from '../dist/index.js'

test('a dragged edge stops softly at a bound: it gives a few px and no further', () => {
  assert.equal(softPanelWidth(300, 200, 480), 300)
  const past = softPanelWidth(600, 200, 480)
  assert.ok(past > 480 && past <= 488, String(past))
  const under = softPanelWidth(0, 200, 480)
  assert.ok(under < 200 && under >= 192, String(under))
  // Continuous at the bound: no jump as the pointer crosses it.
  assert.ok(Math.abs(softPanelWidth(481, 200, 480) - 480) < 1)
  assert.ok(Math.abs(softPanelWidth(199, 200, 480) - 200) < 1)
  // Reduced motion: it stops at the bound.
  assert.equal(softPanelWidth(600, 200, 480, false), 480)
  assert.equal(softPanelWidth(0, 200, 480, false), 200)
})

test('a chosen width is kept within the bounds, the narrowest winning where the room is less', () => {
  assert.equal(clampPanelWidth(1000, 240, 640), 640)
  assert.equal(clampPanelWidth(10, 240, 640), 240)
  assert.equal(clampPanelWidth(300, 240, 200), 240)
  assert.equal(
    panelWidthValue('files', 380.4),
    'clamp(var(--awr-files-min-width, 240px), 380px, var(--awr-files-max-width, 640px))',
  )
})
