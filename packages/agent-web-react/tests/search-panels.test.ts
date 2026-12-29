import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  AgentChat,
  ChatHistoryList,
  createInitialAgentState,
  FilesPanel,
  type ChatHistoryListProps,
  type FilesPanelProps,
  type UseChatHistoryReturn,
} from '../dist/index.js'

// The search of the chats and of the files are two settings of the library, each on by default and
// each off on its own: off, the panel has no field and nothing kept for it.

const found = () => []

const history = (more: Partial<UseChatHistoryReturn> = {}) =>
  ({
    chats: [],
    currentId: 'a',
    loading: false,
    select: async () => true,
    newChat: () => {},
    remove: async () => {},
    retrySave: async () => true,
    search: found,
    ...more,
  }) as unknown as UseChatHistoryReturn

const vfs = {
  list: async () => [],
  read: async () => undefined,
  write: async () => {},
  delete: async () => {},
  subscribe: () => () => {},
} as unknown as FilesPanelProps['files']

const controller = {
  ...createInitialAgentState(),
  pendingApprovals: [],
  approvalMode: 'autopilot',
  isRunning: false,
  isReady: true,
  sessionId: 'a',
  loadChat: () => {},
} as unknown as Parameters<typeof AgentChat>[0]['controller']

const chat = (props: Record<string, unknown>) =>
  renderToStaticMarkup(
    createElement(AgentChat, {
      controller,
      history: history(),
      files: vfs,
      defaultHistoryOpen: true,
      defaultFilesOpen: true,
      ...props,
    }),
  )

const fields = (html: string): string[] =>
  [...html.matchAll(/<input[^>]*class="awr-find__input"[^>]*>/g)].map(
    ([input]) => /aria-label="([^"]*)"/.exec(input)![1]!,
  )

test('the two searches: all four combinations on <AgentChat>', () => {
  assert.deepEqual(fields(chat({})), ['Search chats', 'Search files'])
  assert.deepEqual(fields(chat({ showChatSearch: false })), ['Search files'])
  assert.deepEqual(fields(chat({ showFileSearch: false })), ['Search chats'])
  const neither = chat({ showChatSearch: false, showFileSearch: false })
  assert.deepEqual(fields(neither), [])
  assert.doesNotMatch(
    neither,
    /awr-find__(field|clear|icon)|role="status" aria-live="polite"><\/span>/,
  )
  // The panels themselves are there as before.
  assert.match(neither, /awr-history/)
  assert.match(neither, /awr-filespanel/)
})

test('the panels alone: on by default, off takes the field away', () => {
  const list = (more: Partial<ChatHistoryListProps> = {}) =>
    fields(renderToStaticMarkup(createElement(ChatHistoryList, { history: history(), ...more })))
  assert.deepEqual(list(), ['Search chats'])
  assert.deepEqual(list({ showChatSearch: false }), [])
  assert.deepEqual(list({ showChatSearch: false, chatSearch: found }), [])
  const files = (more: Partial<FilesPanelProps> = {}) =>
    fields(renderToStaticMarkup(createElement(FilesPanel, { files: vfs, ...more })))
  assert.deepEqual(files(), ['Search files'])
  assert.deepEqual(files({ showFileSearch: false }), [])
  assert.deepEqual(files({ showFileSearch: false, fileSearch: found }), [])
})

test('a history with nothing to search with has no field; a search of one’s own gives it one', () => {
  const list = (more: Partial<ChatHistoryListProps> = {}) =>
    fields(
      renderToStaticMarkup(
        createElement(ChatHistoryList, { history: history({ search: undefined }), ...more }),
      ),
    )
  assert.deepEqual(list(), [])
  assert.deepEqual(list({ chatSearch: found }), ['Search chats'])
})

test('the fields take the labels', () => {
  assert.deepEqual(fields(chat({ labels: { searchChats: 'Искать', searchFiles: 'Найти' } })), [
    'Искать',
    'Найти',
  ])
})
