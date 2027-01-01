import { createElement, useMemo } from 'react'
import { createRoot } from 'react-dom/client'
import { defineTool, MemoryStore } from '@dudko.dev/agent-web'
import { createBrowserVoiceDetector, createVoiceTurns } from '@dudko.dev/agent-web-ui/voice-session'
import { AgentChat, useAgent } from '../../dist/index.js'
import styles from '../../dist/styles.css'
import { useVoiceTurns } from '../../dist/voice.js'
import {
  scriptedModel,
  stageOf,
  type CallInfo,
  type Reply,
} from '../../../agent-web/tests/helpers/scripted-model.ts'
import { addStyles, mountPoint } from './mount.ts'

/**
 * A TEST-ONLY page: `<AgentChat voiceTurns={useVoiceTurns(...)}>` over the ui package's real
 * engine, detector and recorder. Speech is scripted: the microphone is a sound made in the page
 * that the test lets through for as long as a phrase takes (`say`), the transcription answers with
 * the phrase's words, and the read aloud is a tone as long as its text. The model is scripted.
 * `?bargeIn=confirmed`: the person's words may stop a reading.
 */

const ANSWER = [
  'Here is the plan for the trip.',
  'First of all book both flights before Friday.',
  'After that reserve the hotel next to the station.',
  'Then send the whole schedule to everybody in the team.',
  'Finally check the weather on the morning you leave.',
].join(' ')

// ── the microphone ──

const tracks: MediaStreamTrack[] = []
let audio: AudioContext | undefined
let gate: GainNode | undefined
let out: MediaStreamAudioDestinationNode | undefined
let refused = false

/** A voice-like sound behind a closed gate: harmonics that swell as syllables do. */
const sound = (): MediaStreamAudioDestinationNode => {
  if (out) return out
  audio = new AudioContext()
  out = audio.createMediaStreamDestination()
  gate = audio.createGain()
  gate.gain.value = 0
  const swell = audio.createGain()
  swell.gain.value = 0.55
  const depth = audio.createGain()
  depth.gain.value = 0.45
  const syllables = audio.createOscillator()
  syllables.frequency.value = 4
  syllables.connect(depth).connect(swell.gain)
  syllables.start()
  ;[180, 360, 540, 720].forEach((hz, n) => {
    const tone = audio!.createOscillator()
    tone.frequency.value = hz
    const level = audio!.createGain()
    level.gain.value = 0.22 / (n + 1)
    tone.connect(level).connect(swell)
    tone.start()
  })
  swell.connect(gate).connect(out)
  return out
}

const cloneStream = MediaStream.prototype.clone
MediaStream.prototype.clone = function () {
  const stream = cloneStream.call(this)
  tracks.push(...stream.getTracks())
  return stream
}
navigator.mediaDevices.getUserMedia = async () => {
  if (refused) throw new DOMException('Permission denied', 'NotAllowedError')
  const made = sound()
  await audio!.resume()
  return made.stream.clone()
}

// ── speech to text and read aloud ──

const phrases: string[] = []
const spoken: string[] = []

/** A quiet tone of `ms`, as a text-to-speech would hand back its audio. */
const tone = (ms: number): Blob => {
  const rate = 8000
  const samples = Math.round((rate * ms) / 1000)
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
    view.setInt16(44 + i * 2, Math.sin((i / rate) * 2 * Math.PI * 300) * 800, true)
  return new Blob([view.buffer], { type: 'audio/wav' })
}

// ── the chat ──

const ran: string[] = []
/** What the executor and the planner were given. */
const asked: string[] = []

const route = (info: CallInfo): Reply => {
  if (info.system.startsWith('You answer one closed question')) {
    if (info.system.includes('permission') || info.user.includes('permission'))
      return { text: info.user.includes('yes') ? 'allow' : 'none' }
    if (info.user.includes('finish reading')) return { text: 'finish' }
    return { text: info.user.includes('"wait"') ? 'stop' : 'message' }
  }
  asked.push(`${info.system}\n${info.user}`)
  const write = /GOAL: write/i.test(info.user)
  switch (stageOf(info)) {
    case 'planner':
      return {
        text: JSON.stringify({
          thought: 'act',
          steps: [{ id: 's1', description: 'answer', expectedOutcome: 'done' }],
        }),
      }
    case 'executor':
      if (write && info.toolResults === 0)
        return { toolCalls: [{ name: 'fs_write', args: { path: 'notes.md', content: 'hi' } }] }
      return { text: 'done' }
    case 'replanner':
      return { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
    default:
      return { text: write ? 'The notes are written.' : ANSWER }
  }
}

/** A run takes until the test lets it go (`hold`, `release`). */
let held: Promise<void> | undefined
let release = () => {}

const model = () => {
  const scripted = scriptedModel(route).model
  const generate = scripted.doGenerate.bind(scripted)
  const stream = scripted.doStream.bind(scripted)
  scripted.doGenerate = async (options) => (await held, generate(options))
  scripted.doStream = async (options) => (await held, stream(options))
  return scripted
}

addStyles(styles)

const bargeIn = new URLSearchParams(location.search).get('bargeIn') as 'confirmed' | null

let messages: () => { role: string; content: string; byVoice?: boolean }[] = () => []

const Page = () => {
  const config = useMemo(
    () => ({
      model: model(),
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
            return 'ok'
          },
        }),
      },
    }),
    [],
  )
  const agent = useAgent(config)
  const chat = agent.agentController
  messages = () =>
    (chat?.getSnapshot().messages ?? []).map((m) => ({
      role: m.role,
      content: m.content,
      ...(m.byVoice ? { byVoice: true } : {}),
    }))
  const turns = useVoiceTurns({
    create: chat
      ? (choice) => {
          const microphone = createBrowserVoiceDetector()
          return createVoiceTurns({
            chat,
            input: { detector: microphone, record: microphone.record },
            transcribe: async () => phrases.shift() ?? '',
            synthesize: async (text) => {
              spoken.push(text)
              return tone(Math.max(400, text.length * 45))
            },
            ...choice,
          })
        }
      : undefined,
    engines: { recognition: 'Scripted', voice: 'Scripted' },
    ...(bargeIn ? { bargeIn } : {}),
    onSettings: () => {},
  })
  return createElement(AgentChat, {
    controller: agent,
    history: true,
    title: 'Agent App',
    theme: 'dark',
    voiceTurns: turns,
    composer: { speech: false },
  })
}

const api = {
  /** Say a phrase: its words are what the transcription answers with. */
  say: (words: string, ms = 900) => {
    phrases.push(words)
    const at = audio!.currentTime
    gate!.gain.cancelScheduledValues(at)
    gate!.gain.setValueAtTime(1, at)
    gate!.gain.setValueAtTime(0, at + ms / 1000)
  },
  refuse: () => {
    refused = true
  },
  /** What was said with nobody listening: no recording of it is ever written down. */
  unheard: () => {
    phrases.length = 0
  },
  hold: () => {
    held = new Promise((done) => (release = done))
  },
  release: () => release(),
  spoken: () => [...spoken],
  messages: () => messages(),
  asked: () => [...asked],
  ran: () => [...ran],
  live: () => tracks.filter((t) => t.readyState === 'live').length,
}

declare global {
  interface Window {
    voiceTurns: typeof api
  }
}
window.voiceTurns = api

const node = mountPoint('page')
node.style.height = '100dvh'
document.body.style.margin = '0'
document.querySelector('main')?.remove()
createRoot(node).render(createElement(Page))
