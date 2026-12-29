// Plain requests to each provider, straight from the page. Endpoints and fields as their
// documentation had them on 2026-12-29 (README, "Checked in the vendors' docs").
import { fromBase64, pcmBytes, PcmJoiner, sse, toBase64, wav } from './util.js'

export const INSTRUCTIONS =
  'You are a voice assistant in a spoken conversation. Always answer in Russian, in one or two ' +
  'short sentences, with no markdown. When the person asks you to DO a piece of work that takes ' +
  'time (prepare a report, find something on the web, write a document, check something), first say ' +
  'in one short sentence that you are starting, then call task_start with a short title in Russian. ' +
  'The task runs in the background: keep talking about anything meanwhile. For questions and small ' +
  'talk do not call it.'

export const TASK_TOOL = {
  name: 'task_start',
  description: 'Starts a piece of work in the background. Returns when the work is done.',
  parameters: {
    type: 'object',
    properties: { title: { type: 'string', description: 'What to do, a few words in Russian' } },
    required: ['title'],
  },
}

export class ProviderError extends Error {}

/** What was used, as the providers report it (or as counted here): goes into the saved file. */
export const usage = []
const used = (kind, model, amount) => {
  const entry = { at: new Date().toISOString(), kind, model, ...amount }
  usage.push(entry)
  return entry
}

/** fetch, with the provider's own words when it refuses and a plain word when the browser does. */
export async function call(url, init = {}) {
  const where = `${init.method ?? 'POST'} ${new URL(url).host}${new URL(url).pathname}`
  let response
  try {
    response = await fetch(url, { method: 'POST', ...init })
  } catch (e) {
    if (init.signal?.aborted) throw e
    throw new ProviderError(
      `${where}: no response the page may read (${e.name}: ${e.message}). CORS, the network or an ` +
        `extension; the browser tells only the DevTools console which.`,
    )
  }
  if (response.ok) return response
  const body = await response.text().catch((e) => `(unreadable body: ${e.message})`)
  throw new ProviderError(`${where}: HTTP ${response.status} ${response.statusText} ${body}`)
}

const json = (headers, body) => ({
  headers: { 'content-type': 'application/json', ...headers },
  body: JSON.stringify(body),
})

/**
 * Opens a WebSocket and waits until `ready(message)` is true for one of its messages.
 * `first` is sent on open. Rejects with the server's error message, or the close code and reason.
 */
export function openSocket(name, url, { protocols, first, ready, failed, signal }) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, protocols)
    ws.binaryType = 'arraybuffer'
    let settled = false
    const fail = (text) => {
      if (settled) return
      settled = true
      ws.close()
      reject(new ProviderError(`${name}: ${text}`))
    }
    const timer = setTimeout(() => fail('no answer in 15 s'), 15000)
    signal?.addEventListener('abort', () => fail('stopped'), { once: true })
    let opened = false
    ws.onopen = () => {
      opened = true
      if (first) ws.send(JSON.stringify(first))
      if (!ready) done()
    }
    const done = (message) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      ws.onmessage = ws.onclose = ws.onerror = null
      resolve({ ws, message })
    }
    ws.onmessage = ({ data }) => {
      const message = parse(data)
      if (failed?.(message)) return fail(`refused: ${JSON.stringify(message)}`)
      if (ready?.(message)) done(message)
    }
    ws.onclose = (e) => {
      clearTimeout(timer)
      const when = opened ? 'closed after the handshake' : 'the handshake failed'
      fail(`${when}, code ${e.code}, reason ${JSON.stringify(e.reason)}`)
    }
  })
}

export const parse = (data) =>
  JSON.parse(typeof data === 'string' ? data : new TextDecoder().decode(data))

// --- Google ---------------------------------------------------------------------------------

const GOOGLE = 'https://generativelanguage.googleapis.com/v1beta'
const GOOGLE_WS =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService'

export async function googleToken(key) {
  const body = { uses: 1, expireTime: new Date(Date.now() + 30 * 60000).toISOString() }
  const r = await call(`${GOOGLE}/auth_tokens`, json({ 'x-goog-api-key': key }, body))
  const { name } = await r.json()
  if (!name) throw new ProviderError('Google: the token response has no "name"')
  return name
}

