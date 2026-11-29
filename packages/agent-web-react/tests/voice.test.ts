import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  MessageList,
  audioExtensionOf,
  audioTypeOf,
  createAudioSpeaker,
  createBrowserSpeaker,
  createRecordingRecognizer,
  defaultLabels,
  formatClock,
  micProblemOf,
  micProblemText,
  pickRecordingType,
  settleAudioDuration,
  speakableText,
  splitForSpeech,
  startRecording,
  voiceFor,
  languageOfText,
  scriptOfLanguage,
  scriptOfText,
  voiceMessageName,
  type AudioLike,
  type ChatMessage,
  type MediaRecorderConstructorLike,
  type MediaRecorderLike,
  type ReadAloudState,
  type SpeechSynthesisLike,
  type SpeechUtteranceLike,
} from '../dist/index.js'

// ── a fake microphone ────────────────────────────────────────────────────────

/** A stream whose tracks remember being stopped (the browser's red dot goes when all are). */
const fakeStream = () => {
  const tracks = [{ readyState: 'live' as 'live' | 'ended', stop() {} }]
  for (const t of tracks) t.stop = () => (t.readyState = 'ended')
  return {
    tracks,
    stream: { getTracks: () => tracks } as unknown as MediaStream,
    live: () => tracks.filter((t) => t.readyState === 'live').length,
  }
}

/** A MediaRecorder that hands out one chunk of the given type when stopped. */
const fakeRecorder = (
  opts: { type?: string; throwOnStart?: boolean; supported?: string[] } = {},
) => {
  const made: MediaRecorderLike[] = []
  class Recorder implements MediaRecorderLike {
    mimeType: string
    state: 'inactive' | 'recording' | 'paused' = 'inactive'
    ondataavailable: ((e: { data: Blob }) => void) | null = null
    onstop: (() => void) | null = null
    onerror: ((e: unknown) => void) | null = null
    constructor(_s: MediaStream, o?: { mimeType?: string }) {
      this.mimeType = o?.mimeType ?? opts.type ?? 'audio/webm;codecs=opus'
      made.push(this)
    }
    static isTypeSupported(type: string) {
      return (opts.supported ?? ['audio/webm;codecs=opus']).includes(type)
    }
    start() {
      if (opts.throwOnStart) throw Object.assign(new Error('no'), { name: 'NotSupportedError' })
      this.state = 'recording'
    }
    stop() {
      this.state = 'inactive'
      queueMicrotask(() => {
        this.ondataavailable?.({ data: new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2])]) })
        this.onstop?.()
      })
    }
  }
  return { Recorder: Recorder as unknown as MediaRecorderConstructorLike, made }
}

test('the recording type: Opus in WebM first, AAC in MP4 for Safari / iOS, none when nothing fits', () => {
  assert.equal(
    pickRecordingType((t) => t === 'audio/webm;codecs=opus'),
    'audio/webm;codecs=opus',
  )
  assert.equal(
    pickRecordingType((t) => t === 'audio/mp4'),
    'audio/mp4',
  )
  assert.equal(
    pickRecordingType(() => false),
    undefined,
  )
  assert.equal(pickRecordingType(undefined), undefined)
  // A browser that throws for a type it does not know.
  assert.equal(
    pickRecordingType((t) => {
      if (t.includes('codecs')) throw new Error('x')
      return t === 'audio/ogg'
    }),
    'audio/ogg',
  )
})

test("a recorder's type is a file's: no codecs, Safari's names brought to audio/mp4", () => {
  assert.equal(audioTypeOf('audio/webm;codecs=opus'), 'audio/webm')
  assert.equal(audioTypeOf('audio/mp4;codecs=mp4a.40.2'), 'audio/mp4')
  assert.equal(audioTypeOf('video/mp4'), 'audio/mp4')
  assert.equal(audioTypeOf('audio/x-m4a'), 'audio/mp4')
  assert.equal(audioTypeOf(''), 'audio/webm')
  assert.equal(audioExtensionOf('audio/mp4'), 'm4a')
  assert.equal(audioExtensionOf('audio/webm;codecs=opus'), 'webm')
  assert.equal(audioExtensionOf('audio/ogg'), 'ogg')
})

