import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement, Fragment } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AgentChat, createInitialAgentState, defaultLabels } from '../dist/index.js'
import {
  useVoiceChat,
  VoiceStartDialog,
  type UseVoiceChatOptions,
  type VoiceStartDialogProps,
  type VoiceViewState,
} from '../dist/voice.js'

// The screen of a conversation by voice, as markup: which parts a state draws. The taps, the
// focus and the layout are the browser's (e2e/voice-screen.spec.ts).

const L = defaultLabels.voice

const on: VoiceViewState = {
  status: 'listening',
  working: false,
  microphone: 'on',
  reconnecting: false,
  hearing: false,
  approval: undefined,
  closing: undefined,
  error: undefined,
  elapsedSeconds: 760,
  heard: 'collect the report',
  said: 'it is running',
  level: 0.5,
  autopilot: false,
}
const off: VoiceViewState = { ...on, status: 'idle', microphone: 'off' }
const asked = {
  id: 'a1',
  question: 'Create the file?',
  attempt: 0,
  strict: 'off' as const,
  waiting: true,
}

type Part = 'header' | 'screen' | 'dock' | 'extra'
type Parts = ReturnType<ReturnType<typeof useVoiceChat>['parts']>

const draw = (
  state: VoiceViewState,
  compact: boolean,
  options: Partial<UseVoiceChatOptions> = {},
  composer = true,
): Record<Part, string> => {
  const out: Record<Part, string> = { header: '', screen: '', dock: '', extra: '' }
  const parts = partsOf(state, compact, options, { compact, composer })
  for (const part of Object.keys(out) as Part[])
    out[part] = renderToStaticMarkup(createElement(Fragment, null, parts[part]))
  return out
}

/** The hook's parts themselves, not their markup. */
function partsOf(
  state: VoiceViewState,
  compact = false,
  options: Partial<UseVoiceChatOptions> = {},
  shape: { compact: boolean; composer?: boolean } = { compact },
): Parts {
  let parts: Parts | undefined
  renderToStaticMarkup(
    createElement(() => {
      parts = useVoiceChat({
        state,
        onStart: () => {},
        onEnd: () => {},
        onAnswer: () => {},
        ...options,
      }).parts(shape)
      return null
    }),
  )
  return parts!
}

/** Every way the microphone can be on. */
const live: [string, Partial<VoiceViewState>][] = [
  ['opening', { microphone: 'opening', status: 'idle' }],
  ['listening', {}],
  ['muted', { muted: true }],
  ['thinking', { status: 'thinking' }],
  ['speaking', { status: 'speaking' }],
  ['working', { working: true }],
  ['waiting', { approval: asked }],
  ['reconnecting', { reconnecting: true }],
  ['closing', { closing: 'silence' }],
  ['failing', { error: new Error('x') }],
  ['idle with the microphone on', { status: 'idle' }],
]

test('the indicator is shown whenever the microphone is not off, in every view', () => {
  for (const [name, over] of live) {
    for (const compact of [false, true]) {
      for (const needsChat of [false, true]) {
        const drawn = draw({ ...on, ...over }, compact, { needsChat })
        assert.match(drawn.header, /awr-voicechip/, `${name}: header`)
        assert.match(drawn.header, /12:40/, `${name}: its time`)
        // And over a side panel.
        assert.match(drawn.extra, /awr-voicefloat/, `${name}: over a panel`)
        assert.doesNotMatch(drawn.header, /awr-voiceentry/, `${name}: no second way in`)
        for (const buttonPlace of ['send', 'toolbar', 'header'] as const) {
          const shape = { compact, composer: true }
          const parts = partsOf({ ...on, ...over }, compact, { needsChat, buttonPlace }, shape)
          assert.equal(parts.entry, undefined, `${name}: none in the message box either`)
        }
      }
    }
  }
})

test('with the microphone off there is the way in and nothing else', () => {
  for (const compact of [false, true]) {
    const drawn = draw(off, compact)
    // The message box's by default: nothing in the header.
    assert.equal(drawn.header, '')
    assert.equal(drawn.screen, '')
    assert.equal(drawn.dock, '')
    assert.doesNotMatch(drawn.extra, /awr-voicefloat/)
    // Nothing is said before anything happened, and no dialog is open.
    assert.match(drawn.extra, /role="status" aria-live="polite"><\/div>/)
    assert.match(drawn.extra, /<dialog[^>]*><\/dialog>/)
  }
})