/** A browser cannot set headers on a WebSocket: Google documents the key as a query parameter. */
export const googleLiveUrl = ({ key, token }) =>
  token
    ? `${GOOGLE_WS}.BidiGenerateContentConstrained?access_token=${encodeURIComponent(token)}`
    : `${GOOGLE_WS}.BidiGenerateContent?key=${encodeURIComponent(key)}`

const interactions = (key, body, signal) =>
  call(`${GOOGLE}/interactions`, { ...json({ 'x-goog-api-key': key }, body), signal })

const outputText = (interaction) =>
  (interaction.steps ?? [])
    .filter((s) => s.type === 'model_output')
    .flatMap((s) => s.content ?? [])
    .filter((c) => c.type === 'text')
    .map((c) => c.text)
    .join('')
    .trim()

export async function googleTranscribe({ key, model, pcm, rate, signal }) {
  const audio = { type: 'audio', mime_type: 'audio/wav', data: toBase64(wav(pcm, rate)) }
  const generation_config = { transcription_config: { language_codes: ['ru-RU'] } }
  const body = { model, store: false, input: [audio], generation_config }
  const answer = await (await interactions(key, body, signal)).json()
  used('google transcription', model, { seconds: pcm.length / rate })
  return outputText(answer)
}

export async function googleSpeak({ key, model, voice, text, signal, onPcm }) {
  const r = await interactions(
    key,
    {
      model,
      store: false,
      stream: true,
      input: [{ type: 'user_input', content: [{ type: 'text', text }] }],
      response_format: { type: 'audio' },
      generation_config: { speech_config: [{ voice }] },
    },
    signal,
  )
  used('google speech', model, { characters: text.length })
  const joiner = new PcmJoiner()
  for await (const event of sse(r)) {
    if (event.event_type === 'error')
      throw new ProviderError(`Google TTS: ${JSON.stringify(event)}`)
    if (event.delta?.type === 'audio' && event.delta.data) {
      onPcm(joiner.push(fromBase64(event.delta.data)))
    }
  }
}

/** One model call. Yields `{ text }` and `{ call: { id, name, args } }`; grows `history` itself. */
export async function* googleChat({ key, model, history, signal }) {
  const body = {
    model,
    store: false,
    stream: true,
    system_instruction: INSTRUCTIONS,
    input: history,
    tools: [{ type: 'function', ...TASK_TOOL }],
    generation_config: { thinking_level: 'minimal' },
  }
  const steps = []
  try {
    for await (const e of sse(await interactions(key, body, signal))) {
      if (e.event_type === 'error') throw new ProviderError(`Google chat: ${JSON.stringify(e)}`)
      if (e.event_type === 'step.start') steps[e.index] = { ...e.step }
      const step = steps[e.index]
      if (!step) continue
      if (e.event_type === 'step.delta') {
        if (e.delta.type === 'text') {
          step.content ??= [{ type: 'text', text: '' }]
          step.content[0].text += e.delta.text
          yield { text: e.delta.text }
        } else if (e.delta.type === 'arguments_delta') {
          step.argumentsText = (step.argumentsText ?? '') + e.delta.arguments
        } else if (e.delta.type === 'thought_signature') {
          step.signature = e.delta.signature
        }
      }
      if (e.event_type === 'step.stop' && step.type === 'function_call') {
        if (step.argumentsText) step.arguments = JSON.parse(step.argumentsText)
        delete step.argumentsText
        yield { call: { id: step.id, name: step.name, args: step.arguments ?? {} } }
      }
    }
  } finally {
    // What was generated goes back as it came, signatures included (stateless function calling).
    // After an interruption a half-made call is left out: a call with no result is refused.
    history.push(
      ...steps.filter(
        (s) => s && !(signal.aborted && s.type !== 'model_output') && !s.argumentsText,
      ),
    )
  }
}

