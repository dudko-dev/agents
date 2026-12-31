import { defineTool, MemoryStore } from '@dudko.dev/agent-web'
import { createAgentController } from '@dudko.dev/agent-web-ui/controller'
import {
  createBrowserVoiceDetector,
  createVoiceChat,
  VOICE_DETECTOR_WORKLET,
  type VoiceFrame,
} from '@dudko.dev/agent-web-ui/voice-session'
import {
  scriptedModel,
  stageOf,
  type CallInfo,
  type Reply,
} from '../../../agent-web/tests/helpers/scripted-model.ts'

/**
 * A TEST-ONLY page for the ui package's voice conversation on a real `getUserMedia`, AudioWorklet
 * and audio element: `createBrowserVoiceDetector` alone, and `createVoiceChat` over a real
 * controller and core, the models scripted (no network). The sound is the test's own file, played
 * by Chromium's fake microphone.
 */

const tracks: MediaStreamTrack[] = []
const asked: MediaStreamConstraints[] = []
const { mediaDevices } = navigator
const getUserMedia = mediaDevices.getUserMedia.bind(mediaDevices)
mediaDevices.getUserMedia = async (constraints) => {
  asked.push(constraints!)
  const stream = await getUserMedia(constraints)
  tracks.push(...stream.getTracks())
  return stream
}
const cloneStream = MediaStream.prototype.clone
MediaStream.prototype.clone = function () {
  const stream = cloneStream.call(this)
  tracks.push(...stream.getTracks())
  return stream
}
const live = () => tracks.filter((t) => t.readyState === 'live').length

// ── the detector alone ──

let frames: VoiceFrame[] = []
let detector: ReturnType<typeof createBrowserVoiceDetector> | undefined

/** A tone of `ms`, as a text-to-speech would hand back its audio. */
const tone = (ms: number): Blob => {
  const rate = 8000
  const samples = (rate * ms) / 1000
  const view = new DataView(new ArrayBuffer(44 + samples * 2))
  const ascii = (at: number, text: string) =>
    [...text].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)))
  ascii(0, 'RIFF')
  view.setUint32(4, 36 + samples * 2, true)
  ascii(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  ascii(36, 'data')
  view.setUint32(40, samples * 2, true)
  for (let i = 0; i < samples; i++)
    view.setInt16(44 + i * 2, Math.sin((i / rate) * 2 * Math.PI * 300) * 3000, true)
  return new Blob([view.buffer], { type: 'audio/wav' })
}

// ── a chat ──

const ran: string[] = []
const spoken: string[] = []
const recorded: number[] = []

/** With background tasks a fast model talks: it starts two, then tells of them. */
const talk = (info: CallInfo): Reply => {
  if (/GOAL: how is it going/.test(info.user))
    return info.toolResults > 0
      ? { text: 'Both are still going.' }
      : { toolCalls: [{ name: 'task_status', args: {} }] }
  if (info.toolResults > 0) return { text: 'I have started both.' }
  return {
    toolCalls: [
      { name: 'task_start', args: { title: 'Notes', instructions: 'write the notes' } },
      { name: 'task_start', args: { title: 'Prices', instructions: 'look up the prices' } },
    ],
  }
}

/** With background tasks a write takes until the page lets it go. */
let slow: Promise<void> | undefined
let letGo = () => {}

const route = (info: CallInfo): Reply => {
  if (info.system.includes('task_start')) return talk(info)
  // The news of tasks that are over, in the assistant's own words.
  if (info.system.includes("as the voice of an app's assistant"))
    return { text: 'The notes and the prices are finished.' }
  // Whether the words were for the assistant: they were.
  if (info.system.startsWith('You answer one closed question')) return { text: 'addressed' }
  switch (stageOf(info)) {
    case 'planner':
      return {
        text: JSON.stringify({
          thought: 'act',
          steps: [{ id: 's1', description: 'write it', expectedOutcome: 'done' }],
        }),
      }
    case 'executor':
      return info.toolResults > 0
        ? { text: 'done' }
        : { toolCalls: [{ name: 'fs_write', args: { path: 'notes.md', content: 'hi' } }] }
    default:
      return { text: 'I wrote the notes. They are in the files.' }
  }
}

