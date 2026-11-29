import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  ImageViewer,
  MessageList,
  ToolCallRow,
  imageExtensionOf,
  type ChatMessage,
} from '../dist/index.js'

// Pictures open in the page (src/components/ImageViewer.tsx): a thumbnail is a button, the
// viewer a modal dialog - no link to another window unless the host asks for the old behaviour.

const PNG = 'data:image/png;base64,iVBORw0KGgo='
const message: ChatMessage = {
  id: 'm1',
  role: 'user',
  content: 'look',
  pending: false,
  attachments: [{ name: 'photo.png', mediaType: 'image/png', dataUrl: PNG, path: '/in/photo.png' }],
}
const html = (node: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(node)

test('an attached picture is a button that opens the viewer, not a link', () => {
  const out = html(createElement(MessageList, { messages: [message] }))
  assert.match(out, /<button[^>]*data-awr-image="\/in\/photo\.png"[^>]*>/)
  assert.match(out, /aria-label="Open image photo\.png"/)
  assert.match(out, /aria-haspopup="dialog"/)
  assert.doesNotMatch(out, /target="_blank"/)
  assert.doesNotMatch(out, /<a /)
})

test('imageViewer={false} keeps the link in a new tab', () => {
  const out = html(createElement(MessageList, { messages: [message], imageViewer: false }))
  assert.match(
    out,
    /<a [^>]*href="data:image\/png[^"]*"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/,
  )
  assert.doesNotMatch(out, /data-awr-image/)
})

test('an image a tool returned is a button too, with a file name of its own', () => {
  const out = html(
    createElement(ToolCallRow, {
      call: { id: 'c', name: 'chart', args: {}, status: 'done', ok: true, output: { image: PNG } },
    }),
  )
  assert.match(out, /data-awr-image="chart-1\.png"/)
  assert.doesNotMatch(out, /target="_blank"/)
})

test('the viewer is a modal dialog named by the file; Download is a link with its name', () => {
  const out = html(
    createElement(ImageViewer, {
      images: [
        { src: PNG, name: '/media/one.png' },
        { src: PNG, name: 'two.png', alt: 'Second' },
      ],
      index: 1,
      onIndex: () => {},
      onClose: () => {},
    }),
  )
  assert.match(out, /role="dialog" aria-modal="true" aria-label="two\.png"/)
  assert.match(out, /<a [^>]*download="two\.png"[^>]*aria-label="Download two\.png"/)
  assert.doesNotMatch(out, /target=/)
  assert.match(out, /2 of 2/)
  assert.match(out, /aria-label="Previous image"/)
  assert.match(out, /aria-label="Next image"/)
  assert.match(out, /<img[^>]*alt="Second"/)
  // One picture: no arrows, no count.
  const one = html(
    createElement(ImageViewer, {
      images: [{ src: PNG, name: '/media/one.png' }],
      index: 0,
      onIndex: () => {},
      onClose: () => {},
    }),
  )
  assert.match(one, /aria-label="one\.png"/)
  assert.doesNotMatch(one, /Next image|1 of 1/)
})

test('imageExtensionOf: the extension of a data URL, nothing for anything else', () => {
  assert.equal(imageExtensionOf('data:image/png;base64,AA'), '.png')
  assert.equal(imageExtensionOf('data:image/jpeg;base64,AA'), '.jpg')
  assert.equal(imageExtensionOf('data:image/svg+xml,<svg/>'), '.svg')
  assert.equal(imageExtensionOf('blob:https://x/1'), '')
  assert.equal(imageExtensionOf('data:text/html,<p>'), '')
})