export const googleHistory = {
  user: (text) => ({ type: 'user_input', content: [{ type: 'text', text }] }),
  result: ({ id, name }, result) => ({
    type: 'function_result',
    name,
    call_id: id,
    result: [{ type: 'text', text: JSON.stringify(result) }],
  }),
}

// --- OpenAI ---------------------------------------------------------------------------------

const OPENAI = 'https://api.openai.com/v1'
const bearer = (key) => ({ authorization: `Bearer ${key}` })

export async function openaiSecret(key, session) {
  const r = await call(`${OPENAI}/realtime/client_secrets`, json(bearer(key), { session }))
  const { value } = await r.json()
  if (!value) throw new ProviderError('OpenAI: the client secret response has no "value"')
  return value
}

/** SDP offer in, SDP answer out. A client secret carries its session; a standard key sends it. */
export async function openaiCall({ secret, key, session, sdp }) {
  if (secret) {
    const headers = { ...bearer(secret), 'content-type': 'application/sdp' }
    return (await call(`${OPENAI}/realtime/calls`, { headers, body: sdp })).text()
  }
  const body = new FormData()
  body.set('sdp', sdp)
  body.set('session', JSON.stringify(session))
  return (await call(`${OPENAI}/realtime/calls`, { headers: bearer(key), body })).text()
}

export const openaiSocket = ({ credential, model }) =>
  openSocket(
    'OpenAI Realtime WebSocket',
    `wss://api.openai.com/v1/realtime?model=${encodeURIComponent(model)}`,
    {
      protocols: ['realtime', `openai-insecure-api-key.${credential}`],
      ready: (m) => m.type === 'session.created',
      failed: (m) => m.type === 'error',
    },
  )

export async function openaiTranscribe({ key, model, pcm, rate, signal }) {
  const body = new FormData()
  body.set('model', model)
  body.set('file', new Blob([wav(pcm, rate)], { type: 'audio/wav' }), 'speech.wav')
  // gpt-transcribe takes a list of hints; the retiring models the older single field.
  if (model === 'gpt-transcribe') body.append('languages[]', 'ru')
  else body.set('language', 'ru')
  const r = await call(`${OPENAI}/audio/transcriptions`, { headers: bearer(key), body, signal })
  const answer = await r.json()
  used('openai transcription', model, { seconds: pcm.length / rate, reported: answer.usage })
  return (answer.text ?? '').trim()
}

export async function openaiSpeak({ key, model, voice, text, signal, onPcm }) {
  const body = { model, voice, input: text, response_format: 'pcm' }
  const r = await call(`${OPENAI}/audio/speech`, { ...json(bearer(key), body), signal })
  const count = used('openai speech', model, { characters: text.length, seconds: 0 })
  await readPcm(r, (pcm) => {
    count.seconds += pcm.length / 24000
    onPcm(pcm)
  })
}

async function readPcm(response, onPcm) {
  const joiner = new PcmJoiner()
  const reader = response.body.getReader()
  for (;;) {
    const { value, done } = await reader.read()
    if (done) return
    onPcm(joiner.push(value))
  }
}

export async function* openaiChat({ key, model, history, signal, maxTokens = 400 }) {
  const body = {
    model,
    stream: true,
    stream_options: { include_usage: true },
    max_completion_tokens: maxTokens,
    reasoning_effort: 'none', // function calling in Chat Completions needs it on GPT-6 Luna
    messages: [{ role: 'system', content: INSTRUCTIONS }, ...history],
    tools: [{ type: 'function', function: TASK_TOOL }],
  }
  const r = await call(`${OPENAI}/chat/completions`, { ...json(bearer(key), body), signal })
  let content = ''
  const calls = []
  try {
    for await (const chunk of sse(r)) {
      if (chunk.error) throw new ProviderError(`OpenAI chat: ${JSON.stringify(chunk.error)}`)
      if (chunk.usage) used('openai chat', model, { reported: chunk.usage })
      const delta = chunk.choices?.[0]?.delta
      if (delta?.content) {
        content += delta.content
        yield { text: delta.content }
      }
      for (const c of delta?.tool_calls ?? []) {
        const to = (calls[c.index] ??= {
          id: '',
          type: 'function',
          function: { name: '', arguments: '' },
        })
        if (c.id) to.id = c.id
        to.function.name += c.function?.name ?? ''
        to.function.arguments += c.function?.arguments ?? ''
      }
    }
  } finally {
    const tool_calls = signal.aborted ? [] : calls.filter(Boolean)
    if (content || tool_calls.length) {
      const message = { role: 'assistant', content: content || null }
      history.push(tool_calls.length ? { ...message, tool_calls } : message)
    }
  }
  for (const { id, function: f } of calls) {
    yield { call: { id, name: f.name, args: JSON.parse(f.arguments || '{}') } }
  }
}