test('the way in is the message box’s, in Send’s place, unless the host puts it elsewhere', () => {
  for (const compact of [false, true]) {
    for (const [buttonPlace, place] of [
      [undefined, 'send'],
      ['send', 'send'],
      ['toolbar', 'toolbar'],
    ] as const) {
      const options = buttonPlace ? { buttonPlace } : {}
      const { entry, header } = partsOf(off, compact, options, { compact, composer: true })
      assert.equal(entry?.place, place)
      assert.equal(entry?.label, L.title)
      assert.equal(entry?.opensDialog, true)
      assert.equal(header, null, 'no second way in')
    }
    // In the header: asked for, or a chat that draws no message box.
    for (const [buttonPlace, composer] of [
      ['header', true],
      ['send', false],
      ['toolbar', false],
    ] as const) {
      const drawn = draw(off, compact, { buttonPlace }, composer)
      assert.match(drawn.header, /awr-voiceentry/)
      assert.match(drawn.header, new RegExp(`aria-label="${L.title}"`))
      assert.doesNotMatch(drawn.header, /awr-voicechip|awr-voiceauto/)
      const shape = { compact, composer }
      assert.equal(partsOf(off, compact, { buttonPlace }, shape).entry, undefined)
    }
  }
})

test('a host can put the way in off', () => {
  assert.equal(partsOf(off, false, { disabled: true }).entry?.disabled, true)
  assert.equal(partsOf(off).entry?.disabled, undefined)
  const header = (options: Partial<UseVoiceChatOptions>) =>
    draw(off, false, { buttonPlace: 'header', ...options }).header
  assert.match(header({ disabled: true }), /awr-voiceentry[^>]*disabled=""/)
  assert.doesNotMatch(header({}), /disabled/)
})

const controller = {
  ...createInitialAgentState(),
  pendingApprovals: [],
  pendingQuestions: [],
  approvalMode: 'ask-writes',
  isRunning: false,
  isReady: true,
  approve: () => {},
  deny: () => {},
  stopSubagent: () => false,
  sessionId: 's',
  agent: undefined,
} as unknown as NonNullable<Parameters<typeof AgentChat>[0]['controller']>

/** A whole chat with a conversation by voice, as markup. */
const chatOf = (
  state: VoiceViewState,
  options: Partial<UseVoiceChatOptions> = {},
  props: Partial<Parameters<typeof AgentChat>[0]> = {},
) =>
  renderToStaticMarkup(
    createElement(() => {
      const voice = useVoiceChat({
        state,
        onStart: () => {},
        onEnd: () => {},
        onAnswer: () => {},
        ...options,
      })
      return createElement(AgentChat, { controller, voice, ...props })
    }),
  )
const buttons = (html: string) => html.match(/<button[^>]*>/g) ?? []
const named = (html: string, name: string) =>
  buttons(html).filter((b) => b.includes(`aria-label="${name}"`))

test('an empty box: the button at its end starts a conversation; Send while one goes', () => {
  const html = chatOf(off)
  const [button, ...more] = named(html, L.title)
  assert.equal(more.length, 0, 'one way in')
  assert.match(button!, /class="awr-sendbtn awr-voiceentry"/)
  assert.match(button!, /aria-haspopup="dialog"/)
  assert.doesNotMatch(button!, /disabled/)
  assert.equal(named(html, defaultLabels.send).length, 0)
  assert.doesNotMatch(html, /awr-voicehead/)

  const talking = chatOf(on)
  assert.equal(named(talking, L.title).length, 0)
  assert.equal(named(talking, defaultLabels.send).length, 1)
  // Put off by the host: the button stays, and is off.
  assert.match(named(chatOf(off, { disabled: true }), L.title)[0]!, /disabled=""/)
})

test('"toolbar": a button of its own, and Send stays Send', () => {
  const html = chatOf(off, { buttonPlace: 'toolbar' })
  assert.match(named(html, L.title)[0]!, /class="awr-iconbtn awr-voiceentry"/)
  assert.equal(named(html, L.title).length, 1)
  assert.match(named(html, defaultLabels.send)[0]!, /class="awr-sendbtn"[^>]*disabled=""/)
  assert.doesNotMatch(html, /awr-sendswap/)
})