test('a refused microphone is not-allowed; no device, busy, unsupported by name', () => {
  assert.equal(micProblemOf({ name: 'NotAllowedError' }), 'not-allowed')
  assert.equal(micProblemOf({ name: 'SecurityError' }), 'not-allowed')
  assert.equal(micProblemOf({ name: 'NotFoundError' }), 'audio-capture')
  assert.equal(micProblemOf({ name: 'NotReadableError' }), 'busy')
  assert.equal(micProblemOf({ name: 'NotSupportedError' }), 'unsupported')
  assert.equal(micProblemOf(new Error('?')), 'failed')
  assert.equal(micProblemText('not-allowed', undefined, defaultLabels), defaultLabels.micDenied)
  assert.match(defaultLabels.micDenied, /settings/)
  assert.equal(micProblemText('audio-capture', undefined, defaultLabels), defaultLabels.micMissing)
  // A host's words win over the generic label.
  assert.equal(micProblemText('transcription', 'Quota at OpenAI', defaultLabels), 'Quota at OpenAI')
  assert.equal(
    micProblemText('transcription', undefined, defaultLabels),
    defaultLabels.dictationFailed,
  )
})

test('guard: a recording stops every track when it is stopped, and gives the audio typed by its container', async () => {
  const mic = fakeStream()
  const { Recorder } = fakeRecorder()
  let asked = 0
  const rec = await startRecording({
    getUserMedia: async () => {
      asked += 1
      return mic.stream
    },
    MediaRecorder: Recorder,
  })
  assert.equal(asked, 1)
  assert.equal(mic.live(), 1, 'the microphone is on while recording')
  const audio = await rec.stop()
  assert.equal(mic.live(), 0, 'every track stopped')
  assert.equal(audio.mediaType, 'audio/webm')
  assert.equal(audio.blob.type, 'audio/webm')
  assert.ok(audio.blob.size > 0)
  await rec.ended
})

test('guard: a cancelled recording stops every track and gives nothing', async () => {
  const mic = fakeStream()
  const { Recorder } = fakeRecorder()
  const rec = await startRecording({
    getUserMedia: async () => mic.stream,
    MediaRecorder: Recorder,
  })
  rec.cancel()
  assert.equal(mic.live(), 0)
  await assert.rejects(rec.stop())
})

test('guard: a recorder that cannot start lets the microphone go, and the error says unsupported', async () => {
  const mic = fakeStream()
  const { Recorder } = fakeRecorder({ throwOnStart: true })
  await assert.rejects(
    startRecording({ getUserMedia: async () => mic.stream, MediaRecorder: Recorder }),
    (err: { code?: string }) => err.code === 'unsupported',
  )
  assert.equal(mic.live(), 0)
})

test('guard: a refused permission is a MicError not-allowed, nothing recorded', async () => {
  const { Recorder, made } = fakeRecorder()
  await assert.rejects(
    startRecording({
      getUserMedia: async () => {
        throw Object.assign(new Error('denied'), { name: 'NotAllowedError' })
      },
      MediaRecorder: Recorder,
    }),
    (err: { code?: string }) => err.code === 'not-allowed',
  )
  assert.equal(made.length, 0)
})

test('guard: the longest recording is cut by itself, and the tracks go', async () => {
  const mic = fakeStream()
  const { Recorder } = fakeRecorder()
  let limited = 0
  const rec = await startRecording({
    getUserMedia: async () => mic.stream,
    MediaRecorder: Recorder,
    maxMs: 5,
    onLimit: () => (limited += 1),
  })
  await rec.ended
  assert.equal(limited, 1)
  assert.equal(mic.live(), 0)
  const audio = await rec.stop()
  assert.ok(audio.blob.size > 0, 'what was recorded is still given')
})

