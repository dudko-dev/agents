import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cropBox, fitSize, MAX_SIDE, toCss } from '../src/pictures.ts'

test('fitSize: the longer side at most MAX_SIDE, never enlarged', () => {
  assert.deepEqual(fitSize(3136, 1600), { width: MAX_SIDE, height: 800, scale: 0.5 })
  assert.deepEqual(fitSize(800, 600), { width: 800, height: 600, scale: 1 })
})

test('toCss: a point of the picture is a point of the viewport (DPR and zoom fold into the ratio)', () => {
  // A 1280×720 viewport at DPR 2 (2560×1440 captured) shown as 1568×882.
  const g = { width: 1568, height: 882, viewport: { width: 1280, height: 720 } }
  assert.deepEqual(toCss(g, 784, 441), { x: 640, y: 360 })
  assert.deepEqual(toCss(g, 0, 0), { x: 0, y: 0 })
  assert.deepEqual(toCss(g, 1568, 882), { x: 1280, y: 720 })
})

test('guard: toCss refuses a point outside the picture', () => {
  const g = { width: 100, height: 100, viewport: { width: 100, height: 100 } }
  assert.throws(() => toCss(g, 101, 5), /outside the last picture/)
  assert.throws(() => toCss(g, -1, 5), /outside/)
})

test('cropBox: the picture’s rectangle in the original capture, clamped to it', () => {
  assert.deepEqual(
    cropBox({ width: 100, height: 50 }, 2, { x: 10, y: 10, width: 20, height: 10 }),
    {
      sx: 20,
      sy: 20,
      sw: 40,
      sh: 20,
    },
  )
  const clamped = cropBox({ width: 100, height: 50 }, 1, { x: 90, y: 40, width: 50, height: 50 })
  assert.deepEqual(clamped, { sx: 90, sy: 40, sw: 10, sh: 10 })
})
