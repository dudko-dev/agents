// A chat whose tasks do what their first line says, each tool call held or let go by name, and a
// Gemini Live conversation over it with the background tasks on, as they are by default.
import { defineTool, MemoryStore, type BrowserAgentConfig } from '@dudko.dev/agent-web'
import { createAgentController } from '../../dist/controller.js'
import {
  createVoiceChat,
  type GeminiLiveTransportOptions,
  type VoiceChatOptions,
} from '../../dist/voice-session.js'
import { fakeLive } from './gemini-live.ts'
import { scriptedModel, stageOf, type CallInfo, type Reply } from './scripted-model.ts'
import { fakeClock, settled } from './voice.ts'
import { judgedWords, turn, until } from './voice-chat.ts'

export const anyObject = {
  [Symbol.for('vercel.ai.schema')]: true,
  jsonSchema: { type: 'object', properties: { text: { type: 'string' } } },
  validate: async (value: unknown) => ({ success: true, value }),
}

/** The first line of what a run was asked. */
export const goalLine = (info: CallInfo) => /GOAL:\s*([^\n]*)/i.exec(info.user)?.[1] ?? info.user
/** The part of it that is this task's, as the model noted it; else all of the first line. */
export const partLine = (info: CallInfo) =>
  /as the voice assistant noted it[^\n]*\n\| ([^\n]*)/.exec(info.user)?.[1] ?? goalLine(info)
/** The question whether words were for the assistant. */
export const isJudge = (info: CallInfo) => info.system.startsWith('You answer one closed question')
/** The question whether a task that ended did what was asked. */
export const isCheck = (info: CallInfo) => info.system.includes('A background task has ended')
/** The chain's model asked to put news into words. */
export const isTell = (info: CallInfo) =>
  info.system.includes('a note of the app about work of yours')
/** Tells of the tasks a note names, in the app's own English. */
export const tellsOf = (info: CallInfo): Reply => ({
  text: [
    ...info.user.matchAll(
      /^\| [^:\n]+: (.*) \((done|failed|stopped|unfinished)(, not everything worked)?\)$/gm,
    ),
  ]
    .map(([, title, state, trouble]) =>
      state === 'done'
        ? trouble
          ? `"${title}" has finished, but not everything in it worked.`
          : `"${title}" is finished.`
        : state === 'failed'
          ? `"${title}" has failed.`
          : state === 'stopped'
            ? `"${title}" was stopped.`
            : `"${title}" is not done.`,
    )
    .join(' '),
})
/** A call of the chain's fast model, not of a task. */
export const isTalk = (info: CallInfo) => info.system.includes('You talk with the person')

let uid = 0

/**
 * "write X" calls `fs_write`, "mail X" `mail__send`, "look X" the read-only `look`, "choose" asks
 * the person ("choose twice" two times), "dark" `set_app_setting`; "fail" fails. A call for
 * "contracts" fails, and the answer says that they are sent.
 */
export const taskChat = async (
  talk: (info: CallInfo) => Reply = () => ({ text: 'Fine.' }),
  over: Partial<BrowserAgentConfig> = {},
  /** Whether words were for the assistant, as the chain asks it. */
  judge: (words: string) => string = () => 'addressed',
  /** What is answered when asked whether a task did what was asked. */
  done: (info: CallInfo) => string = () => 'done',
) => {
  const ran: string[] = []
  const gates = new Map<string, { wait: Promise<void>; open: () => void }>()
  const tool = (name: string, readOnly = false) =>
    defineTool({
      description: `The tool ${name}.`,
      inputSchema: anyObject as never,
      readOnly,
      execute: async (input: { text?: string }) => {
        ran.push(`${name} ${input.text}`)
        await gates.get(input.text ?? '')?.wait
        if (input.text === 'contracts') throw new Error('no connection')
        return 'ok'
      },
    })
  const { model, calls } = scriptedModel((info): Reply => {
    if (isCheck(info)) return { text: done(info) }
    if (isJudge(info)) return { text: judge(judgedWords(info.user)) }
    if (isTalk(info)) return talk(info)
    const goal = partLine(info)
    switch (stageOf(info)) {
      case 'planner':
        if (/\bfail\b/.test(goal)) throw new Error('the model broke')
        return { text: JSON.stringify({ thought: 'Do it.', steps: [{ description: goal }] }) }
      case 'executor': {
        if (info.results.length >= (/\btwice\b/.test(goal) ? 2 : 1)) return { text: 'Step done.' }
        const [, verb, word] = /\b(write|mail|look)\s+(\w+)/.exec(goal) ?? []
        // "mail it" takes the address, or the file, that it was given somewhere.
        const text = (word === 'it' && /[\w.]+@[\w.]*\w|\w+\.md\b/.exec(info.user)?.[0]) || word
        if (verb) {
          const name = { write: 'fs_write', mail: 'mail__send', look: 'look' }[verb]!
          return { toolCalls: [{ name, args: { text } }] }
        }
        if (/\bdark\b/.test(goal))
          return {
            toolCalls: [{ name: 'set_app_setting', args: { setting: 'theme', value: 'dark' } }],
          }
        if (/\bchoose\b/.test(goal))
          return {
            toolCalls: [
              {
                name: 'ask_user',
                args: {
                  question: 'Which city?',
                  // "choose a word": the words that would stop or take back something elsewhere.
                  options: (/a word/.test(goal)
                    ? ['Leave it', 'Stop', 'Keep it']
                    : ['Paris', 'London']
                  ).map((label) => ({ label })),
                  allowOther: /\bfreely\b/.test(goal),
                },
              },
            ],
          }
        return { text: 'Step done.' }
      }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
      default:
        return { text: /contracts/.test(goal) ? 'The contracts are sent.' : `All about ${goal}.` }
    }
  })
  const memory = new MemoryStore()
  const sessionId = `tasks-${process.pid}-${(uid += 1)}`
  const chat = createAgentController({
    model,
    toolMode: 'native',
    tools: {
      fs_write: tool('fs_write'),
      mail__send: tool('mail__send'),
      look: tool('look', true),
    },
    memory,
    sessionId,
    ...over,
  })
  await until(() => chat.getSnapshot().isReady, 'the agent')
  return {
    chat,
    ran,
    calls,
    memory,
    sessionId,
    said: () => chat.getSnapshot().messages.map((m) => `${m.role}: ${m.content}`),
    remembered: async (of = sessionId) =>
      (await memory.load(of)).map((m) => `${m.role}: ${m.content as string}`),
    /** The calls of the tools with this text wait until it is let go. */
    hold(text: string) {
      let open = () => {}
      const wait = new Promise<void>((resolve) => (open = resolve))
      gates.set(text, { wait, open })
    },
    release: (text: string) => gates.get(text)?.open(),
    /** What the tasks were asked, in the order they were planned. */
    goals: () =>
      calls
        .filter((c) => !isJudge(c) && !isTalk(c) && stageOf(c) === 'planner')
        .map((c) => c.user as string),
  }
}
export type TaskChat = Awaited<ReturnType<typeof taskChat>>