let chat: ReturnType<typeof createAgentController> | undefined
let voice: ReturnType<typeof createVoiceChat> | undefined
const levels: number[] = []

const startChat = async (heard?: string[]): Promise<void> => {
  if (heard) slow = new Promise((resolve) => (letGo = resolve))
  chat = createAgentController({
    model: scriptedModel(route).model,
    memory: new MemoryStore(),
    tools: {
      fs_write: defineTool({
        description: 'Write a file.',
        inputSchema: {
          [Symbol.for('vercel.ai.schema')]: true,
          jsonSchema: { type: 'object', additionalProperties: true },
          validate: async (value: unknown) => ({ success: true, value }),
        } as never,
        execute: async () => {
          ran.push('fs_write')
          await slow
          return 'ok'
        },
      }),
    },
  })
  await new Promise<void>((resolve) => {
    if (chat!.getSnapshot().isReady) return resolve()
    const stop = chat!.subscribe(() => {
      if (!chat!.getSnapshot().isReady) return
      stop()
      resolve()
    })
  })
  const microphone = createBrowserVoiceDetector()
  let utterances = 0
  voice = createVoiceChat({
    chat,
    // One run at a time, but in the test of the background tasks.
    ...(heard ? {} : { tasks: false as const }),
    transport: {
      kind: 'chain',
      inputs: { detector: microphone, record: microphone.record },
      transcribe: async (audio) => {
        const context = new AudioContext()
        const decoded = await context.decodeAudioData(await audio.blob.arrayBuffer())
        await context.close()
        recorded.push(decoded.duration)
        // The file the fake microphone plays starts over: it is said once.
        return (heard ?? ['write the notes'])[utterances++] ?? ''
      },
      synthesize: async (text) => {
        spoken.push(text)
        return tone(200)
      },
    },
  })
  voice.subscribe(() => levels.push(voice!.getSnapshot().level))
  await voice.start()
}

const page = {
  async startDetector(workletUrl?: string): Promise<string | undefined> {
    frames = []
    detector = createBrowserVoiceDetector(workletUrl ? { workletUrl } : {})
    try {
      await detector.start(
        (frame) => frames.push(frame),
        (err) => console.error(err),
      )
      return undefined
    } catch (err) {
      return String(err)
    }
  },
  stopDetector: () => detector?.stop(),
  detector: () => {
    const speech = frames.filter((f) => f.speech)
    return {
      frames: frames.length,
      speech: speech.length,
      quiet: frames.length - speech.length,
      loudest: Math.max(0, ...speech.map((f) => f.level ?? 0)),
      mostLag: Math.max(0, ...frames.map((f) => f.lagMs ?? 0)),
      leastLag: Math.min(Infinity, ...frames.map((f) => f.lagMs ?? 0)),
      frameMs: frames[0]?.ms,
    }
  },
  startChat,
  stopChat: () => voice?.stop(),
  letGo: () => letGo(),
  tasks: () => voice?.getSnapshot().tasks.map((t) => `${t.title}: ${t.state}`) ?? [],
  chat: () => ({
    microphone: voice?.getSnapshot().session.microphone,
    messages: chat?.getSnapshot().messages.map((m) => `${m.role}: ${m.content}`) ?? [],
    ran,
    spoken,
    recorded,
    loudest: Math.max(0, ...levels),
    live: live(),
    asked: asked.length,
  }),
  asked: () => asked,
  live,
  worklet: VOICE_DETECTOR_WORKLET,
}

declare global {
  interface Window {
    voiceChat: typeof page
  }
}
window.voiceChat = page
document.getElementById('status')!.textContent = 'ready'
