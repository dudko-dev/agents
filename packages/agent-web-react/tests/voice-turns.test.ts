// Voice turn by turn in the components: the waveform button and the box as the mode's face, the
// marks of a reading in the transcript, and what `useVoiceTurns` does with a tap. The mode itself
// (turns, microphone, voice) is tested in the ui package.
import { renderHook } from './helpers/render-hook.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement, Fragment, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createInitialAgentState } from '@dudko.dev/agent-web-ui'
import {
  AgentComposer,
  MessageList,
  defaultLabels,
  type ChatMessage,
  type ChatTurnsReading,
  type ComposerVoiceTurns,
} from '../dist/index.js'
import {
  useVoiceTurns,
  VoiceTurnsFace,
  type UseVoiceTurnsOptions,
  type VoiceTurnsFaceProps,
} from '../dist/voice.js'

const L = defaultLabels

const controller = () =>
  ({
    ...createInitialAgentState(),
    status: 'ready',
    pendingApprovals: [],
    pendingQuestions: [],
    approvalMode: 'ask-writes',
    isRunning: false,
    isReady: true,
    sessionId: 's',
    agent: undefined,
    run: async () => undefined,
    send: () => false,
    stop: () => {},
  }) as unknown as Parameters<typeof AgentComposer>[0]['controller']

const turnsOf = (over: Partial<ComposerVoiceTurns> = {}): ComposerVoiceTurns => ({
  status: 'off',
  label: L.turns.title,
  onToggle: () => '',
  register: () => () => {},
  onPause: () => '',
  onSent: () => {},
  ...over,
})

const composer = (props: Record<string, unknown>) =>
  renderToStaticMarkup(createElement(AgentComposer, { controller: controller(), ...props }))

const button = new RegExp(`aria-label="${L.turns.title}"[^>]*aria-pressed="(true|false)"`)

test('composer: the waveform button only with voiceTurns; textOnly and showButton take it away', () => {
  assert.doesNotMatch(composer({}), /awr-turnsbtn/)
  const off = composer({ voiceTurns: turnsOf() })
  assert.equal(button.exec(off)?.[1], 'false')
  assert.doesNotMatch(off, /awr-composer2--turns/)
  assert.doesNotMatch(composer({ voiceTurns: turnsOf(), textOnly: true }), /awr-turnsbtn/)
  assert.doesNotMatch(composer({ voiceTurns: turnsOf({ showButton: false }) }), /awr-turnsbtn/)
})

test('composer: while the mode is on the box is its face, with its button in Send’s place and one microphone', () => {
  const speech = { createRecognizer: () => ({ start() {}, stop() {}, abort() {} }) }
  const on = composer({
    speech,
    voiceTurns: turnsOf({
      status: 'listening',
      face: createElement('div', { 'data-face': true }),
      slot: createElement('span', { 'data-slot': true }),
    }),
  })
  assert.match(on, /awr-composer2--turns is-turns-listening has-face/)
  assert.equal(button.exec(on)?.[1], 'true')
  assert.match(on, /data-face/)
  assert.match(on, /data-slot/)
  assert.doesNotMatch(on, /awr-mic/, 'no dictation beside the mode')
  assert.doesNotMatch(on, /awr-sendbtn/, 'the slot stands in Send’s place')
  // Paused by typing: the words are typed and sent as ever.
  const paused = composer({
    voiceTurns: turnsOf({ status: 'paused', face: createElement('div', { 'data-face': true }) }),
  })
  assert.match(paused, /is-turns-paused/)
  assert.doesNotMatch(paused, /has-face/)
  assert.match(paused, /awr-sendbtn/)
})

const answer: ChatMessage[] = [
  { id: 'u1', role: 'user', content: 'What is planned?', byVoice: true },
  { id: 'a1', role: 'assistant', content: 'First the review. Then lunch.', heardUpTo: 18 },
]
const reading = (over: Partial<ChatTurnsReading> = {}): ChatTurnsReading => ({
  on: true,
  read: () => {},
  stop: () => {},
  finish: () => {},
  ...over,
})
const list = (props: Record<string, unknown>) =>
  renderToStaticMarkup(createElement(MessageList, { messages: answer, ...props }))

test('transcript: where a reading stopped is marked, the rest dimmed, and it can be finished', () => {
  const html = list({ turns: reading() })
  assert.match(html, new RegExp(`class="awr-readmark">${L.turns.readUpToHere}<`))
  assert.match(html, /class="awr-unread"/)
  assert.ok(html.indexOf('First the review.') < html.indexOf(L.turns.readUpToHere))
  assert.ok(html.indexOf(L.turns.readUpToHere) < html.indexOf('Then lunch.'), 'the text is whole')
  assert.match(html, new RegExp(`${L.turns.finishReading}</button>`))
  const bare = list({ turns: reading({ showReadMark: false, showFinishReading: false }) })
  assert.doesNotMatch(bare, /awr-readmark|awr-unread/)
  assert.doesNotMatch(bare, new RegExp(L.turns.finishReading))
})