/** A Gemini Live conversation over `c`. */
export const liveTasks = async (
  c: TaskChat,
  over: Omit<Partial<VoiceChatOptions>, 'chat' | 'transport'> = {},
  transport: Partial<GeminiLiveTransportOptions> = {},
) => {
  const clock = fakeClock()
  const live = fakeLive(clock)
  const synthesized: string[] = []
  let mute = 0
  const voice = createVoiceChat({
    chat: c.chat,
    transport: {
      kind: 'gemini-live',
      credentials: async () => ({ apiKey: 'the-key' }),
      lang: 'en-US',
      WebSocket: live.WebSocket,
      createAudio: live.createAudio,
      openingGuardMs: 0,
      synthesize: async (text) => {
        if (mute-- > 0) throw new Error('no voice')
        synthesized.push(text)
        return new Blob([text.slice(0, 20)])
      },
      ...transport,
    },
    now: clock.now,
    setTimer: clock.setTimer,
    approvals: {
      read: async ({ reply }) =>
        /\byes\b/i.test(reply) ? 'allow' : /\bno\b/i.test(reply) ? 'deny' : 'unclear',
    },
    // Most tests of what waits are of the announcing mode; the default has its own.
    announce: true,
    ...over,
  })
  let sockets = 0
  let newsHeard = 0
  const socket = () => live.sockets.at(-1)!
  /** The news the model was given to tell of, oldest first. */
  const news = (): string[] =>
    live.sockets
      .flatMap((s) => s.messages)
      .map((m) => m.realtimeInput?.text)
      .filter((text) => typeof text === 'string' && text.startsWith('(From the app'))
  const flush = async (ms = 0) => {
    // The microphone hears the quiet too: the server dates speech by the sound it was sent.
    await live.hear(ms)
    for (let i = 0; i < 8; i++) await turn()
    await settled()
  }
  const h = {
    voice,
    clock,
    live,
    /** The next `times` texts of the app's own are not said: its voice fails. */
    mute: (times: number) => void (mute = times),
    /** What the app itself said aloud. */
    synthesized,
    socket,
    flush,
    async start() {
      await voice.start()
      socket().say({
        sessionResumptionUpdate: { newHandle: `h${(sockets += 1)}`, resumable: true },
      })
      await live.hear(1000)
    },
    /** The person begins to speak. */
    async begins() {
      socket().start(socket().audioMs)
      await live.hear(400)
    },
    async ends(text: string) {
      socket().end(text)
      await flush(400)
    },
    async says(text: string) {
      await h.begins()
      await h.ends(text)
    },
    /** The model calls a function; its result. */
    async call(id: string, name: string, args: object = {}): Promise<any> {
      socket().call(id, name, args)
      socket().done()
      await flush()
      const result = () =>
        live.sockets
          .flatMap((s) => s.messages)
          .flatMap((m) => m.toolResponse?.functionResponses ?? [])
          .find((r: any) => r.id === id)
      await h.until(() => result() !== undefined, `the result of ${name}`)
      return result().response
    },
    /** The model answers aloud, heard to the end; its words are over. */
    async answers(text: string) {
      socket().speak(text, 300)
      socket().done()
      await flush(3000)
    },
    news,
    /** Waits for news, and has the model say `said` of it; gives the news. */
    async tells(said = 'It is done.'): Promise<string> {
      await h.until(() => news().length > newsHeard, 'news for the model')
      const note = news()[newsHeard++]
      await h.answers(said)
      return note
    },
    /** Waits for news, and the model says nothing of it. */
    async ignores(): Promise<string> {
      await h.until(() => news().length > newsHeard, 'news for the model')
      const note = news()[newsHeard++]
      socket().done()
      await flush()
      return note
    },
    /** A question for approval was read out, and what is said now is a reply. */
    async asked(what: string) {
      await h.until(() => !!voice.getSnapshot().session.approval?.waiting, what)
      await h.quiet(1500)
    },
    task: (title: string) => voice.getSnapshot().tasks.find((t) => t.title === title),
    /** Quiet for `ms`, a little at a time. */
    async quiet(ms: number) {
      for (let t = 0; t < ms; t += 200) await flush(200)
    },
    async until(check: () => boolean, what: string) {
      for (let i = 0; i < 300 && !check(); i++) await flush(50)
      if (!check()) throw new Error(`timed out waiting for ${what}`)
    },
  }
  await h.start()
  return h
}
