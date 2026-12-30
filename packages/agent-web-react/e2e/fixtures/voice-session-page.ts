import {
  createChainedTransport,
  createVoiceSession,
  type VoiceFrame,
} from '@dudko.dev/agent-web-ui/voice-session'

// The voice session on the browser's own microphone and recorder (`record` left out: the default).
// Only the detector and the models are fakes: `window.voice.speech` says whether somebody speaks.

const tracks: MediaStreamTrack[] = []
const recorders: MediaRecorder[] = []
let asked = 0

const { mediaDevices } = navigator
const getUserMedia = mediaDevices.getUserMedia.bind(mediaDevices)
mediaDevices.getUserMedia = async (constraints) => {
  asked++
  const stream = await getUserMedia(constraints)
  tracks.push(...stream.getTracks())
  return stream
}
// `MediaStream.clone` calls no patched `MediaStreamTrack.clone`: its result is watched itself.
const cloneStream = MediaStream.prototype.clone
MediaStream.prototype.clone = function () {
  const stream = cloneStream.call(this)
  tracks.push(...stream.getTracks())
  return stream
}
const NativeRecorder = window.MediaRecorder
window.MediaRecorder = class extends NativeRecorder {
  constructor(stream: MediaStream, options?: MediaRecorderOptions) {
    super(stream, options)
    recorders.push(this)
  }
}

let timer: ReturnType<typeof setInterval> | undefined
const heard: { type: string; seconds: number }[] = []
let mostRecorders = 0
const running = () => recorders.filter((r) => r.state !== 'inactive').length

const session = createVoiceSession({
  transport: createChainedTransport({
    inputs: {
      detector: {
        start: (onFrame: (frame: VoiceFrame) => void) => {
          let last = performance.now()
          timer = setInterval(() => {
            const now = performance.now()
            onFrame({ speech: page.speech, ms: now - last })
            last = now
            mostRecorders = Math.max(mostRecorders, running())
          }, 50)
        },
        stop: () => clearInterval(timer),
      },
    },
    // The recording must be a whole file: decoded, as a speech-to-text would.
    transcribe: async (audio) => {
      const context = new AudioContext()
      const decoded = await context.decodeAudioData(await audio.blob.arrayBuffer())
      await context.close()
      heard.push({ type: audio.mediaType, seconds: decoded.duration })
      return 'hello'
    },
    respond: async function* () {},
    synthesize: async () => new Blob([]),
  }),
  onEvent: (event) => {
    if (event.type === 'user') page.said.push(event.text)
    if (event.type === 'error') page.errors.push(String(event.error))
  },
})

const page = {
  speech: false,
  said: [] as string[],
  errors: [] as string[],
  start: () => session.start(),
  stop: () => session.stop(),
  state: () => ({
    microphone: session.getSnapshot().microphone,
    asked,
    heard,
    recorders: recorders.length,
    mostRecorders,
    running: running(),
    live: tracks.filter((t) => t.readyState === 'live').length,
  }),
}
declare global {
  interface Window {
    voice: typeof page
  }
}
window.voice = page
document.getElementById('status')!.textContent = 'ready'