test('the recording recognizer: records, stops the mic, then gives the words once as a final result', async () => {
  const mic = fakeStream()
  const { Recorder } = fakeRecorder({ type: 'audio/mp4', supported: ['audio/mp4'] })
  const calls: { type: string; size: number; lang: string }[] = []
  const make = createRecordingRecognizer({
    getUserMedia: async () => mic.stream,
    MediaRecorder: Recorder,
    transcribe: async (audio, { lang }) => {
      calls.push({ type: audio.mediaType, size: audio.blob.size, lang })
      assert.equal(mic.live(), 0, 'the microphone is let go before the model is called')
      return '  book a   table  '
    },
  })
  const rec = make()
  rec.lang = 'en-GB'
  const heard: string[] = []
  const done = new Promise<void>((resolve) => (rec.onend = resolve))
  rec.onresult = (ev) => {
    for (let i = ev.resultIndex; i < ev.results.length; i++)
      if (ev.results[i].isFinal) heard.push(ev.results[i][0].transcript)
  }
  rec.onerror = (ev) => assert.fail(`no error expected: ${ev.error}`)
  rec.start()
  await new Promise((r) => setTimeout(r, 5))
  assert.equal(mic.live(), 1)
  rec.stop()
  await done
  assert.deepEqual(heard, ['book a table'])
  assert.deepEqual(calls, [{ type: 'audio/mp4', size: 6, lang: 'en-GB' }])
})

test('guard: an aborted dictation sends nothing and lets the microphone go', async () => {
  const mic = fakeStream()
  const { Recorder } = fakeRecorder()
  let sent = 0
  const rec = createRecordingRecognizer({
    getUserMedia: async () => mic.stream,
    MediaRecorder: Recorder,
    transcribe: async () => {
      sent += 1
      return 'x'
    },
  })()
  const done = new Promise<void>((resolve) => (rec.onend = resolve))
  rec.start()
  await new Promise((r) => setTimeout(r, 5))
  rec.abort?.()
  await done
  await new Promise((r) => setTimeout(r, 5))
  assert.equal(sent, 0)
  assert.equal(mic.live(), 0)
})

test('guard: aborted while the permission is asked - once granted, nothing is recorded or sent', async () => {
  const mic = fakeStream()
  const { Recorder, made } = fakeRecorder()
  let grant!: (s: MediaStream) => void
  let sent = 0
  const rec = createRecordingRecognizer({
    getUserMedia: () => new Promise<MediaStream>((resolve) => (grant = resolve)),
    MediaRecorder: Recorder,
    transcribe: async () => {
      sent += 1
      return 'x'
    },
  })()
  const done = new Promise<void>((resolve) => (rec.onend = resolve))
  rec.start()
  rec.abort?.()
  grant(mic.stream)
  await done
  await new Promise((r) => setTimeout(r, 5))
  assert.equal(mic.live(), 0, 'the late grant is let go at once')
  assert.ok(made.every((r) => r.state === 'inactive'))
  assert.equal(sent, 0)
})

test('guard: stopped, then aborted while the model works - its words are dropped', async () => {
  const mic = fakeStream()
  let release!: () => void
  const rec = createRecordingRecognizer({
    getUserMedia: async () => mic.stream,
    MediaRecorder: fakeRecorder().Recorder,
    transcribe: (_a, { signal }) =>
      new Promise((resolve, reject) => {
        release = () => resolve('too late')
        signal.addEventListener('abort', () => reject(new Error('aborted')))
      }),
  })()
  const heard: string[] = []
  rec.onresult = (ev) => heard.push(ev.results[0][0].transcript)
  rec.onerror = (ev) => heard.push(`error ${ev.error}`)
  rec.start()
  await new Promise((r) => setTimeout(r, 5))
  rec.stop()
  await new Promise((r) => setTimeout(r, 5))
  rec.abort?.()
  release()
  await new Promise((r) => setTimeout(r, 5))
  assert.deepEqual(heard, [])
  assert.equal(mic.live(), 0)
})