test('transcript: the answer being read is marked, offers Stop alone, and says it goes on', () => {
  const html = list({ turns: reading({ current: { messageId: 'a1', from: 18 } }) })
  assert.match(html, /awr-msg__bubble is-reading/)
  assert.match(html, new RegExp(L.turns.continuingFromHere))
  assert.match(html, new RegExp(`aria-label="${L.readAloudStop}"`))
  assert.doesNotMatch(html, new RegExp(`aria-label="${L.readAloudPause}"`))
  assert.doesNotMatch(html, new RegExp(L.turns.finishReading))
  const quiet = list({
    turns: reading({ current: { messageId: 'a1', from: 0 }, showPlayingMark: false }),
  })
  assert.doesNotMatch(quiet, /is-reading/)
})

// ── the hook ─────────────────────────────────────────────────────────────────

type Made = Parameters<NonNullable<UseVoiceTurnsOptions['create']>>[0]

const fakeMode = () => {
  const calls: string[] = []
  let status = 'off'
  const listeners = new Set<() => void>()
  let snapshot: Record<string, unknown> = { status, words: '', autopilot: false, seconds: 0 }
  const to = (next: string) => {
    status = next
    snapshot = { ...snapshot, status }
    for (const l of listeners) l()
  }
  const session = {
    getSnapshot: () => snapshot,
    subscribe: (l: () => void) => (listeners.add(l), () => listeners.delete(l)),
    subscribeLevel: () => () => {},
    start: async () => (calls.push('start'), to('listening')),
    stop: () => (calls.push('stop'), to('off'), 'kept words'),
    pause: () => (calls.push('pause'), to('paused'), ''),
    resume: () => (calls.push('resume'), to('listening')),
    dispose: () => calls.push('dispose'),
    cancel() {},
    sendNow() {},
    stopReading() {},
    autopilotOff() {},
    read() {},
    finishReading() {},
  }
  /** The mode switches itself off, saying why. */
  const close = (closed: { reason: string; error?: unknown }) => {
    snapshot = { ...snapshot, closed }
    to('off')
  }
  return { calls, session, close }
}

const mount = async (options: Omit<UseVoiceTurnsOptions, 'create'> & { create?: boolean }) => {
  const made: Made[] = []
  const mode = fakeMode()
  const { create = true, ...rest } = options
  const hook = renderHook(
    () =>
      useVoiceTurns({
        ...rest,
        create: create ? (choice) => (made.push(choice), mode.session as never) : undefined,
      }),
    undefined,
  )
  await hook.flush()
  const parts = () => hook.result.current.parts({ compact: false, chatId: 'c' })
  /** The start dialog and the dialog that says what is missing. */
  const dialogs = () => {
    const [start, setup] = (parts().extra as { props: { children: unknown[] } }).props.children
    return [start, setup] as {
      props: { open: boolean; onStart?: (choice: { autopilot: boolean }) => void }
    }[]
  }
  return { hook, made, mode, parts, dialogs }
}

test('hook: the first tap asks, once per chat; a second tap switches off and gives the words back', async () => {
  const { hook, made, mode, parts, dialogs } = await mount({})
  assert.deepEqual(dialogs().filter(Boolean), [], 'no dialog in the page until it is asked for')
  parts().composer!.onToggle()
  await hook.flush()
  assert.equal(made.length, 0, 'nothing starts before the dialog is answered')
  assert.equal(dialogs()[0]!.props.open, true)
  dialogs()[0]!.props.onStart!({ autopilot: false })
  await hook.flush()
  assert.deepEqual(mode.calls, ['start'])
  assert.equal(parts().active, true)
  assert.equal(parts().composer!.status, 'listening')
  assert.equal(parts().composer!.onToggle(), 'kept words')
  await hook.flush()
  assert.equal(parts().active, false)
  parts().composer!.onToggle()
  await hook.flush()
  assert.equal(made.length, 2, 'asked once: the next time it starts at once')
  await hook.unmount()
  assert.equal(mode.calls.at(-1), 'dispose', 'gone with its chat')
})

test('hook: the box’s way of sending reaches the mode; with no recognition the tap says what is missing', async () => {
  const sent: string[] = []
  const { hook, made, parts } = await mount({ confirm: false })
  const off = parts().composer!.register(async (words) => (sent.push(words), true))
  parts().composer!.onToggle()
  await hook.flush()
  assert.deepEqual(Object.keys(made[0]!).sort(), ['autopilot', 'send'])
  assert.equal(await made[0]!.send!('hello'), true)
  off()
  assert.equal(await made[0]!.send!('again'), false, 'the box is gone: not sent')
  assert.deepEqual(sent, ['hello'])
  await hook.unmount()

  const none = await mount({ create: false })
  none.parts().composer!.onToggle()
  await none.hook.flush()
  assert.equal(none.made.length, 0)
  assert.equal(none.dialogs()[1]!.props.open, true)
  await none.hook.unmount()
})

