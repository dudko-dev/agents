// Voice in the chat: the library's voice turn by turn and its conversation (`createVoiceTurns`,
// `createVoiceChat` of `@dudko.dev/agent-web-ui/voice-session`), unchanged, on a microphone and a
// loudspeaker that are not the webview's. VS Code gives a webview no microphone, so the extension
// host opens both through its native audio module (`native-audio.ts`) and this page gets:
//  - the microphone as 20 ms frames, echo already taken out, which it plays into a `MediaStream`
//    the library's detector measures, and collects for each utterance's recording (a WAV);
//  - the answers' audio played by the HOST (the echo canceller needs what is played as its
//    reference): the element the library's queue drives here only sends the samples and tells
//    how far they are.
// Speech to text and the voice are the person's provider's, called by the host with the key it
// keeps: this page names no provider and holds no key.
import {
  createBrowserVoiceDetector,
  createVoiceChat,
  createVoiceTurns,
  type QueueAudioLike,
  type VoiceChat,
  type VoiceChatController,
  type VoiceTurns,
  type VoiceTurnsChat,
} from '@dudko.dev/agent-web-ui/voice-session'
import type { RecordedAudio, Recording } from '@dudko.dev/agent-web-ui'
import type { ElementVoice } from '@dudko.dev/agent-web-element/element'
import {
  DECIDE_CONTEXT_MAX_CHARS,
  type HostMessage,
  type VoiceInfo,
  type WebviewMessage,
} from '../protocol.ts'
import { createReadingGate } from './reading-gate.ts'
import { createVoiceLink } from './voice-link.ts'

/** What the host's frames are: 16 kHz mono. */
const RATE = 16_000
/** The answers' audio is decoded to this rate before it goes to the host. */
const PLAY_RATE = 24_000
/** Samples of one `voice-play` piece (a second). */
const PIECE = PLAY_RATE
/** How far behind the frames are played into the stream: room for their jitter (s). */
const JITTER_S = 0.04
/** A reading stopped by the person dies away over this (ms) instead of clicking. */
const FADE_MS = 80

const bytesOf = (base64: string): Uint8Array<ArrayBuffer> => {
  const raw = atob(base64)
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

export const base64Of = (bytes: Uint8Array): string => {
  let out = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    out += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(out)
}

/** A 16-bit mono WAV of the frames. */
export const wavOf = (frames: readonly Int16Array<ArrayBuffer>[], rate: number): Blob => {
  const samples = frames.reduce((n, f) => n + f.length, 0)
  const head = new DataView(new ArrayBuffer(44))
  const text = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) head.setUint8(at + i, s.charCodeAt(i))
  }
  text(0, 'RIFF')
  head.setUint32(4, 36 + samples * 2, true)
  text(8, 'WAVE')
  text(12, 'fmt ')
  head.setUint32(16, 16, true)
  head.setUint16(20, 1, true)
  head.setUint16(22, 1, true)
  head.setUint32(24, rate, true)
  head.setUint32(28, rate * 2, true)
  head.setUint16(32, 2, true)
  head.setUint16(34, 16, true)
  text(36, 'data')
  head.setUint32(40, samples * 2, true)
  return new Blob([head.buffer, ...frames.map((f) => new Uint8Array(f.buffer, 0, f.byteLength))], {
    type: 'audio/wav',
  })
}

/** A failure the library reads as "the microphone was refused" / "there is none". */
const micError = (kind: string | undefined, message: string): Error => {
  const error = new Error(message)
  error.name =
    kind === 'permission-denied'
      ? 'NotAllowedError'
      : kind === 'no-device'
        ? 'NotFoundError'
        : kind === 'busy'
          ? 'NotReadableError'
          : 'Error'
  return error
}

export interface VoiceDeps {
  post: (message: WebviewMessage) => void
  lang: () => string
  /** The detector's worklet, a file of the extension (the page's policy runs no `blob:` script). */
  workletUrl: string
  /** Whether voice can run changed: set the element's `voice` again. */
  onChange: () => void
  /** Open the settings panel (the ⚙). */
  onSettings: () => void
}

