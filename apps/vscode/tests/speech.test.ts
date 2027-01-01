// Read aloud with a provider's voice (`src/speech.ts`), the view channel's half of it
// (`view-channel.ts`), its messages (`protocol.ts`) and its settings. No network and no key: the
// provider is a fetch that answers from here, the models are made up.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { type HostMessage } from '../src/protocol.ts'
import {
  PREF_GROUPS,
  SPEAK_MAX_CHARS,
  prefValueOf,
  readAloudEngineOf,
  type ReadAloudEngine,
} from '../src/setup-names.ts'
import { SpeechError, createSpeech, speechModels, type SpeechDeps } from '../src/speech.ts'
import { SPEAKING_MAX, createViewChannel, webviewCsp } from '../src/view-channel.ts'

const AUDIO = new Uint8Array([73, 68, 51, 4, 0, 0, 0, 0, 0, 0, 1, 2, 3, 4])
const LISTING = ['acme-chat-4', 'acme-voice-2-tts', 'acme-voice-2-mini-tts'].map((id) => ({
  id,
  label: id,
}))

interface Asked {
  url: string
  body: Record<string, unknown>
  headers: Headers
  redirect?: string
}

/** A provider's speech endpoint: records what it was asked, answers with `status`. */
const provider = (status: (asked: Asked) => number = () => 200) => {
  const asked: Asked[] = []
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const a: Asked = {
      url: String(input),
      body: JSON.parse(String(init?.body)) as Record<string, unknown>,
      headers: new Headers(init?.headers),
      ...(init?.redirect ? { redirect: init.redirect } : {}),
    }
    asked.push(a)
    const code = status(a)
    if (code !== 200) {
      return new Response(JSON.stringify({ error: { message: 'secret detail', code } }), {
        status: code,
        headers: { 'content-type': 'application/json' },
      })
    }
    if (a.url.includes('generativelanguage')) {
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ inlineData: { mimeType: 'audio/L16;rate=24000', data: 'AAABAAIAAwA=' } }],
              },
            },
          ],
        }),
        { headers: { 'content-type': 'application/json' } },
      )
    }
    return new Response(AUDIO, { headers: { 'content-type': 'audio/mpeg' } })
  }
  return { fetch, asked }
}

const speechOf = (o: Partial<SpeechDeps> & { engineNow?: ReadAloudEngine } = {}) => {
  const listed: [string, string, string | undefined][] = []
  const speech = createSpeech({
    engine: () => o.engineNow ?? 'openai',
    voice: () => '',
    key: async () => 'sk-test',
    baseUrlOf: () => undefined,
    list: async (p, key, baseURL) => {
      listed.push([p, key, baseURL])
      return LISTING
    },
    ...o,
  })
  return { speech, listed }
}

const never = new AbortController().signal

test("the voice model is one the key's listing has: released, the cheaper tier, then the newest", () => {
  const ids = (list: string[]) =>
    speechModels(list.map((id) => ({ id, label: id }))).map((m) => m.id)
  assert.deepEqual(
    ids([
      'acme-chat-9',
      'acme-ttsx-9',
      'acme-voice-9-tts-preview',
      'acme-voice-3-pro-tts',
      'acme-voice-2-mini-tts',
      'acme-voice-3-mini-tts',
      'acme-voice-3-tts',
      'acme-tts-1',
    ]),
    [
      'acme-voice-3-mini-tts',
      'acme-voice-2-mini-tts',
      'acme-voice-3-tts',
      'acme-tts-1',
      'acme-voice-3-pro-tts',
      'acme-voice-9-tts-preview',
    ],
  )
  assert.deepEqual(ids(['acme-chat-9']), [])
})