export const openaiHistory = {
  user: (content) => ({ role: 'user', content }),
  result: ({ id }, result) => ({
    role: 'tool',
    tool_call_id: id,
    content: JSON.stringify(result),
  }),
}

// --- ElevenLabs -----------------------------------------------------------------------------

const ELEVEN = 'https://api.elevenlabs.io/v1'

/** kind: 'realtime_scribe' | 'tts_websocket'. Single use, 15 minutes. */
export async function elevenToken(key, kind) {
  const r = await call(`${ELEVEN}/single-use-token/${kind}`, { headers: { 'xi-api-key': key } })
  const { token } = await r.json()
  if (!token) throw new ProviderError('ElevenLabs: the token response has no "token"')
  return token
}

export const elevenListen = ({ token, model, commit, signal }) => {
  const query = new URLSearchParams({
    ...{ model_id: model, audio_format: 'pcm_16000', language_code: 'ru', commit_strategy: commit },
    ...(token && { token }),
  })
  return openSocket(
    'ElevenLabs speech-to-text WebSocket',
    `wss://api.elevenlabs.io/v1/speech-to-text/realtime?${query}`,
    {
      ready: (m) => m.message_type === 'session_started',
      failed: (m) => 'error' in m,
      signal,
    },
  )
}

export async function elevenSpeak({ key, model, voice, text, signal, onPcm }) {
  const r = await call(
    `${ELEVEN}/text-to-speech/${encodeURIComponent(voice)}/stream?output_format=pcm_24000`,
    {
      ...json({ 'xi-api-key': key }, { text, model_id: model, language_code: 'ru' }),
      signal,
    },
  )
  used('elevenlabs speech', model, { characters: text.length })
  await readPcm(r, onPcm)
}

/** The same over a WebSocket, the credential in the first message (key) or in the URL (token). */
export async function elevenSpeakSocket({ key, token, model, voice, text, signal, onPcm }) {
  const query = new URLSearchParams({
    ...{ model_id: model, output_format: 'pcm_24000', language_code: 'ru', auto_mode: 'true' },
    ...(token && { single_use_token: token }),
  })
  const name = 'ElevenLabs text-to-speech WebSocket'
  const { ws } = await openSocket(
    name,
    `wss://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}/stream-input?${query}`,
    { first: { text: ' ', ...(!token && { 'xi-api-key': key }) }, signal },
  )
  const joiner = new PcmJoiner()
  await new Promise((resolve, reject) => {
    signal?.addEventListener('abort', () => (ws.close(), reject(signal.reason)), { once: true })
    ws.onmessage = ({ data }) => {
      const m = parse(data)
      if (m.error || m.message_type?.endsWith('error')) {
        reject(new ProviderError(`${name}: ${JSON.stringify(m)}`))
        return ws.close()
      }
      if (m.audio) onPcm(joiner.push(fromBase64(m.audio)))
      if (m.isFinal) {
        resolve()
        ws.close()
      }
    }
    ws.onclose = (e) =>
      e.code === 1000
        ? resolve()
        : reject(new ProviderError(`${name}: code ${e.code}, reason ${JSON.stringify(e.reason)}`))
    ws.send(JSON.stringify({ text: `${text} ` }))
    ws.send(JSON.stringify({ text: '' }))
  })
}

export const micChunk64 = (chunk) => toBase64(pcmBytes(chunk))
