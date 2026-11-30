import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  MessageList,
  createBrowserSpeaker,
  defaultLabels,
  settleAudioDuration,
  type ChatMessage,
  type SpeechSynthesisLike,
  type SpeechUtteranceLike,
} from '../dist/index.js'

/** A `speechSynthesis` that records what it was asked to say. */
const fakeSynth = () => {
  const spoken: SpeechUtteranceLike[] = []
  let cancelled = 0
  let queue: SpeechUtteranceLike[] = []
  const synth: SpeechSynthesisLike = {
    speak: (u) => {
      spoken.push(u)
      queue.push(u)
      if (queue.length === 1) queueMicrotask(() => u.onstart?.())
    },
    cancel: () => {
      cancelled += 1
      const was = queue
      queue = []
      for (const u of was) u.onerror?.({ error: 'interrupted' })
    },
    pause: () => {},
    resume: () => {},
    getVoices: () => [{ voiceURI: 'de-1', name: 'Anna', lang: 'de-DE', localService: true }],
  }
  const finishAll = () => {
    const was = queue
    queue = []
    for (const u of was) u.onend?.()
  }
  return { synth, spoken, finishAll, cancelled: () => cancelled }
}

const utterance = (text: string): SpeechUtteranceLike => ({
  text,
  lang: '',
  voice: null,
  rate: 1,
  onstart: null,
  onend: null,
  onerror: null,
})

// ── the components ──────────────────────────────────────────────────────────

test('the Listen button is on finished answers only, and only with readAloud', () => {
  const messages: ChatMessage[] = [
    { id: 'u1', role: 'user', content: 'Hi' },
    { id: 'a1', role: 'assistant', content: 'Hello **there**' },
    { id: 'a2', role: 'assistant', content: 'Writing…', pending: true },
    { id: 'a3', role: 'assistant', content: 'Failed', error: true },
  ]
  const speak = createBrowserSpeaker({ synth: fakeSynth().synth, createUtterance: utterance })
  const on = renderToStaticMarkup(
    createElement(MessageList, { messages, readAloud: { speak, lang: 'en' } }),
  )
  assert.equal(on.match(/awr-readaloud"/g)?.length, 1)
  assert.match(on, new RegExp(`aria-label="${defaultLabels.readAloud}"`))
  const off = renderToStaticMarkup(createElement(MessageList, { messages }))
  assert.doesNotMatch(off, /awr-readaloud/)
})

test("guard: Listen sits right under the answer's text - before its pictures and files, not under them", () => {
  const messages: ChatMessage[] = [
    {
      id: 'a1',
      role: 'assistant',
      content: 'Here you are.',
      media: [
        { kind: 'image', path: '/media/dino.png', mediaType: 'image/png', bytes: 10, model: 'm' },
      ],
    },
  ]
  const speak = createBrowserSpeaker({ synth: fakeSynth().synth, createUtterance: utterance })
  const html = renderToStaticMarkup(
    createElement(MessageList, { messages, readAloud: { speak, lang: 'en' } }),
  )
  const bubble = html.indexOf('awr-msg__bubble')
  const listen = html.indexOf('awr-readaloud"')
  const media = html.indexOf('awr-msg__media')
  assert.ok(bubble >= 0 && listen > bubble && media > listen, html)
})

test('a message of attachments only: no text bubble, the attachments named as a group (a recording: Voice message)', () => {
  const messages: ChatMessage[] = [
    {
      id: 'u1',
      role: 'user',
      content: '',
      attachments: [
        {
          name: 'voice-1.webm',
          mediaType: 'audio/webm',
          size: 6,
          path: '/attachments/voice-1.webm',
          durationMs: 7400,
        },
      ],
    },
    {
      id: 'u2',
      role: 'user',
      content: 'Here',
      attachments: [{ name: 'a.pdf', mediaType: 'application/pdf' }],
    },
  ]
  const markup = renderToStaticMarkup(createElement(MessageList, { messages }))
  const [voice, text] = markup.split('awr-msg awr-msg--user').slice(1)
  assert.doesNotMatch(voice, /awr-msg__bubble/, 'no empty bubble')
  assert.match(voice, /role="group" aria-label="Voice message"/)
  // Without the workspace (server-side) the recording is a chip, with its length.
  assert.match(voice, /voice-1\.webm · 0:07/)
  assert.match(text, /awr-msg__bubble/)
  assert.match(text, /aria-label="Attachments"/)
  const de = renderToStaticMarkup(
    createElement(MessageList, {
      messages: messages.slice(0, 1),
      labels: { voiceMessage: 'Sprachnachricht', audioDuration: (c) => `${c} min` },
    }),
  )
  assert.match(de, /aria-label="Sprachnachricht"/)
  assert.match(de, /0:07 min/)
})

test('a WebM recording without a duration: the player is sent past its end once, then back to the start', () => {
  const listeners: Record<string, () => void> = {}
  const el = {
    duration: Infinity,
    currentTime: 0,
    addEventListener: (type: string, fn: () => void) => (listeners[type] = fn),
    removeEventListener: (type: string) => delete listeners[type],
  }
  settleAudioDuration(el as unknown as HTMLAudioElement)
  assert.equal(el.currentTime, Number.MAX_SAFE_INTEGER)
  el.duration = 7.4
  listeners.durationchange()
  assert.equal(el.currentTime, 0)
  assert.deepEqual(Object.keys(listeners), [])
  // A file that says its duration is left alone.
  const known = { ...el, duration: 3, currentTime: 0 }
  settleAudioDuration(known as unknown as HTMLAudioElement)
  assert.equal(known.currentTime, 0)
})