test('a refused microphone reaches the recognizer as not-allowed; a failed model as its own words', async () => {
  const refused = createRecordingRecognizer({
    getUserMedia: async () => {
      throw Object.assign(new Error('x'), { name: 'NotAllowedError' })
    },
    MediaRecorder: fakeRecorder().Recorder,
    transcribe: async () => 'never',
  })()
  const errors: { error?: string; message?: string }[] = []
  refused.onerror = (e) => errors.push(e)
  await new Promise<void>((resolve) => {
    refused.onend = resolve
    refused.start()
  })
  assert.deepEqual(errors, [{ error: 'not-allowed' }])

  const mic = fakeStream()
  const failing = createRecordingRecognizer({
    getUserMedia: async () => mic.stream,
    MediaRecorder: fakeRecorder().Recorder,
    transcribe: async () => {
      throw new Error('The key was refused (401).')
    },
  })()
  const said: { error?: string; message?: string }[] = []
  failing.onerror = (e) => said.push(e)
  const done = new Promise<void>((resolve) => (failing.onend = resolve))
  failing.start()
  await new Promise((r) => setTimeout(r, 5))
  failing.stop()
  await done
  assert.deepEqual(said, [{ error: 'transcription', message: 'The key was refused (401).' }])
  assert.equal(mic.live(), 0)
})

// ── what is read aloud ───────────────────────────────────────────────────────

