import {
  createChainedTransport,
  createElevenLabsSpeech,
  createVoiceSession,
  type VoiceFrame,
} from '@dudko.dev/agent-web-ui/voice-session'

// The chained transport with ElevenLabs' speech on the browser's own microphone, worklet, sockets,
// `fetch` and audio element; the test is the server. Only the detector is a fake:
// `window.eleven.speech` says whether somebody speaks.

const tracks: MediaStreamTrack[] = []
let asked = 0
const { mediaDevices } = navigator
const getUserMedia = mediaDevices.getUserMedia.bind(mediaDevices)
mediaDevices.getUserMedia = async (constraints) => {
  asked++
  const stream = await getUserMedia(constraints)
  tracks.push(...stream.getTracks())
  return stream
}
const contexts: AudioContext[] = []
const NativeContext = window.AudioContext
window.AudioContext = class extends NativeContext {
  constructor(options?: AudioContextOptions) {
    super(options)
    contexts.push(this)
  }
}

const speech = createElevenLabsSpeech({
  credentials: () => ({ apiKey: 'xi-test' }),
  voiceId: 'voice',
  lang: 'en-US',
  onFallback: (error) => page.fallbacks.push(String(error)),
})
let timer: ReturnType<typeof setInterval> | undefined
const session = createVoiceSession({
  transport: createChainedTransport({
    inputs: speech.input({
      start: (onFrame: (frame: VoiceFrame) => void) => {
        let last = performance.now()
        timer = setInterval(() => {
          const now = performance.now()
          onFrame({ speech: page.speech, ms: now - last })
          last = now
        }, 50)
      },
      stop: () => clearInterval(timer),
    }),
    transcribe: speech.transcribe,
    synthesize: speech.synthesize,
    async *respond() {
      yield 'It is noon.'
    },
    lang: 'en-US',
  }),
  onEvent: (event) => {
    if (event.type === 'user') page.said.push(event.text)
    if (event.type === 'agent') page.answers.push(event.spoken)
    if (event.type === 'error') page.errors.push(String(event.error))
  },
})

const page = {
  speech: false,
  said: [] as string[],
  answers: [] as string[],
  errors: [] as string[],
  fallbacks: [] as string[],
  start: () => session.start(),
  stop: () => session.stop(),
  state: () => ({
    microphone: session.getSnapshot().microphone,
    asked,
    live: tracks.filter((t) => t.readyState === 'live').length,
    running: contexts.filter((c) => c.state !== 'closed').length,
  }),
}
declare global {
  interface Window {
    eleven: typeof page
  }
}
window.eleven = page
document.getElementById('status')!.textContent = 'ready'