test('a chat without the package’s message box keeps the button in the header', () => {
  for (const props of [{ composer: false as const }, { components: { Composer: () => null } }]) {
    const html = chatOf(off, {}, props)
    assert.equal(named(html, L.title).length, 1)
    assert.match(html, /awr-voicehead/)
  }
})

test('a narrow or low chat takes the screen, a wide one the bar in the message box’s place', () => {
  const narrow = draw(on, true)
  assert.match(narrow.screen, /awr-voicescreen is-listening/)
  assert.equal(narrow.dock, '')
  const wide = draw(on, false)
  assert.equal(wide.screen, '')
  assert.match(wide.dock, /awr-voicedock is-alone/)
  assert.match(wide.dock, /awr-voicebar is-listening/)
  // Something in the transcript waits that the screen cannot show: the chat, with the bar.
  const needed = draw(on, true, { needsChat: true })
  assert.equal(needed.screen, '')
  assert.match(needed.dock, /awr-voicebar/)
})

test('a failure says what and how to put it right; the way in comes back when it is closed', () => {
  const failed = { ...off, problem: 'not-allowed' as const }
  for (const compact of [false, true]) {
    const drawn = draw(failed, compact)
    const view = compact ? drawn.screen : drawn.dock
    assert.match(view, new RegExp(L.errorPermission))
    assert.match(view, new RegExp(L.retry))
    assert.match(view, new RegExp(`>${defaultLabels.close}<`))
    assert.doesNotMatch(view, new RegExp(`>${L.end}<`))
    // Retry is the way in meanwhile: the button would wait under the bar, for Close tapped twice.
    assert.equal(partsOf(failed, compact).entry, undefined)
    assert.doesNotMatch(drawn.header, /awr-voicechip/)
    assert.match(drawn.extra, new RegExp(`aria-live="polite">${L.errorPermission}\\. `))
  }
})

test('a refused microphone offers the host’s way to it, and no other failure does', () => {
  const help = { action: 'Open the page', onAction: () => {}, text: 'Allow it over there.' }
  const refused = { ...off, problem: 'not-allowed' as const }
  for (const compact of [false, true]) {
    const drawn = draw(refused, compact, { microphoneHelp: help })
    const view = compact ? drawn.screen : drawn.dock
    assert.match(view, />Open the page</)
    assert.match(view, /Allow it over there\./, 'its words in place of micDenied')
    assert.doesNotMatch(view, new RegExp(defaultLabels.micDenied.slice(0, 20)))
    assert.match(view, new RegExp(L.retry), 'trying again stays')
    assert.match(drawn.extra, /Allow it over there\./, 'and a screen reader hears them')
    // Without its own words, the labels' hint stays.
    const plain = draw(refused, compact, { microphoneHelp: { action: 'Open', onAction() {} } })
    assert.match(compact ? plain.screen : plain.dock, /microphone is blocked/)
    for (const problem of ['no-microphone', 'busy', 'network'] as const) {
      const other = draw({ ...off, problem }, compact, { microphoneHelp: help })
      assert.doesNotMatch(compact ? other.screen : other.dock, /Open the page/, problem)
    }
    const running = draw(on, compact, { microphoneHelp: help })
    assert.doesNotMatch(running.screen + running.dock, /Open the page/)
  }
})

test('a screen reader is told the state, never the words heard or said', () => {
  for (const [name, over] of live) {
    const region = /aria-live="polite">([^<]*)</.exec(draw({ ...on, ...over }, true).extra)![1]!
    assert.ok(region.length > 0, name)
    assert.doesNotMatch(region, /collect the report|it is running|12:40/, name)
  }
})

test('the assistant’s name stands by the state, and before its own words alone', () => {
  for (const compact of [true, false]) {
    const view = compact ? 'screen' : 'dock'
    assert.ok(draw(on, compact)[view].includes(L.assistantName))
    assert.ok(draw({ ...on, assistantName: 'Ada' }, compact)[view].includes('>Ada<'))
  }
  const before = L.speakerLine('Ada')
  const named: VoiceViewState = { ...on, assistantName: 'Ada' }
  assert.ok(!draw(named, true).screen.includes(before))
  assert.ok(draw({ ...named, status: 'speaking' }, true).screen.includes(before))
})