export const createVoice = (deps: VoiceDeps) => {
  const { post } = deps
  let info: VoiceInfo | undefined
  let n = 0
  const nextId = (kind: string) => `${kind}-${Date.now().toString(36)}-${(n += 1)}`

  // ---- The microphone: the host's frames as a stream, and as recordings.
  let context: AudioContext | undefined
  let bus: GainNode | undefined
  let next = 0
  const outlets: MediaStreamAudioDestinationNode[] = []
  const recorders = new Set<(frame: Int16Array<ArrayBuffer>) => void>()
  /** The host's devices: asked for, open, or neither. */
  const link = createVoiceLink({
    post,
    nextId: () => nextId('voice'),
    errorOf: micError,
    onLost: () => {
      for (const audio of players) audio.lost()
      endOutlets()
    },
  })
  /** Who holds the microphone (a mode); another taking it ends the first. */
  let owner: object | undefined

  const audioContext = (): AudioContext => {
    if (!context || context.state === 'closed') {
      context = new AudioContext({ sampleRate: RATE, latencyHint: 'interactive' })
      bus = context.createGain()
      next = 0
      outlets.length = 0
    }
    void context.resume().catch(() => {})
    return context
  }

  const open = (who: object): Promise<void> => {
    owner = who
    audioContext()
    return link.open()
  }

  /** The tracks handed out end: the library's detector says the microphone was lost. */
  const endOutlets = (): void => {
    for (const outlet of outlets.splice(0)) {
      for (const track of outlet.stream.getTracks()) {
        track.stop()
        track.dispatchEvent(new Event('ended'))
      }
      bus?.disconnect(outlet)
    }
  }

  const close = (who: object): void => {
    if (owner !== who) return
    owner = undefined
    link.close()
    for (const audio of players) audio.lost()
    endOutlets()
    recorders.clear()
    void context?.close().catch(() => {})
    context = undefined
    bus = undefined
  }

  const getStream = async (): Promise<MediaStream> => {
    const opened = link.opened()
    if (!opened) throw micError(undefined, 'Voice mode is not on.')
    await opened
    const ctx = audioContext()
    const outlet = ctx.createMediaStreamDestination()
    bus!.connect(outlet)
    outlets.push(outlet)
    // The library asks again after each pause; the streams it let go are dropped.
    while (outlets.length > 4) bus!.disconnect(outlets.shift()!)
    return outlet.stream
  }

  const onFrame = (pcm: string): void => {
    if (!context || !bus) return
    const bytes = bytesOf(pcm)
    const frame: Int16Array<ArrayBuffer> = new Int16Array(bytes.buffer, 0, bytes.byteLength >> 1)
    for (const recorder of recorders) recorder(frame)
    const buffer = context.createBuffer(1, frame.length, RATE)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < frame.length; i++) data[i] = frame[i]! / 32768
    const source = context.createBufferSource()
    source.buffer = buffer
    source.connect(bus)
    // One after another with no gap; late frames (a busy page) start over, a little behind.
    const now = context.currentTime
    if (next < now + 0.005) next = now + JITTER_S
    source.start(next)
    next += buffer.duration
  }

  /** One recording of the microphone, from now: the frames as they come (no second encoder). */
  const record = async (): Promise<Recording> => {
    const opened = link.opened()
    if (!opened) throw micError(undefined, 'Voice mode is not on.')
    await opened
    const frames: Int16Array<ArrayBuffer>[] = []
    const startedAt = Date.now()
    const take = (frame: Int16Array<ArrayBuffer>) => void frames.push(frame)
    recorders.add(take)
    let finish!: () => void
    const ended = new Promise<void>((resolve) => {
      finish = resolve
    })
    let cancelled = false
    return {
      startedAt,
      ended,
      stop: async (): Promise<RecordedAudio> => {
        recorders.delete(take)
        finish()
        if (cancelled) throw new Error('The recording was cancelled')
        const samples = frames.reduce((sum, f) => sum + f.length, 0)
        return {
          blob: wavOf(frames, RATE),
          mediaType: 'audio/wav',
          durationMs: (samples / RATE) * 1000,
        }
      },
      cancel: () => {
        cancelled = true
        recorders.delete(take)
        frames.length = 0
        finish()
      },
    }
  }

  // ---- Speech to text and the voice: the host's calls.
  const hearing = new Map<string, { resolve: (text: string) => void; reject: (e: Error) => void }>()
  const transcribe = async (
    audio: RecordedAudio,
    { lang, signal }: { lang: string; signal: AbortSignal },
  ): Promise<string> => {
    const bytes = new Uint8Array(await audio.blob.arrayBuffer())
    signal.throwIfAborted()
    const id = nextId('hear')
    return new Promise<string>((resolve, reject) => {
      hearing.set(id, { resolve, reject })
      signal.addEventListener(
        'abort',
        () => {
          if (!hearing.delete(id)) return
          post({ type: 'transcribe-cancel', id })
          reject(new DOMException('Aborted', 'AbortError'))
        },
        { once: true },
      )
      post({ type: 'transcribe', id, audio: base64Of(bytes), ...(lang ? { lang } : {}) })
    })
  }

  const saying = new Map<string, { resolve: (audio: Blob) => void; reject: (e: Error) => void }>()
  const synthesize = (text: string, { signal }: { signal: AbortSignal }): Promise<Blob> =>
    new Promise<Blob>((resolve, reject) => {
      const id = nextId('say')
      saying.set(id, { resolve, reject })
      signal.addEventListener(
        'abort',
        () => {
          if (!saying.delete(id)) return
          post({ type: 'speak-cancel', id })
          reject(new DOMException('Aborted', 'AbortError'))
        },
        { once: true },
      )
      post({ type: 'speak', id, text, voice: true })
    })

  // ---- The loudspeaker: the library's queue drives this as it drives an <audio>.
  const blobs = new Map<string, Blob>()
  const objectUrl = {
    create: (blob: Blob): string => {
      const url = `voice:${(n += 1)}`
      blobs.set(url, blob)
      return url
    },
    revoke: (url: string): void => void blobs.delete(url),
  }
  interface Player extends QueueAudioLike {
    position: (clip: number, playedMs: number, queuedMs: number) => void
    lost: () => void
  }
  const players = new Set<Player>()
  let clips = 0

  const createAudio = (): QueueAudioLike => {
    let src = ''
    /** The decoded sound of `src`, and how much of it was heard before a pause (samples). */
    let decoded: { of: string; pcm: Int16Array } | undefined
    let offset = 0
    let clip = -1
    /** Ms of the clip handed to the host, and heard of it. */
    let sentMs = 0
    let playedMs = 0
    let turn = 0
    const audio: Player = {
      paused: true,
      onended: null,
      onerror: null,
      get src() {
        return src
      },
      set src(value: string) {
        if (value === src) return
        src = value
        decoded = undefined
        offset = 0
        clip = -1
        playedMs = 0
      },
      get currentTime() {
        return (offset / PLAY_RATE) * 1 + (clip >= 0 ? playedMs / 1000 : 0)
      },
      get duration() {
        return decoded ? decoded.pcm.length / PLAY_RATE : Number.NaN
      },
      play: async () => {
        const mine = (turn += 1)
        const of = src
        if (!decoded || decoded.of !== of) {
          const blob = blobs.get(of)
          if (!blob) throw new Error('There is no audio to play')
          // A context of its own rate: decoding resamples to it.
          const buffer = await new OfflineAudioContext(1, 1, PLAY_RATE).decodeAudioData(
            await blob.arrayBuffer(),
          )
          if (mine !== turn || src !== of) return
          const pcm = new Int16Array(buffer.length)
          for (let c = 0; c < buffer.numberOfChannels; c++) {
            const channel = buffer.getChannelData(c)
            for (let i = 0; i < pcm.length; i++) {
              pcm[i] = Math.max(
                -32768,
                Math.min(32767, pcm[i]! + (channel[i]! * 32767) / buffer.numberOfChannels),
              )
            }
          }
          decoded = { of, pcm }
          offset = 0
        }
        const session = link.id()
        if (!session) throw new Error('Voice mode is not on.')
        const rest = decoded.pcm.subarray(offset)
        clip = clips += 1
        playedMs = 0
        sentMs = (rest.length / PLAY_RATE) * 1000
        audio.paused = false
        for (let at = 0; at < rest.length; at += PIECE) {
          const piece = rest.subarray(at, at + PIECE)
          post({
            type: 'voice-play',
            session,
            clip,
            rate: PLAY_RATE,
            pcm: base64Of(new Uint8Array(piece.buffer, piece.byteOffset, piece.byteLength)),
          })
        }
        if (rest.length === 0) {
          audio.paused = true
          audio.onended?.()
        }
      },
      pause: () => {
        turn += 1
        if (audio.paused) return
        audio.paused = true
        offset += Math.round((playedMs / 1000) * PLAY_RATE)
        clip = -1
        playedMs = 0
        const session = link.id()
        if (session) post({ type: 'voice-silence', session, fadeMs: FADE_MS })
      },
      position: (of, played, queued) => {
        if (of !== clip || audio.paused) return
        playedMs = Math.min(played, sentMs)
        // All of it was heard (the host resamples: a few ms may be missing at the end).
        if (queued <= 0 && played >= sentMs - 30) {
          audio.paused = true
          offset = decoded?.pcm.length ?? 0
          clip = -1
          playedMs = 0
          audio.onended?.()
        }
      },
      lost: () => {
        if (audio.paused) return
        audio.paused = true
        clip = -1
        audio.onerror?.()
      },
    }
    players.add(audio)
    return audio
  }

  // ---- "Was this said to the assistant?": asked of the host's model.
  const deciding = new Map<string, { resolve: (choice: string | undefined) => void }>()
  const decide: VoiceChatController['decide'] = (question, options) =>
    new Promise((resolve) => {
      const id = nextId('decide')
      const done = (choice: string | undefined) => {
        if (deciding.delete(id)) resolve(choice)
      }
      deciding.set(id, { resolve: done })
      options?.signal?.addEventListener(
        'abort',
        () => {
          if (deciding.has(id)) post({ type: 'voice-decide-cancel', id })
          done(undefined)
        },
        { once: true },
      )
      post({
        type: 'voice-decide',
        id,
        question: question.question,
        options: question.options.map((o) => ({
          id: o.id,
          ...(o.description ? { description: o.description } : {}),
        })),
        // (The new words come last.)
        context: question.context.slice(-DECIDE_CONTEXT_MAX_CHARS),
      })
    })

  // ---- The two modes, as the element's `voice` takes them.
  const detectorOf = () => {
    const detector = createBrowserVoiceDetector({ getStream, workletUrl: deps.workletUrl })
    return { detector, record }
  }
  const audioOf = () => ({ transcribe, synthesize, createAudio, objectUrl })

  const turnsOf = (
    choice: Parameters<NonNullable<NonNullable<ElementVoice['turns']>['create']>>[0],
    chat: VoiceTurnsChat,
  ): VoiceTurns => {
    const who = {}
    void open(who).catch(() => {})
    const turns = createVoiceTurns({
      chat,
      ...choice,
      // Whatever is asked in the chat is answered on its card, never by voice.
      autopilot: false,
      approvals: 'card',
      input: detectorOf(),
      lang: deps.lang(),
      ...audioOf(),
    })
    let on = false
    turns.subscribe(() => {
      const s = turns.getSnapshot()
      if (s.status !== 'off') on = true
      else if (on || s.closed) close(who)
    })
    return turns
  }

  const talkOf = (chat: VoiceChatController): VoiceChat => {
    const who = {}
    void open(who).catch(() => {})
    const input = detectorOf()
    const voice = createVoiceChat({
      // The chat of a server cannot judge what was said; the extension's host can.
      chat: { ...chat, decide },
      transport: {
        kind: 'chain',
        lang: deps.lang(),
        // `dudkoAgent.voice.bargeIn` off: nothing said over a reading is taken, and none of it stops
        // the reading (the library's conversation has no such switch: it stops at a voice).
        inputs:
          info?.bargeIn === 'off'
            ? {
                ...input,
                detector: createReadingGate(input.detector, () =>
                  [...players].some((audio) => !audio.paused),
                ),
              }
            : input,
        ...audioOf(),
      },
      // The agent runs in the extension host: the chat's own turn, its cards for every approval,
      // no background tasks and no autopilot from here.
      autopilot: false,
      tasks: false,
    })
    let on = false
    voice.subscribe(() => {
      const s = voice.getSnapshot()
      if (s.session.microphone !== 'off') on = true
      else if (on || s.closed) close(who)
    })
    return voice
  }

  /**
   * The element's `voice`: both modes while voice can run here; a button that says why not where the
   * person can do something about it; nothing at all where voice cannot be had.
   */
  const property = (): ElementVoice | undefined => {
    if (!info) return undefined
    if (!info.available) {
      const { reason } = info
      if (!reason) return undefined
      // The waveform button stays: a tap says why there is no voice here.
      return {
        turns: {
          showAutopilot: false,
          onSetUp: deps.onSettings,
          labels: { turns: { needsRecognition: reason, needsRecognitionHint: '' } },
        },
      }
    }
    const engines = {
      recognition: info.recognition ?? '',
      voice: info.speech ?? '',
      note: 'Each thing you say is sent to the provider as a recording, and each answer as text to be read. The microphone is on, and VS Code shows as using it, until you end the mode.',
    }
    return {
      turns: {
        create: turnsOf,
        engines,
        bargeIn: info.bargeIn,
        showAutopilot: false,
        onSettings: deps.onSettings,
      },
      conversation: {
        create: (_choice, chat) => talkOf(chat),
        ways: [
          {
            id: 'chain',
            title: `${engines.recognition} hears, ${engines.voice} reads`,
            note: engines.note,
          },
        ],
      },
    }
  }

  return {
    property,
    /** A message of the host's about voice; `false`: not one of these. */
    receive: (message: HostMessage): boolean => {
      switch (message.type) {
        case 'voice': {
          const { type: _type, ...next } = message
          if (JSON.stringify(next) === JSON.stringify(info)) return true
          info = next
          deps.onChange()
          return true
        }
        case 'voice-frame':
          if (!link.isMine(message)) return true
          onFrame(message.pcm)
          link.alive()
          return true
        case 'voice-position':
          if (!link.isMine(message)) return true
          for (const audio of players) {
            audio.position(message.clip, message.playedMs, message.queuedMs)
          }
          return true
        case 'voice-state':
          link.state(message)
          return true
        case 'voice-decided':
          deciding.get(message.id)?.resolve(message.choice)
          return true
        case 'transcript': {
          const waiting = hearing.get(message.id)
          if (!waiting) return true
          hearing.delete(message.id)
          if (message.text !== undefined) waiting.resolve(message.text)
          else waiting.reject(new Error(message.error ?? 'It could not be written down.'))
          return true
        }
        case 'speech': {
          const waiting = saying.get(message.id)
          if (!waiting) return false
          saying.delete(message.id)
          if (message.audio && message.mediaType) {
            waiting.resolve(new Blob([bytesOf(message.audio)], { type: message.mediaType }))
          } else waiting.reject(new Error(message.error ?? 'There is no audio.'))
          return true
        }
        default:
          return false
      }
    },
  }
}
