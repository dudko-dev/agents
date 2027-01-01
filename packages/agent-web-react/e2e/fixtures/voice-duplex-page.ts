import {
  createGeminiDuplexTransport,
  createVoiceSession,
} from '@dudko.dev/agent-web-ui/voice-session'

// The voice session over Google's Live Interactions API on the browser's own microphone, worklet, socket and
// loudspeaker; the test is the server (`page.route`, `page.routeWebSocket`).

const tracks: MediaStreamTrack[] = []
const { mediaDevices } = navigator
const getUserMedia = mediaDevices.getUserMedia.bind(mediaDevices)
mediaDevices.getUserMedia = async (constraints) => {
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

const session = createVoiceSession({
  transport: createGeminiDuplexTransport({
    credentials: async () => ({ apiKey: 'a-test-key' }),
    lang: 'en-US',
  }),
  onEvent: (event) => {
    if (event.type === 'user') page.said.push(event.text)
    if (event.type === 'agent') page.answers.push(event.spoken)
    if (event.type === 'barge-in') page.bargeIns++
    if (event.type === 'error') page.errors.push(String(event.error))
  },
})

const page = {
  said: [] as string[],
  answers: [] as string[],
  bargeIns: 0,
  errors: [] as string[],
  start: () => session.start(),
  stop: () => session.stop(),
  state: () => ({
    status: session.getSnapshot().status,
    microphone: session.getSnapshot().microphone,
    live: tracks.filter((t) => t.readyState === 'live').length,
    running: contexts.filter((c) => c.state !== 'closed').length,
  }),
}
declare global {
  interface Window {
    duplex: typeof page
  }
}
window.duplex = page
document.getElementById('status')!.textContent = 'ready'