test('words it did not take as said to it are shown, with Send where the host can send', () => {
  const state: VoiceViewState = { ...on, overheard: { id: 'o1', text: 'call me later' } }
  const send = `>${defaultLabels.send}</button>`
  for (const compact of [true, false]) {
    const view = compact ? 'screen' : 'dock'
    const shown = draw(state, compact)[view]
    assert.ok(shown.includes('call me later'))
    assert.ok(!shown.includes(send))
    assert.ok(draw(state, compact, { onSendOverheard: () => {} })[view].includes(send))
    for (const over of [{ closing: 'silence' as const }, { problem: 'lost' as const }]) {
      const ended = draw({ ...state, ...over, microphone: over.problem ? 'off' : 'on' }, compact)[
        view
      ]
      assert.ok(!ended.includes('call me later'))
    }
  }
})

test('a request for approval: what, what to say, both buttons - not while closing', () => {
  const state = { ...on, approval: { ...asked, detail: 'report.md', title: 'Create a file?' } }
  for (const compact of [false, true]) {
    const drawn = draw(state, compact)
    const view = compact ? drawn.screen : drawn.dock
    assert.match(view, /awr-voiceask/)
    assert.match(view, /Create a file\?/)
    assert.match(view, /<code[^>]*>report\.md<\/code>/)
    assert.match(view, new RegExp(`>${L.allow}<`))
    assert.match(view, new RegExp(`>${defaultLabels.deny}<`))
    const closing = draw({ ...state, closing: 'stopped' }, compact)
    assert.doesNotMatch(compact ? closing.screen : closing.dock, /awr-voiceask/)
  }
  // The question is read out with the state.
  assert.match(draw(state, true).extra, /Create a file\? Create the file\?/)
  const onlyButton = draw({ ...on, approval: { ...asked, strict: 'button-only' } }, false)
  assert.match(onlyButton.dock, /awr-voiceask__say/)
  assert.ok(onlyButton.dock.includes('Create the file?'))
})

test('a request that runs by itself: your line, and one button that stops it', () => {
  const auto = { line: 'Runs by itself in 4 s unless you speak.', stop: 'Stop it' }
  const state = { ...on, approval: { ...asked, waiting: false, auto } }
  for (const compact of [false, true]) {
    const drawn = draw(state, compact)
    const view = compact ? drawn.screen : drawn.dock
    assert.match(view, /Runs by itself in 4 s unless you speak\./)
    assert.match(view, /<button type="button" class="awr-btn">Stop it</)
    assert.doesNotMatch(view, new RegExp(`>${L.allow}<`))
    assert.doesNotMatch(view, new RegExp(`>${defaultLabels.deny}<`))
  }
})

test('the request the view asks about is named to the chat, which draws no second card', () => {
  assert.equal(partsOf({ ...on, approval: asked }).approvalId, 'a1')
  assert.equal(partsOf({ ...on, approval: asked }, true).approvalId, 'a1')
  // Nothing shown (no request, closing, no conversation): the chat's own card stays.
  assert.equal(partsOf(on).approvalId, undefined)
  assert.equal(partsOf({ ...on, approval: asked, closing: 'stopped' }).approvalId, undefined)
  assert.equal(partsOf({ ...off, approval: asked }).approvalId, undefined)

  const call = (id: string, name: string) => ({ id, name, input: {} })
  const asking = {
    ...createInitialAgentState(),
    pendingApprovals: [call('a1', 'first_tool'), call('a2', 'second_tool')],
    approvalMode: 'ask',
    isRunning: true,
    isReady: true,
    approve: () => {},
    deny: () => {},
    stopSubagent: () => false,
    sessionId: 's',
    agent: undefined,
  } as unknown as NonNullable<Parameters<typeof AgentChat>[0]['controller']>
  const chat = (approvalId?: string) =>
    renderToStaticMarkup(
      createElement(AgentChat, {
        controller: asking,
        composer: false,
        voice: {
          parts: () => ({
            active: true,
            header: null,
            screen: null,
            dock: null,
            extra: null,
            ...(approvalId ? { approvalId } : {}),
          }),
        },
      }),
    )
  assert.match(chat(), /first_tool[\s\S]*second_tool/)
  const one = chat('a1')
  assert.doesNotMatch(one, /first_tool/)
  assert.match(one, /second_tool/)
})

