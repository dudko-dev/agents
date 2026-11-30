import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { VirtualFileSystem } from '@dudko.dev/agent-web'
import { FileChips, MessageList, NamedFileChips, type ChatMessage } from '../dist/index.js'

// The workspace files an answer NAMES (`<MessageList showNamedFiles>`): which forms are read, in
// which order, and the guards - only a file of the workspace's listing, never a path outside it,
// at most NAMED_FILES_MAX. The live chips (viewer, download, a file deleted later) are in the
// app's e2e/named-files.spec.ts.

const html = (node: Parameters<typeof renderToStaticMarkup>[0]): string =>
  renderToStaticMarkup(node)

test('FileChips takes a heading of its own in place of "written in this turn"', () => {
  const out = html(
    createElement(FileChips, {
      written: [{ path: '/a.md', mediaType: 'text/markdown', bytes: 3, writes: 0 }],
      heading: 'Named here',
    }),
  )
  assert.match(out, /Named here/)
  assert.doesNotMatch(out, /written in this turn/)
})

test('NamedFileChips: nothing without a workspace, nothing for a text that names no path', () => {
  const vfs = new VirtualFileSystem({ memory: true })
  assert.equal(html(createElement(NamedFileChips, { text: '`/a.md`' })), '')
  assert.equal(html(createElement(NamedFileChips, { text: 'no paths here', files: vfs })), '')
})

test('MessageList: no named chips for a running answer or for the person`s own message', () => {
  const vfs = new VirtualFileSystem({ memory: true })
  const msgs: ChatMessage[] = [
    { id: 'u', role: 'user', content: 'show `/a.md`' },
    { id: 'a', role: 'assistant', content: 'Here: `/a.md`', pending: true },
  ]
  const out = html(createElement(MessageList, { messages: msgs, files: vfs }))
  assert.doesNotMatch(out, /awr-msg__files--named/)
  assert.doesNotMatch(out, /in this answer/)
})

// ── a link in the answer: WorkspaceFileLink ──────────────────────────────────

test('WorkspaceFileLink: without a workspace, the words as plain text - no button, no link', async () => {
  const { WorkspaceFileLink } = await import('../dist/index.js')
  const out = html(
    createElement(WorkspaceFileLink, { path: '/media/a.png', text: 'the picture' }, 'the picture'),
  )
  assert.equal(out, 'the picture')
})

test('WorkspaceFileLink: while the listing is not known, the words as plain text', async () => {
  const { WorkspaceFileLink } = await import('../dist/index.js')
  const files = new VirtualFileSystem({ memory: true })
  await files.write('/media/a.png', 'x')
  // The first render (the listing still loading) is what a server render shows.
  const out = html(
    createElement(
      WorkspaceFileLink,
      { path: '/media/a.png', files },
      createElement('b', null, 'a'),
    ),
  )
  assert.equal(out, '<b>a</b>')
  assert.doesNotMatch(out, /<a |<button/)
})