test("the text goes to the provider's own speech endpoint with its key, and its audio comes back", async () => {
  const p = provider()
  const { speech, listed } = speechOf({ fetch: p.fetch })
  const out = await speech.speak('Hello there.', never)
  assert.deepEqual(Buffer.from(out.audio), Buffer.from(AUDIO))
  assert.match(out.mediaType, /^audio\//)
  assert.equal(p.asked.length, 1)
  const [a] = p.asked
  assert.equal(a!.url, 'https://api.openai.com/v1/audio/speech')
  assert.equal(a!.headers.get('authorization'), 'Bearer sk-test')
  assert.equal(a!.body.model, 'acme-voice-2-mini-tts')
  assert.equal(a!.body.input, 'Hello there.')
  assert.equal(a!.body.voice, 'alloy')
  assert.equal(a!.body.response_format, 'mp3')
  // The listing is read once, not for every piece.
  await speech.speak('Again.', never)
  assert.equal(listed.length, 1)
})

test('Google: its own endpoint and header, its voice, told to read and not to answer', async () => {
  const p = provider()
  const { speech } = speechOf({ engineNow: 'google', fetch: p.fetch })
  const out = await speech.speak('Is that right?', never)
  assert.match(out.mediaType, /^audio\/wav/)
  const [a] = p.asked
  assert.match(a!.url, /^https:\/\/generativelanguage\.googleapis\.com\/.*generateContent$/)
  assert.equal(a!.headers.get('x-goog-api-key'), 'sk-test')
  const said = JSON.stringify(a!.body)
  assert.match(said, /Read the following text aloud exactly as written/)
  assert.match(said, /Is that right\?/)
  assert.match(said, /Kore/)
})

test("the person's voice name is used when it is a name; anything else is the default", async () => {
  for (const [own, sent] of [
    ['nova', 'nova'],
    ['  nova  ', 'nova'],
    ['a voice', 'alloy'],
    ['x'.repeat(41), 'alloy'],
  ] as const) {
    const p = provider()
    const { speech } = speechOf({ voice: () => own, fetch: p.fetch })
    await speech.speak('Hi.', never)
    assert.equal(p.asked[0]!.body.voice, sent, own)
  }
})

test('guard: the address the key is used at - and no redirect takes it elsewhere', async () => {
  const p = provider()
  const { speech, listed } = speechOf({ fetch: p.fetch, baseUrlOf: () => 'https://proxy.test/v1' })
  await speech.speak('Hi.', never)
  assert.equal(p.asked[0]!.url, 'https://proxy.test/v1/audio/speech')
  assert.deepEqual(listed[0], ['openai', 'sk-test', 'https://proxy.test/v1'])
  assert.equal(p.asked[0]!.redirect, 'error')
})

test('guard: nothing is sent without a provider voice, a key, a voice model or a bounded text', async () => {
  const p = provider()
  for (const engineNow of ['device', 'off'] as const) {
    const { speech, listed } = speechOf({ engineNow, fetch: p.fetch })
    await assert.rejects(speech.speak('Hi.', never), SpeechError)
    assert.equal(listed.length, 0, engineNow)
  }
  await assert.rejects(
    speechOf({ key: async () => undefined, fetch: p.fetch }).speech.speak('Hi.', never),
    /No OpenAI key is saved/,
  )
  await assert.rejects(
    speechOf({
      list: async () => [{ id: 'acme-chat-4', label: 'x' }],
      fetch: p.fetch,
    }).speech.speak('Hi.', never),
    /lists no text-to-speech model/,
  )
  await assert.rejects(
    speechOf({
      list: async () => {
        throw new Error('boom sk-test')
      },
      fetch: p.fetch,
    }).speech.speak('Hi.', never),
    { message: "Could not list OpenAI's models for this key." },
  )
  for (const text of ['', '   ', 'x'.repeat(SPEAK_MAX_CHARS + 1)]) {
    await assert.rejects(speechOf({ fetch: p.fetch }).speech.speak(text, never), /too long/)
  }
  assert.equal(p.asked.length, 0, 'nothing reached the provider')
})

test("a refused model moves to the next one; a refused key does not; the provider's words stay with it", async () => {
  const first = provider((a) => (a.body.model === 'acme-voice-2-mini-tts' ? 404 : 200))
  await speechOf({ fetch: first.fetch }).speech.speak('Hi.', never)
  assert.deepEqual(
    first.asked.map((a) => a.body.model),
    ['acme-voice-2-mini-tts', 'acme-voice-2-tts'],
  )
  for (const [status, words] of [
    [401, /OpenAI refused the key/],
    [429, /over its limit/],
    [500, /could not read it \(500\)\. Try again later/],
  ] as const) {
    const p = provider(() => status)
    await assert.rejects(speechOf({ fetch: p.fetch }).speech.speak('Hi.', never), (err: Error) => {
      assert.match(err.message, words)
      assert.doesNotMatch(err.message, /secret detail|sk-test/)
      return true
    })
    assert.equal(p.asked.length, 1, String(status))
  }
  // A request every voice model refuses: each is tried, then the setting to look at.
  const bad = provider(() => 400)
  await assert.rejects(
    speechOf({ fetch: bad.fetch }).speech.speak('Hi.', never),
    /refused to read it \(400\)\. Check the setting dudkoAgent\.readAloud\.voice/,
  )
  assert.equal(bad.asked.length, 2)
})

test('a stopped reading aborts the call', async () => {
  const controller = new AbortController()
  let aborted = false
  const { speech } = speechOf({
    fetch: (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          aborted = true
          reject(new DOMException('aborted', 'AbortError'))
        })
        setTimeout(() => controller.abort(), 5)
      }),
  })
  await assert.rejects(speech.speak('Hi.', controller.signal))
  assert.ok(aborted)
})

