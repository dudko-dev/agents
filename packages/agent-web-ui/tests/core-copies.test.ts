import assert from 'node:assert/strict'
import test from 'node:test'
import * as core from '@dudko.dev/agent-web'
// The module itself (no imports: Node strips its types), and what the main entry builds on it.
import * as copies from '../src/core-copies.ts'
import { fileKindOf, mediaFamilyOf } from '../dist/index.js'

// `src/core-copies.ts` holds COPIES of a few values of the core, so that the reducer, the file
// kinds and the media of a chat import nothing of the core at run time (a chat on a server then
// never loads it - tests/entries.test.ts). Here each copy is held to the core's own value and
// answers. Change both. (`mcpAppPolicyOrigin`, the copy of `mcpAppOrigin`: tests/apps-sandbox.
// The reducer's mark of a replayed write: tests/state.test.ts, with the core's own REPLAY_NOTE.)

test('copies: the same values as the core', () => {
  assert.equal(copies.REPLAY_NOTE_OF_CORE, core.REPLAY_NOTE)
  assert.deepEqual(copies.MEDIA_IMAGE_TYPES_OF_CORE, core.MEDIA_IMAGE_TYPES)
  assert.deepEqual(copies.MEDIA_AUDIO_TYPES_OF_CORE, core.MEDIA_AUDIO_TYPES)
})

const MIMES = [
  ...Object.keys(core.MEDIA_IMAGE_TYPES),
  ...Object.keys(core.MEDIA_AUDIO_TYPES),
  'image/svg+xml',
  'image/bmp',
  'text/plain',
  'text/html',
  'text/csv',
  'application/json',
  'application/ld+json',
  'application/xml',
  'application/yaml',
  'application/javascript',
  'application/typescript',
  'application/pdf',
  'application/octet-stream',
  'audio/x-wav',
  'video/mp4',
  '',
]

test('copies: the same answers as the core', () => {
  for (const mime of MIMES) {
    assert.equal(copies.isTextMimeOfCore(mime), core.isTextMime(mime), mime)
    assert.equal(
      mediaFamilyOf(mime),
      Object.hasOwn(core.MEDIA_IMAGE_TYPES, mime)
        ? 'image'
        : Object.hasOwn(core.MEDIA_AUDIO_TYPES, mime)
          ? 'audio'
          : undefined,
      mime,
    )
    assert.equal(
      fileKindOf('/a.bin', mime) === 'image',
      Object.hasOwn(core.MEDIA_IMAGE_TYPES, mime),
    )
  }
  for (const output of [
    core.REPLAY_NOTE,
    `${core.REPLAY_NOTE} {"ok":true}`,
    `x${core.REPLAY_NOTE}`,
    'ok',
    '',
    undefined,
    { text: core.REPLAY_NOTE },
  ]) {
    assert.equal(copies.isReplayedOutput(output), core.isReplayedToolOutput(output), String(output))
  }
})