test('hook: the dialog comes again in a chat when what is agreed to changes (consentKey)', async () => {
  const made: Made[] = []
  const mode = fakeMode()
  const hook = renderHook(
    (consentKey: string) =>
      useVoiceTurns({
        consentKey,
        create: (choice) => (made.push(choice), mode.session as never),
      }),
    'first recogniser',
  )
  await hook.flush()
  const parts = () => hook.result.current.parts({ compact: false, chatId: 'c' })
  const start = () =>
    (parts().extra as { props: { children: unknown[] } }).props.children[0] as {
      props: { open: boolean; onStart: (choice: { autopilot: boolean }) => void }
    }
  parts().composer!.onToggle()
  await hook.flush()
  start().props.onStart({ autopilot: false })
  await hook.flush()
  parts().composer!.onToggle()
  await hook.flush()
  await hook.commit('second recogniser')
  await hook.flush()
  parts().composer!.onToggle()
  await hook.flush()
  assert.equal(made.length, 1, 'asked again: nothing starts')
  assert.equal(start().props.open, true)
  await hook.unmount()
})

test('bargeIn: auto - the start dialog says where the voice interrupts, and the face when it gave up', async () => {
  const { hook, made, parts, dialogs } = await mount({ bargeIn: 'auto' })
  parts().composer!.onToggle()
  await hook.flush()
  const start = dialogs()[0]!.props as { lead?: string; headphones?: boolean }
  assert.equal(start.lead, L.turns.leadAutoBargeIn)
  assert.equal(start.headphones, true)
  dialogs()[0]!.props.onStart!({ autopilot: false })
  await hook.flush()
  assert.equal(made[0]!.bargeIn, 'auto')
  await hook.unmount()

  const hint = (more: Partial<VoiceTurnsFaceProps['snapshot']>) =>
    renderToStaticMarkup(
      createElement(VoiceTurnsFace, {
        snapshot: {
          status: 'reading',
          words: '',
          hearing: false,
          autopilot: false,
          seconds: 0,
          reading: { messageId: 'a', from: 0, byVoice: false },
          ...more,
        },
        onCancel: () => {},
        onResume: () => {},
      }),
    )
  assert.ok(hint({ bargeIn: 'auto' }).includes(L.turns.hintReadingStop))
  assert.ok(hint({ bargeIn: 'confirmed' }).includes(L.turns.hintReadingBargeIn))
  assert.ok(hint({ bargeIn: 'instant' }).includes(L.turns.hintReadingBargeIn))
  // After a reading the microphone does not record at once: the face does not say it listens.
  const settling = hint({ status: 'listening', reading: undefined, settling: true })
  assert.ok(settling.includes(L.turns.settling))
  assert.ok(settling.includes(L.turns.hintSettling))
  assert.ok(!settling.includes(L.voice.listening))
  assert.ok(!settling.includes(L.turns.hintListening))
  const listening = hint({ status: 'listening', reading: undefined })
  assert.ok(listening.includes(L.voice.listening))
  assert.ok(listening.includes(L.turns.hintListening))
  assert.ok(hint({ bargeInFallback: true }).includes(L.turns.hintReadingFallback))
  // A voice that was to stop it and cannot: said, with `stop` left.
  for (const bargeInUnavailable of ['reference', 'volume', 'speaker'] as const)
    assert.ok(hint({ bargeInUnavailable }).includes(L.turns.hintReadingNoVoice))
  assert.ok(hint({}).includes(L.turns.hintReading))
})

test('hook: stopped by a refused microphone, the mode offers the host’s way to it', async () => {
  let asked = 0
  const help = { action: 'Open the page', onAction: () => void asked++, text: 'Allow it there.' }
  for (const [error, offered] of [
    [{ name: 'NotAllowedError' }, true],
    [{ name: 'NotFoundError' }, false],
  ] as const) {
    const mode = fakeMode()
    const hook = renderHook(
      () =>
        useVoiceTurns({
          confirm: false,
          microphoneHelp: help,
          create: () => mode.session as never,
        }),
      undefined,
    )
    await hook.flush()
    const parts = () => hook.result.current.parts({ compact: false, chatId: 'c' })
    parts().composer!.onToggle()
    await hook.flush()
    mode.close({ reason: 'error', error })
    await hook.flush()
    const dock = renderToStaticMarkup(createElement(Fragment, null, parts().dock))
    assert.match(dock, new RegExp(offered ? 'No access to the microphone' : 'not available'))
    assert.equal(/Open the page/.test(dock), offered)
    assert.equal(/Allow it there\./.test(dock), offered)
    if (offered) {
      const line = parts().dock as ReactElement<{ children: unknown[] }>
      const button = line.props.children.find(
        (child): child is ReactElement<{ children: string; onClick: () => void }> =>
          Boolean(child) &&
          (child as ReactElement<{ children: unknown }>).props.children === help.action,
      )!
      button.props.onClick()
      assert.equal(asked, 1)
    }
    await hook.unmount()
  }
})
