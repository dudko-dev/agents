import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  FOLLOW_LEAVE_PX,
  FOLLOW_REJOIN_PX,
  followsAfterResize,
  followsAfterScroll,
  type ScrollMeasure,
} from '../dist/index.js'

// The transcript's scroll rule behind <AgentChat> (src/follow-scroll.ts): it follows the answer
// while the view is at the end, and is the person's once they moved up.

/** A transcript 2000 px long in a 600 px box, the view `gap` px above its end. */
const at = (gap: number, scrollHeight = 2000, clientHeight = 600): ScrollMeasure => ({
  scrollTop: scrollHeight - clientHeight - gap,
  scrollHeight,
  clientHeight,
})

test('a move up that leaves the end stops the following, however small', () => {
  assert.equal(followsAfterScroll(true, at(0), at(300)), false)
  // A slow drag: a few pixels between two pieces of the answer.
  assert.equal(followsAfterScroll(true, at(0), at(FOLLOW_LEAVE_PX + 1)), false)
})

test('a move up that does not leave the end is the browser, not the person', () => {
  // The bounce at the end of a touch scroll: the position comes back from beyond the end.
  assert.equal(followsAfterScroll(true, at(-30), at(-12)), true)
  assert.equal(followsAfterScroll(true, at(-12), at(0)), true)
  // Rounding at a fractional pixel ratio.
  assert.equal(followsAfterScroll(true, at(0), at(0.4)), true)
})

test('a change of size is not a move of the person: nothing changes', () => {
  // The transcript got shorter and the browser kept the position inside it.
  assert.equal(followsAfterScroll(true, at(0, 2000), at(0, 1800)), true)
  assert.equal(followsAfterScroll(false, at(500, 2000), at(300, 1800)), false)
  // It grew under a view that follows: the position is now far from the end, and still follows.
  assert.equal(followsAfterScroll(true, at(0, 2000), { ...at(0, 2000), scrollHeight: 2400 }), true)
  // The box changed (a keyboard opened).
  assert.equal(followsAfterScroll(true, at(0, 2000, 600), at(0, 2000, 300)), true)
  assert.equal(followsAfterScroll(false, at(400, 2000, 600), at(400, 2000, 300)), false)
})

test('moving back down to the end follows again; down, but still far, does not', () => {
  assert.equal(followsAfterScroll(false, at(400), at(FOLLOW_REJOIN_PX - 1)), true)
  assert.equal(followsAfterScroll(false, at(400), at(0)), true)
  assert.equal(followsAfterScroll(false, at(400), at(FOLLOW_REJOIN_PX + 100)), false)
  // Reading near the end and moving UP there never follows again by itself.
  assert.equal(followsAfterScroll(false, at(40), at(60)), false)
})

test('no move, no change', () => {
  assert.equal(followsAfterScroll(true, at(0), at(0)), true)
  assert.equal(followsAfterScroll(false, at(50), at(50)), false)
})

test('a piece of the answer that lands before the scroll event does not undo a move up', () => {
  // The person moved 6 px up, twice; the transcript grew before either event was handled.
  const grown = (gap: number): ScrollMeasure => ({ ...at(gap), scrollHeight: 2040 })
  assert.equal(followsAfterResize(true, at(0), grown(12)), false)
  // Only growth: the view is where it was, and follows.
  assert.equal(followsAfterResize(true, at(0), grown(0)), true)
  // A bounce coming back while the transcript grew is not a move up.
  assert.equal(followsAfterResize(true, at(-30), grown(-10)), true)
  // A shorter transcript or another box moves the view by itself: not the person.
  assert.equal(followsAfterResize(true, at(0, 2000), at(0, 1700)), true)
  assert.equal(followsAfterResize(true, at(0, 2000, 600), at(0, 2000, 300)), true)
  // (the keyboard closes: the box is taller, and the browser brings the position back up)
  assert.equal(followsAfterResize(true, at(0, 2000, 300), at(0, 2000, 600)), true)
  // Reading stays reading.
  assert.equal(followsAfterResize(false, at(300), grown(300)), false)
})
