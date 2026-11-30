import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  createPromptArming,
  PROMPT_ARM_MS,
  type ApprovalView,
  type AppView,
} from '../dist/index.js'
import { isApprovalOfApp } from '../dist/mcp-app.js'

// ── arming, pure ─────────────────────────────────────────────────────────────

/** A button shown at `at`, still, sampled every frame until `until`. */
const shownAt = (at: number, until: number, where = '10,20,80,30') => {
  const arming = createPromptArming()
  for (let t = at; t <= until; t += 16) arming.sample(where, t)
  return arming
}

test('guard arming: a "yes" takes no click until it has been shown and still for 500 ms', () => {
  assert.equal(PROMPT_ARM_MS, 500)
  const early = shownAt(0, 480)
  assert.equal(early.armed, false)
  early.pointerDown(480)
  assert.equal(early.click(1, 481), false, 'a click before the arming does nothing')
  const ready = shownAt(0, 520)
  assert.equal(ready.armed, true)
  ready.pointerDown(530)
  assert.equal(ready.click(1, 540), true, 'a real click after the arming counts')
})

test('guard arming: a move, a cover or a hidden page disarms it, and the wait starts again', () => {
  const arming = shownAt(0, 600)
  assert.equal(arming.armed, true)
  // The layout moved it (the frame above grew, the prompt slid under the pointer).
  assert.equal(arming.sample('10,140,80,30', 616), false)
  arming.pointerDown(700)
  assert.equal(arming.click(1, 710), false)
  for (let t = 632; t <= 1100; t += 16) arming.sample('10,140,80,30', t)
  assert.equal(arming.armed, false, 'not yet: 500 ms from the move')
  for (let t = 1116; t <= 1140; t += 16) arming.sample('10,140,80,30', t)
  assert.equal(arming.armed, true)
  // Covered, off screen, the page hidden: not shown.
  assert.equal(arming.sample(undefined, 1160), false)
  assert.equal(arming.sample('10,140,80,30', 1176), false, 'back: the wait starts again')
})

test('guard arming: a press that began before the arming never counts - the double-click on the app', () => {
  // The first click went to the app; the prompt appeared under the pointer; the second press
  // lands on it before it is armed, and its click comes after.
  const arming = createPromptArming()
  arming.sample('10,20,80,30', 0)
  arming.pointerDown(120)
  for (let t = 16; t <= 700; t += 16) arming.sample('10,20,80,30', t)
  assert.equal(arming.armed, true)
  assert.equal(arming.click(1, 710), false)
  // Nor does a click with no press on the button behind it.
  assert.equal(arming.click(1, 720), false)
  // Disarmed between the press and the click (it moved): not counted either.
  arming.pointerDown(730)
  arming.sample('10,22,80,30', 740)
  assert.equal(arming.click(1, 750), false)
})

test('guard arming: a key pressed for the app does not say yes - before the arming, or repeated', () => {
  // Typing went on while the prompt appeared: Enter / Space on it before the arming are swallowed.
  const typing = createPromptArming()
  typing.sample('1,1,1,1', 0)
  assert.equal(typing.keyDown({ key: ' ', repeat: false }, 100), false)
  for (let t = 16; t <= 700; t += 16) typing.sample('1,1,1,1', t)
  assert.equal(typing.click(0, 710), false, 'its click (on keyup) does nothing')
  assert.equal(typing.keyDown({ key: 'Enter', repeat: false }, 50), false)
  // A held key: its repeats never count, armed or not.
  assert.equal(typing.keyDown({ key: 'Enter', repeat: true }, 720), false)
  assert.equal(typing.click(0, 721), false)
  // A fresh key once armed: counts.
  assert.equal(typing.keyDown({ key: 'Enter', repeat: false }, 800), true)
  assert.equal(typing.click(0, 801), true)
  assert.equal(typing.keyDown({ key: ' ', repeat: false }, 900), true)
  assert.equal(typing.click(0, 950), true)
  // Other keys (Tab to it, Escape) are not touched.
  assert.equal(typing.keyDown({ key: 'Tab', repeat: false }, 10), true)
  // Assistive technology activates it with no key and no pointer: only once armed.
  const at = createPromptArming()
  at.sample('1,1,1,1', 0)
  assert.equal(at.click(0, 10), false)
  for (let t = 16; t <= 520; t += 16) at.sample('1,1,1,1', t)
  assert.equal(at.click(0, 530), true)
})

// ── the cards ────────────────────────────────────────────────────────────────

const appApproval = (frame?: string): ApprovalView => ({
  id: 'a1',
  name: 'travel__flights_hold',
  input: { flight: 'SL 418' },
  readOnly: false,
  status: 'pending',
  app: {
    server: 'travel',
    tool: 'flights.hold',
    resourceUri: 'ui://travel/results.html',
    ...(frame ? { frame } : {}),
  },
})

// ── which frame a request belongs to ─────────────────────────────────────────

const frameOf = (id: string): AppView => ({
  id,
  server: 'travel',
  tool: 'travel__flights_search',
  toolName: 'flights.search',
  resourceUri: 'ui://travel/results.html',
  input: {},
})

test('guard prompts by frame: two frames of one app each have their own requests', () => {
  const a = frameOf('frame-a')
  const b = frameOf('frame-b')
  assert.equal(isApprovalOfApp(appApproval('frame-a'), a), true)
  assert.equal(isApprovalOfApp(appApproval('frame-a'), b), false, 'not the other frame of it')
  // A request that names no frame (a host's own gate): by its server and resource.
  assert.equal(isApprovalOfApp(appApproval(), b), true)
  assert.equal(isApprovalOfApp({ ...appApproval('frame-a'), status: 'approved' }, a), false)
})