/** A view channel over a speech that answers when the test says. */
const channelOf = () => {
  const posted: HostMessage[] = []
  const calls: { text: string; signal: AbortSignal; done: () => void; fail: (e: Error) => void }[] =
    []
  const channel = createViewChannel({
    handler: async () => new Response('{}'),
    post: (m) => void posted.push(m),
    lang: () => 'en',
    session: () => undefined,
    setSession: () => {},
    onCommand: () => {},
    speech: {
      speak: (text, signal) =>
        new Promise((resolve, reject) => {
          calls.push({
            text,
            signal,
            done: () => resolve({ audio: AUDIO, mediaType: 'audio/mpeg' }),
            fail: reject,
          })
        }),
    },
  })
  return { channel, posted, calls }
}
const settle = () => new Promise((r) => setImmediate(r))

test('the channel: a piece of text comes back as audio under its id, an error in words', async () => {
  const { channel, posted, calls } = channelOf()
  channel.receive({ type: 'speak', id: 's1', text: 'Hello.' })
  channel.receive({ type: 'speak', id: 's2', text: 'World.' })
  calls[0]!.done()
  calls[1]!.fail(new SpeechError('OpenAI refused the key.'))
  await settle()
  assert.deepEqual(posted, [
    {
      type: 'speech',
      id: 's1',
      audio: Buffer.from(AUDIO).toString('base64'),
      mediaType: 'audio/mpeg',
    },
    { type: 'speech', id: 's2', error: 'OpenAI refused the key.' },
  ])
})

test('guard: a few pieces in the making at most; a cancel or a closed view aborts them', async () => {
  const { channel, posted, calls } = channelOf()
  for (let i = 0; i < SPEAKING_MAX + 1; i++) {
    channel.receive({ type: 'speak', id: `s${i}`, text: 'Hi.' })
  }
  assert.equal(calls.length, SPEAKING_MAX)
  assert.deepEqual(posted, [
    { type: 'speech', id: `s${SPEAKING_MAX}`, error: 'Too much is being read at once.' },
  ])
  // The same id again starts nothing.
  channel.receive({ type: 'speak', id: 's0', text: 'Hi.' })
  assert.equal(calls.length, SPEAKING_MAX)
  channel.receive({ type: 'speak-cancel', id: 's0' })
  assert.ok(calls[0]!.signal.aborted)
  assert.ok(!calls[1]!.signal.aborted)
  calls[0]!.done()
  await settle()
  assert.equal(posted.length, 1, 'a cancelled piece is not sent')
  channel.dispose()
  assert.ok(calls.every((c) => c.signal.aborted))
})

test('the setting: a closed set, user settings only; anything else reads with this computer', async () => {
  for (const v of ['device', 'openai', 'google', 'off']) {
    assert.equal(prefValueOf('readAloud.engine', v), v)
    assert.equal(readAloudEngineOf(v), v)
  }
  for (const v of ['acme', '', true, undefined]) {
    assert.equal(prefValueOf('readAloud.engine', v), undefined, String(v))
    assert.equal(readAloudEngineOf(v), 'device')
  }
  // The voice's name is not a switch of the chat's panel.
  assert.equal(prefValueOf('readAloud.voice', 'nova'), undefined)
  assert.ok(PREF_GROUPS.flatMap((g) => g.prefs).some((p) => p.key === 'readAloud.engine'))
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as {
    contributes: { configuration: { properties: Record<string, { scope?: string }> }[] }
    capabilities: { untrustedWorkspaces: { restrictedConfigurations: string[] } }
  }
  const properties = Object.assign({}, ...pkg.contributes.configuration.map((g) => g.properties))
  for (const key of ['dudkoAgent.readAloud.engine', 'dudkoAgent.readAloud.voice']) {
    assert.equal(properties[key]?.scope, 'application', key)
    assert.ok(pkg.capabilities.untrustedWorkspaces.restrictedConfigurations.includes(key), key)
  }
})

test('the policy plays the audio the host sends, and still connects nowhere', () => {
  const csp = webviewCsp('vscode-resource:', 'n')
  assert.match(csp, /media-src blob:(;|$)/)
  assert.match(csp, /connect-src 'none'/)
})
