import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MEDIA_AUDIO_TYPES, MEDIA_IMAGE_TYPES } from '@dudko.dev/agent-web'
import { mediaFamilyOf } from '../dist/index.js'

test('only the media types the core generates are shown, and SVG is not one', () => {
  for (const type of Object.keys(MEDIA_IMAGE_TYPES)) assert.equal(mediaFamilyOf(type), 'image')
  for (const type of Object.keys(MEDIA_AUDIO_TYPES)) assert.equal(mediaFamilyOf(type), 'audio')
  assert.equal(mediaFamilyOf('IMAGE/PNG'), 'image')
  for (const type of ['image/svg+xml', 'text/html', 'application/pdf', 'video/mp4', 'toString'])
    assert.equal(mediaFamilyOf(type), undefined, type)
})