test('an answer is read as words: no markers, links as text, code blocks not read symbol by symbol', () => {
  const md = [
    '## Plan for **Friday**',
    '',
    '- Book a *table* at [Luigi](https://luigi.example/book)',
    '- Call `+1 555` before 6',
    '',
    '```js',
    'const x = { a: 1 } // never read',
    '```',
    '',
    '| Day | Time |',
    '| --- | ---- |',
    '| Fri | 19:00 |',
    '',
    '> See https://www.example.com/a/b',
    '',
    '---',
    '![a map](map.png)',
  ].join('\n')
  const said = speakableText(md, { code: 'Code skipped.' })
  assert.equal(
    said,
    'Plan for Friday. Book a table at Luigi. Call +1 555 before 6. Code skipped. Day, Time. Fri, 19:00. See example.com. a map.',
  )
  assert.doesNotMatch(said, /[*#`|_]|const x|https?:/)
  // Without a code text the block is left out altogether.
  assert.equal(speakableText('Hi\n\n```\nrm -rf /\n```\nBye'), 'Hi. Bye.')
  // An unclosed fence: the rest is code.
  assert.equal(speakableText('Text\n~~~\nsecret code'), 'Text.')
})

test('a long text goes in pieces cut after a sentence, each at most the limit', () => {
  const text = 'One two three. Four five six seven! Eight nine ten eleven twelve thirteen.'
  const pieces = splitForSpeech(text, 40)
  assert.ok(
    pieces.every((p) => p.length <= 40),
    pieces.join(' | '),
  )
  assert.equal(pieces.join(' '), text)
  assert.deepEqual(splitForSpeech('', 10), [])
  assert.deepEqual(splitForSpeech('x'.repeat(25), 10), [
    'x'.repeat(10),
    'x'.repeat(10),
    'x'.repeat(5),
  ])
})

test("a voice of the chat's language: the person's first, then the exact language, then its base, local first", () => {
  const voices = [
    { voiceURI: 'net-pt', name: 'Net', lang: 'pt-PT', localService: false },
    { voiceURI: 'loc-pt', name: 'Loc', lang: 'pt-PT', localService: true },
    { voiceURI: 'br', name: 'Br', lang: 'pt-BR', localService: true },
    { voiceURI: 'en', name: 'En', lang: 'en-US', localService: true, default: true },
  ]
  assert.equal(voiceFor(voices, 'pt-BR')?.voiceURI, 'br')
  assert.equal(voiceFor(voices, 'pt')?.voiceURI, 'br')
  assert.equal(voiceFor(voices, 'pt-PT')?.voiceURI, 'loc-pt')
  assert.equal(voiceFor(voices, 'de'), undefined)
  assert.equal(voiceFor(voices, 'pt-BR', 'en')?.voiceURI, 'en')
  // A chosen voice the browser no longer has: the language decides.
  assert.equal(voiceFor(voices, 'pt-BR', 'gone')?.voiceURI, 'br')
})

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

test("the browser's voices: the text in pieces with a voice of the language; stop cancels; done resolves", async () => {
  const f = fakeSynth()
  const speak = createBrowserSpeaker({ synth: f.synth, createUtterance: utterance })
  const states: ReadAloudState[] = []
  const play = speak('Hallo. '.repeat(60), { lang: 'de-DE', onState: (s) => states.push(s) })
  assert.ok(f.spoken.length > 1, 'in pieces')
  assert.ok(f.spoken.every((u) => u.voice?.voiceURI === 'de-1' && u.lang === 'de-DE'))
  await new Promise((r) => setTimeout(r, 0))
  assert.deepEqual(states, ['loading', 'playing'])
  play.pause()
  play.resume()
  play.stop()
  await play.done
  assert.deepEqual(states, ['loading', 'playing', 'paused', 'playing'])

  // Read to the end.
  const second = speak('Kurz.', { lang: 'de', onState: () => {} })
  f.finishAll()
  await second.done
})

test('a reading that the engine fails rejects with a SpeechOutputError (the label is said, not the code)', async () => {
  const f = fakeSynth()
  f.synth.speak = (u) => queueMicrotask(() => u.onerror?.({ error: 'synthesis-failed' }))
  const play = createBrowserSpeaker({ synth: f.synth, createUtterance: utterance })('Hi.', {
    onState: () => {},
  })
  await assert.rejects(play.done, (err: Error) => err.name === 'SpeechOutputError')
})

/** An audio element that "plays" until told it ended. */
const fakeAudio = () => {
  const played: string[] = []
  let el!: AudioLike
  const make = (): AudioLike => {
    el = {
      src: '',
      paused: true,
      play: async () => {
        el.paused = false
        played.push(el.src)
      },
      pause: () => {
        el.paused = true
      },
      onended: null,
      onerror: null,
    }
    return el
  }
  return { make, played, ended: () => el.onended?.(), el: () => el }
}

test('a provider voice: each piece made by synthesize, played from a blob URL, revoked; stop aborts the call in flight', async () => {
  const audio = fakeAudio()
  const made: string[] = []
  const revoked: string[] = []
  let n = 0
  const texts: string[] = []
  const signals: AbortSignal[] = []
  const speak = createAudioSpeaker({
    maxChars: 20,
    unlock: false,
    createAudio: audio.make,
    objectUrl: {
      create: () => {
        const url = `blob:test/${(n += 1)}`
        made.push(url)
        return url
      },
      revoke: (u) => revoked.push(u),
    },
    synthesize: async (text, { signal }) => {
      texts.push(text)
      signals.push(signal)
      return new Blob([new Uint8Array([1])], { type: 'audio/mpeg' })
    },
  })
  const states: ReadAloudState[] = []
  const play = speak('First piece here. Second piece here.', { onState: (s) => states.push(s) })
  await new Promise((r) => setTimeout(r, 5))
  assert.deepEqual(
    texts,
    ['First piece here.', 'Second piece here.'],
    'the next is made while one plays',
  )
  assert.deepEqual(audio.played, ['blob:test/1'])
  audio.ended()
  await new Promise((r) => setTimeout(r, 5))
  assert.deepEqual(audio.played, ['blob:test/1', 'blob:test/2'])
  assert.deepEqual(revoked, ['blob:test/1'])
  play.stop()
  await play.done
  assert.deepEqual(revoked, ['blob:test/1', 'blob:test/2'], 'every URL revoked')
  assert.ok(
    signals.every((s) => s.aborted),
    'the calls are aborted on stop',
  )
  assert.equal(states[0], 'loading')
  assert.ok(states.includes('playing'))
})

test('iOS: the element is played inside the tap (a moment of silence), before the audio is made', async () => {
  const audio = fakeAudio()
  const urls: string[] = []
  const revoked: string[] = []
  let made = 0
  let release!: () => void
  const play = createAudioSpeaker({
    createAudio: audio.make,
    objectUrl: {
      create: (b) => {
        urls.push(`blob:${b.type}:${b.size}`)
        return urls.at(-1)!
      },
      revoke: (u) => revoked.push(u),
    },
    synthesize: () =>
      new Promise<Blob>((resolve) => {
        made += 1
        release = () => resolve(new Blob([new Uint8Array([1, 2])], { type: 'audio/mpeg' }))
      }),
  })('Hello.', { onState: () => {} })
  // Synchronously, in the same turn as the tap: the silent WAV is playing already.
  assert.deepEqual(audio.played, ['blob:audio/wav:76'])
  assert.equal(made, 1)
  release()
  await new Promise((r) => setTimeout(r, 5))
  assert.deepEqual(audio.played, ['blob:audio/wav:76', 'blob:audio/mpeg:2'])
  assert.deepEqual(revoked, ['blob:audio/wav:76'])
  play.stop()
  await play.done
  assert.deepEqual(revoked, ['blob:audio/wav:76', 'blob:audio/mpeg:2'])
})

test("a provider voice that fails rejects with the host's error (its words are shown)", async () => {
  const play = createAudioSpeaker({
    createAudio: fakeAudio().make,
    synthesize: async () => {
      throw new Error('OpenAI: no balance (429).')
    },
  })('Hello.', { onState: () => {} })
  await assert.rejects(play.done, /no balance/)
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

test('a recording is named by when it was made; its length as a clock', () => {
  assert.equal(
    voiceMessageName(new Date(2026, 10, 29, 9, 5, 7), 'm4a'),
    'voice-2026-11-29-090507.m4a',
  )
  assert.equal(formatClock(7_400), '0:07')
  assert.equal(formatClock(754_000), '12:34')
  assert.equal(formatClock(3_725_000), '1:02:05')
})

test("guard: an answer is read in ITS language - the letters' script decides, the person's languages pick within it", () => {
  // The bug: an English interface read a Russian answer with an English voice (gibberish on iOS).
  assert.equal(languageOfText('Вот картинка: вы едете на динозавре.', ['en']), 'ru')
  assert.equal(languageOfText('Вот картинка.', ['en', 'uk-UA']), 'uk-UA')
  assert.equal(languageOfText('Here is the picture.', ['ru', 'en-GB']), 'en-GB')
  assert.equal(languageOfText('Here is the picture.', ['ru']), 'en')
  assert.equal(languageOfText('Voici la photo.', ['fr-FR', 'en']), 'fr-FR')
  // Mostly Cyrillic with a few Latin words (a name, code): Cyrillic.
  assert.equal(languageOfText('Используйте функцию fetch и метод JSON для этого.', ['en']), 'ru')
  assert.equal(languageOfText('今日は良い天気です', ['en']), 'ja')
  assert.equal(languageOfText('今天天气很好', ['en']), 'zh')
  assert.equal(languageOfText('안녕하세요', ['en']), 'ko')
  assert.equal(languageOfText('Γεια σου κόσμε', ['en']), 'el')
  assert.equal(languageOfText('Zdravo svete', ['sr-Latn', 'sr']), 'sr-Latn')
  assert.equal(languageOfText('Здраво свете', ['sr-Latn', 'sr']), 'sr')
  // No letters: the first preferred; none at all: undefined.
  assert.equal(languageOfText('12 + 30 = 42', ['de', 'en']), 'de')
  assert.equal(languageOfText('12', []), undefined)
  assert.equal(languageOfText('', [undefined, 'en']), 'en')
})

test('scripts: of a language and of a text', () => {
  assert.equal(scriptOfLanguage('ru-RU'), 'cyrillic')
  assert.equal(scriptOfLanguage('sr_Latn_RS'), 'latin')
  assert.equal(scriptOfLanguage('ja'), 'kana')
  assert.equal(scriptOfLanguage('pt-BR'), 'latin')
  assert.equal(scriptOfText('12 34 !?'), undefined)
  assert.equal(scriptOfText('ab где'), 'cyrillic')
  assert.equal(scriptOfText('東京タワー'), 'kana')
})

test("guard: the person's voice reads only texts of its script; another script gets a voice of its own", () => {
  const voices = [
    { voiceURI: 'samantha', name: 'Samantha', lang: 'en-US', localService: true },
    { voiceURI: 'milena', name: 'Milena', lang: 'ru-RU', localService: true },
  ]
  assert.equal(voiceFor(voices, 'en-US', 'samantha')?.voiceURI, 'samantha')
  assert.equal(voiceFor(voices, 'ru', 'samantha')?.voiceURI, 'milena')
  assert.equal(voiceFor(voices, undefined, 'samantha')?.voiceURI, 'samantha')
})
