// A real chat (the controller over a real core with a scripted model) and what stands in for a
// voice around it: a microphone that records what is "said", sound that is made of the text, and
// a clock moved by hand.
import { defineTool, MemoryStore, type BrowserAgentConfig } from '@dudko.dev/agent-web'
import {
  createAgentController,
  type AgentControllerOptions,
  type AgentControllerSnapshot,
} from '../../dist/controller.js'
import {
  createVoiceChat,
  type QueueAudioLike,
  type VoiceChatController,
  type VoiceChatOptions,
  type VoiceFrame,
  type VoiceInput,
} from '../../dist/voice-session.js'
import type { Recording } from '../../dist/index.js'
import { scriptedModel, stageOf, type Reply } from './scripted-model.ts'
import { fakeClock, frames, settled } from './voice.ts'

export const turn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

export const until = async (check: () => boolean, what: string, ms = 20_000): Promise<void> => {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await turn()
  }
}

const anyObject = {
  [Symbol.for('vercel.ai.schema')]: true,
  jsonSchema: { type: 'object', properties: { text: { type: 'string' } } },
  validate: async (value: unknown) => ({ success: true, value }),
}

/** Tools that count their calls; `hold` keeps every call open until `release`. */
export const tools = () => {
  const ran: string[] = []
  let gate: Promise<void> | undefined
  let release = () => {}
  const tool = (name: string) =>
    defineTool({
      description: `The tool ${name}.`,
      inputSchema: anyObject as never,
      execute: async (input: { text?: string }) => {
        ran.push(`${name} ${input.text ?? ''}`)
        if (gate) await gate
        return 'ok'
      },
    })
  return {
    ran,
    all: { fs_write: tool('fs_write'), mail__send: tool('mail__send') },
    hold() {
      gate = new Promise<void>((resolve) => (release = resolve))
    },
    release() {
      gate = undefined
      release()
    },
  }
}

export const ANSWER = 'It is done. Anything else?'

/** The words a question whether they were for the assistant is about. */
export const judgedWords = (context: string): string =>
  JSON.parse(/The new words \(JSON\): (.*)$/m.exec(context)![1]) as string

/**
 * The goal says what the step does: "write" calls `fs_write`, "mail" `mail__send`, "choose" asks
 * the person; anything else only answers. `judge` answers whether words were for the assistant.
 */
export const scripted = (
  answer: (goal: string) => string = () => ANSWER,
  judge: (words: string) => string = () => 'addressed',
) =>
  scriptedModel((info): Reply => {
    if (info.system.startsWith('You answer one closed question'))
      return { text: judge(judgedWords(info.user)) }
    const goal = /GOAL:\s*([^\n]*)/i.exec(info.user)?.[1] ?? info.user
    switch (stageOf(info)) {
      case 'planner':
        return { text: JSON.stringify({ thought: 'Do it.', steps: [{ description: goal }] }) }
      case 'executor': {
        if (info.results.length) return { text: 'Step done.' }
        if (/\bwrite\b/.test(goal))
          return { toolCalls: [{ name: 'fs_write', args: { text: 'notes.md' } }] }
        if (/\bmail\b/.test(goal))
          return { toolCalls: [{ name: 'mail__send', args: { text: 'to Bob' } }] }
        if (/\bchoose\b/.test(goal))
          return {
            toolCalls: [
              {
                name: 'ask_user',
                args: {
                  question: 'Which city?',
                  options: [{ label: 'Paris' }, { label: 'London' }],
                  allowOther: false,
                },
              },
            ],
          }
        return { text: 'Step done.' }
      }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
      default:
        return { text: answer(goal) }
    }
  })

let uid = 0

export const chatOf = async (
  over: Partial<BrowserAgentConfig> = {},
  answer?: (g: string) => string,
  options?: AgentControllerOptions,
  judge?: (words: string) => string,
) => {
  const kit = tools()
  const { model, calls } = scripted(answer, judge)
  const memory = new MemoryStore()
  const sessionId = `voice-${process.pid}-${(uid += 1)}`
  const chat = createAgentController(
    { model, toolMode: 'native', tools: kit.all, memory, sessionId, ...over },
    options,
  )
  await until(() => chat.getSnapshot().isReady, 'the agent')
  const said = () => chat.getSnapshot().messages.map((m) => `${m.role}: ${m.content}`)
  const remembered = async () =>
    (await memory.load(sessionId)).map((m) => `${m.role}: ${m.content as string}`)
  return { chat, kit, calls, memory, sessionId, said, remembered }
}

/** A microphone: each recording holds what was `said` while it ran. */
export const fakeMic = () => {
  let onFrame: ((f: VoiceFrame) => void) | undefined
  let onError: ((err: unknown) => void) | undefined
  const running = new Set<{ words: string[] }>()
  const state = {
    starts: 0,
    stops: 0,
    refuse: undefined as unknown,
    /** What the transport gave for words while they are spoken. */
    partial: (_: string) => {},
  }
  const input: VoiceInput = {
    partials: (onWords) => {
      state.partial = onWords
    },
    detector: {
      start: (frame, error) => {
        if (state.refuse) throw state.refuse
        state.starts++
        onFrame = frame
        onError = error
      },
      stop: () => {
        state.stops++
        onFrame = undefined
      },
    },
    record: async (): Promise<Recording> => {
      const mine = { words: [] as string[] }
      running.add(mine)
      return {
        startedAt: 0,
        ended: Promise.resolve(),
        cancel: () => void running.delete(mine),
        stop: async () => {
          running.delete(mine)
          const blob = new Blob([mine.words.join(' ') || '~'])
          return { blob, mediaType: 'audio/webm', durationMs: 1 }
        },
      }
    },
  }
  return {
    input,
    state,
    listening: () => onFrame !== undefined,
    frame: (f: VoiceFrame) => onFrame?.(f),
    fail: (err: unknown) => onError!(err),
    say: (words: string) => running.forEach((r) => r.words.push(words)),
    recording: () => running.size,
  }
}

