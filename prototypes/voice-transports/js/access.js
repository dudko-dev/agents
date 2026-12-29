// "Check access": every way in, tried once, without a conversation. Answers the question the
// documentation cannot: what does a page with the person's own key really get? Each check is one
// tiny request or a socket opened and closed: together well under a cent per provider.
import * as p from './providers.js'
import { openGemini } from './transports/gemini-live.js'
import { openaiPeer, openaiSession } from './transports/openai-realtime.js'

const RATE = 16000
/** A second of a quiet tone: enough for "accepted" or "refused", there is nothing to recognise. */
const tone = () =>
  Int16Array.from({ length: RATE }, (_, i) => 800 * Math.sin((i * 2 * Math.PI * 440) / RATE))

const signal = () => AbortSignal.timeout(30000)

async function synthesise(speak, o) {
  let samples = 0
  await speak({
    ...o,
    text: 'Проверка.',
    signal: signal(),
    onPcm: (pcm) => (samples += pcm.length),
  })
  if (!samples) throw new Error('accepted, but no audio came')
  return `${(samples / 24000).toFixed(1)} s of audio`
}

async function chat(stream, history, o) {
  let text = ''
  for await (const e of stream({ ...o, signal: signal(), history })) text += e.text ?? ''
  return `answered: ${text.slice(0, 80)}`
}

/** `o`: the page's current options, by path. Returns [{ provider, name, run }]. */
export function checks(keys, o, secrets) {
  const { google, openai, elevenlabs } = keys
  const out = []
  const add = (provider, name, run) => out.push({ provider, name, run })
  const closed = async (opening) => {
    const { ws } = await opening
    ws.close(1000)
    return 'session accepted'
  }

  if (google) {
    const live = o.gemini
    add('Google', 'Live: WebSocket with the key', () => closed(openGemini({ key: google }, live)))
    add('Google', 'Live: token minted by the page, then WebSocket with it', async () => {
      const token = secrets.add(await p.googleToken(google))
      return closed(openGemini({ token }, live))
    })
    add('Google', 'Chat stream', () =>
      chat(p.googleChat, [p.googleHistory.user('Скажи «да».')], {
        key: google,
        model: o.models.google.llm,
      }),
    )
    add('Google', 'Transcription', async () => {
      const model = o.models.google.stt
      const text = await p.googleTranscribe({ key: google, model, pcm: tone(), rate: RATE })
      return `accepted, text: ${JSON.stringify(text)}`
    })
    add('Google', 'Speech synthesis, streamed', () => {
      const { tts: model, voice } = o.models.google
      return synthesise(p.googleSpeak, { key: google, model, voice })
    })
  }

  if (openai) {
    const { model } = o.realtime
    const sessionFor = (transport) => openaiSession({ ...o.realtime, transport })
    const socket = (credential) => closed(p.openaiSocket({ credential, model }))
    const peer = async (credential) => {
      const { pc } = await openaiPeer({ ...credential, session: sessionFor('webrtc') })
      pc.close()
      return 'connected, the data channel opened'
    }
    const mint = async (transport) =>
      secrets.add(await p.openaiSecret(openai, sessionFor(transport)))
    add('OpenAI', 'Realtime: client secret minted by the page', async () => {
      await mint('ws')
      return 'a client secret came back'
    })
    add('OpenAI', 'Realtime: WebSocket with the client secret', async () =>
      socket(await mint('ws')),
    )
    add('OpenAI', 'Realtime: WebRTC with the client secret', async () =>
      peer({ secret: await mint('webrtc') }),
    )
    add('OpenAI', 'Realtime: WebSocket with the standard key itself', () => socket(openai))
    add('OpenAI', 'Realtime: WebRTC with the standard key itself', () => peer({ key: openai }))
    add('OpenAI', 'Chat stream', () =>
      chat(p.openaiChat, [p.openaiHistory.user('Скажи «да».')], {
        key: openai,
        model: o.models.openai.llm,
      }),
    )
    add('OpenAI', 'Transcription', async () => {
      const stt = o.models.openai.stt
      const text = await p.openaiTranscribe({ key: openai, model: stt, pcm: tone(), rate: RATE })
      return `accepted, text: ${JSON.stringify(text)}`
    })
    add('OpenAI', 'Speech synthesis (these models stop on 2027-01-06)', () => {
      const { tts, voice } = o.models.openai
      return synthesise(p.openaiSpeak, { key: openai, model: tts, voice })
    })
  }

  if (elevenlabs) {
    const { stt, tts: model, voice } = o.models.elevenlabs
    const speech = { key: elevenlabs, model, voice }
    add('ElevenLabs', 'Speech synthesis over HTTP with the key', () =>
      synthesise(p.elevenSpeak, speech),
    )
    add('ElevenLabs', 'Speech synthesis over WebSocket, the key in its first message', () =>
      synthesise(p.elevenSpeakSocket, speech),
    )
    add(
      'ElevenLabs',
      'Speech synthesis over WebSocket with a token minted by the page',
      async () => {
        const token = secrets.add(await p.elevenToken(elevenlabs, 'tts_websocket'))
        return synthesise(p.elevenSpeakSocket, { ...speech, key: undefined, token })
      },
    )
    add('ElevenLabs', 'Realtime recognition with a token minted by the page', async () => {
      const token = secrets.add(await p.elevenToken(elevenlabs, 'realtime_scribe'))
      return closed(p.elevenListen({ token, model: stt, commit: 'manual' }))
    })
  }
  return out
}
