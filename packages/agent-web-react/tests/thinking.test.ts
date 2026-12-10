// <AgentChat showThinking>: the composer's thinking chip drawn from the agent's own level
// (`thinking` / `thinkingLevels` / `setThinking`). Opt-in; `composer.thinking` replaces it.
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AgentChat, createInitialAgentState } from '../dist/index.js'

const controllerOf = (thinking: Record<string, unknown>) =>
  ({
    ...createInitialAgentState(),
    pendingApprovals: [],
    pendingQuestions: [],
    approvalMode: 'autopilot',
    isRunning: false,
    isReady: true,
    run: async () => undefined,
    stop: () => {},
    stopRemote: () => {},
    send: () => false,
    sendRemote: () => false,
    stopSubagent: () => false,
    forgetSkill: async () => false,
    sendUndelivered: () => {},
    discardUndelivered: () => {},
    reset: () => {},
    reload: () => {},
    approve: () => {},
    deny: () => {},
    setApprovalMode: () => {},
    compact: async () => undefined,
    sessionId: 's',
    loadChat: () => {},
    agent: undefined,
    ...thinking,
  }) as unknown as Parameters<typeof AgentChat>[0]['controller']

const LEVELS = { thinkingLevels: ['auto', 'off', 'low', 'medium', 'high'], setThinking: () => true }
const chat = (thinking: Record<string, unknown>, props: Record<string, unknown> = {}) =>
  renderToStaticMarkup(createElement(AgentChat, { controller: controllerOf(thinking), ...props }))
const sub = (html: string) => /class="awr-tchip__sub">([^<]*)</.exec(html)?.[1]

test('thinking chip: off by default - a host that does nothing sees no chip', () => {
  assert.equal(sub(chat({ ...LEVELS, thinking: 'high' })), undefined)
})

test('thinking chip: showThinking draws the agent’s level; auto reads Default, off No thinking', () => {
  assert.equal(sub(chat({ ...LEVELS, thinking: 'auto' }, { showThinking: true })), 'Default')
  assert.equal(sub(chat({ ...LEVELS, thinking: 'off' }, { showThinking: true })), 'No thinking')
  assert.equal(sub(chat({ ...LEVELS, thinking: 'high' }, { showThinking: true })), 'High')
  // Without a model chip the chip is named for what it switches.
  assert.match(chat({ ...LEVELS, thinking: 'low' }, { showThinking: true }), />Thinking</)
  // The labels are the host's to change.
  assert.equal(
    sub(
      chat(
        { ...LEVELS, thinking: 'auto' },
        { showThinking: true, labels: { thinkingLevels: { off: 'As configured' } } },
      ),
    ),
    'As configured',
  )
})

test('thinking chip: none for a controller without levels, or with one level only', () => {
  assert.equal(sub(chat({}, { showThinking: true })), undefined)
  assert.equal(
    sub(
      chat(
        { thinking: 'auto', thinkingLevels: ['auto'], setThinking: () => true },
        { showThinking: true },
      ),
    ),
    undefined,
  )
})

test('thinking chip: composer.thinking replaces it (back-compat), shown or not', () => {
  const mine = { value: 'x', options: [{ id: 'x', label: 'Mine' }], onChange: () => {} }
  for (const showThinking of [true, false]) {
    assert.equal(
      sub(chat({ ...LEVELS, thinking: 'high' }, { showThinking, composer: { thinking: mine } })),
      'Mine',
    )
  }
})