test('"Autopilot" stands by the indicator only while it is on', () => {
  assert.doesNotMatch(draw(on, false).header, /awr-voiceauto/)
  const auto = { ...on, autopilot: true }
  assert.match(draw(auto, false, { onAutopilotOff: () => {} }).header, /<button[^>]*awr-voiceauto/)
  // Without a way to switch it off, a sign only.
  assert.match(draw(auto, false).header, /<span class="awr-voiceauto" role="img"/)
  assert.doesNotMatch(draw({ ...off, autopilot: true }, false).header, /awr-voiceauto/)
})

test('the microphone is a button only where the host can mute it', () => {
  const plain = draw(on, true).screen
  assert.match(plain, /<span class="awr-voicectl awr-voicectl--mic is-on" role="img"/)
  const mutable = draw(on, true, { onMute: () => {} }).screen
  assert.match(mutable, /<button[^>]*awr-voicectl--mic is-on[^>]*aria-pressed="true"/)
  const muted = draw({ ...on, muted: true }, true, { onMute: () => {} }).screen
  assert.match(muted, /<button[^>]*awr-voicectl--mic"[^>]*aria-pressed="false"/)
})

const dialog = (props: Partial<VoiceStartDialogProps>) =>
  renderToStaticMarkup(
    createElement(VoiceStartDialog, {
      open: true,
      onStart: () => {},
      onCancel: () => {},
      ...props,
    }),
  )

test('the dialog: the ways with the host’s words, the limits, the warning only when asked', () => {
  const ways = [
    { id: 'live', title: 'Streaming', price: '≈ $0.012 / min', note: 'About a second.' },
    { id: 'chained', title: 'Recognition and speech' },
  ]
  const html = dialog({ ways, limits: { silenceMinutes: 3, maxMinutes: 30, inSettings: true } })
  assert.match(html, /≈ \$0\.012 \/ min/)
  assert.equal(html.match(/type="radio"/g)?.length, 2)
  assert.equal(html.match(/checked=""/g)?.length, 1)
  assert.ok(html.includes(L.endsBoth(L.afterSilence(3), L.afterTime(30))))
  assert.ok(html.includes(L.bothInSettings))
  assert.doesNotMatch(html, /awr-voicedialog__warn/)
  assert.ok(!html.includes(L.beginAsking))
  assert.ok(html.includes(`>${L.begin}<`))

  const warned = dialog({ warnAutopilot: true })
  assert.match(warned, /awr-voicedialog__warn/)
  assert.ok(warned.includes(`>${L.beginAsking}<`))
  // No ways, no limits: no empty list, the advice alone.
  assert.doesNotMatch(warned, /<fieldset/)
  assert.ok(warned.includes(L.headphones))

  // One way is a card, not a choice.
  assert.doesNotMatch(dialog({ ways: ways.slice(0, 1) }), /type="radio"/)
  assert.ok(dialog({ limits: { maxMinutes: 30 } }).includes(L.endsOne(L.afterTime(30))))
})

test('the duplex way says in words that every minute is billed, whatever the host shows', () => {
  const plain = dialog({ ways: [{ id: 'gemini-live', title: 'Gemini Live' }] })
  assert.ok(!plain.includes(L.duplexBilling))
  const duplex = { id: 'gemini-duplex', title: 'Gemini duplex', note: 'It listens as it speaks.' }
  for (const way of [duplex, { ...duplex, price: '≈ $0.09 / min' }]) {
    const html = dialog({ ways: [way, { id: 'gemini-live', title: 'Gemini Live' }] })
    assert.equal(html.split(L.duplexBilling).length, 2, 'once, under the duplex way alone')
    assert.ok(html.indexOf(L.duplexBilling) < html.indexOf(duplex.note))
  }
  assert.doesNotMatch(L.duplexBilling, /[0-9$€]/)
})