/** One audio element; it plays a sentence to its end by itself unless `manual`. */
export const player = () => {
  const state = { manual: false, playing: false }
  const element: QueueAudioLike & { play(): Promise<void> } = {
    paused: true,
    currentTime: 0,
    duration: 10,
    onended: null,
    onerror: null,
    src: '',
    play: async () => {
      element.paused = false
      state.playing = true
      if (!state.manual) setImmediate(() => end())
    },
    pause: () => {
      element.paused = true
      state.playing = false
    },
  }
  const end = () => {
    if (!state.playing) return
    state.playing = false
    element.onended?.()
  }
  return { element, state, end }
}

type Over = Omit<Partial<VoiceChatOptions>, 'chat' | 'transport'> & {
  /** A second microphone, of somebody else in a call. */
  call?: true
}

/** A conversation by the chain over `chat`. */
export const chained = (chat: VoiceChatOptions['chat'], { call, ...over }: Over = {}) => {
  const clock = fakeClock()
  const mic = fakeMic()
  const other = fakeMic()
  const audio = player()
  /** Sentences whose sound cannot be made; a transcription that waits. */
  const broken: { matches?: RegExp; wait?: Promise<void> } = {}
  /** Every sentence that was made into sound. */
  const spoken: string[] = []
  const transport: VoiceChatOptions['transport'] = {
    kind: 'chain',
    inputs: call
      ? [
          { ...mic.input, source: 'owner' },
          { ...other.input, source: 'other' },
        ]
      : mic.input,
    transcribe: async (recorded) => {
      await broken.wait
      const text = await recorded.blob.text()
      return text === '~' ? '' : text
    },
    synthesize: async (text) => {
      if (broken.matches?.test(text)) throw new Error('no voice')
      spoken.push(text)
      return new Blob([text])
    },
    createAudio: () => audio.element,
    objectUrl: { create: () => 'blob:x', revoke: () => {} },
    // Barge-in from the first word; the guard of the opening has its own tests.
    openingGuardMs: 0,
  }
  const voice = createVoiceChat({
    chat,
    transport,
    now: clock.now,
    setTimer: clock.setTimer,
    approvals: {
      read: async ({ reply }) =>
        /\byes\b/i.test(reply) ? 'allow' : /\bno\b/i.test(reply) ? 'deny' : 'unclear',
    },
    // One run at a time; the tests of the background tasks ask for them.
    tasks: false,
    // Most tests of what waits are of the announcing mode; the default has its own.
    announce: true,
    ...over,
  })
  const feed = async (speech: boolean, ms: number) => {
    for (const f of frames(speech, ms)) {
      await clock.advance(f.ms)
      mic.frame(f)
      other.frame({ ...f, speech: false })
    }
    await settled()
  }
  return {
    voice,
    clock,
    mic,
    other,
    audio,
    spoken,
    broken,
    transport,
    feed,
    /** The other one in the call says `words`. */
    async otherSays(words: string) {
      for (const speech of [true, false])
        for (const f of frames(speech, speech ? 600 : 800)) {
          await clock.advance(f.ms)
          other.frame(f)
          mic.frame({ ...f, speech: false })
          if (speech) other.say(words)
        }
      await settled()
    },
    /** Somebody says `words`, and falls silent. */
    async say(words: string) {
      await feed(true, 200)
      mic.say(words)
      await feed(true, 400)
      await feed(false, 800)
    },
    /** `ms` in which the microphone hears nothing, and what is due right away. */
    async tick(ms = 0) {
      await feed(false, ms)
      for (let i = 0; i < 5; i++) await turn()
      await clock.advance(0)
    },
    snapshot: () => voice.getSnapshot(),
  }
}

/** A chat that only notes what it is asked, its snapshot set by the test. */
export const fakeChat = (over: Partial<AgentControllerSnapshot> = {}) => {
  const calls: string[] = []
  const listeners = new Set<() => void>()
  let snapshot = {
    sessionId: 'fake',
    messages: [],
    pendingApprovals: [],
    pendingQuestions: [],
    subagents: [],
    isRunning: false,
    isReady: true,
    approvalMode: 'autopilot',
    ...over,
  } as unknown as AgentControllerSnapshot
  const note =
    (what: string) =>
    (...args: unknown[]): any => {
      calls.push([what, ...args.filter((a) => typeof a === 'string')].join(' '))
      return true
    }
  const chat: VoiceChatController = {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    run: async (goal) => void note('run')(goal),
    stop: note('stop'),
    send: note('send'),
    sendRemote: note('sendRemote'),
    stopRemote: note('stopRemote'),
    approve: note('approve'),
    deny: note('deny'),
    answerQuestion: note('answerQuestion'),
    record: note('record'),
    showSpoken: note('showSpoken'),
    askAboutWrites: () => () => {},
    decide: async () => 'addressed',
    agent: {} as VoiceChatController['agent'],
    disposed: false,
  }
  return {
    chat,
    calls,
    set(next: Partial<AgentControllerSnapshot>) {
      snapshot = { ...snapshot, ...next }
      for (const listener of [...listeners]) listener()
    },
  }
}
