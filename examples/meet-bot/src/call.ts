import type { TaskDispatcherEvent } from '@dudko.dev/agent'
import {
  createGeminiLiveTransport,
  createVoiceSession,
  type GeminiLiveAudio,
  type GeminiLiveFunction,
  type VoiceSession,
  type VoiceTransport,
} from '@dudko.dev/agent-web-ui/voice-session'
import { createAddress } from './address.ts'
import type { Config } from './config.ts'
import type { Meeting } from './meet-url.ts'
import { openMeetPage, type MeetPage, type MeetPageOptions } from './page/meet.ts'
import type { PageState } from './page/state.ts'
import { createPause } from './pause.ts'
import { instructionsFor, liveParameters, type Sender } from './prompt.ts'
import { openTasks, type AgentSeams, type CallTasks } from './tasks.ts'
import { onlyWhenAddressed } from './voice/addressed.ts'
import { createCallAudio } from './voice/audio.ts'
import { fill, speakable, wordsFor } from './words.ts'

/**
 * One call, from its link to its end: its own browser, voice, tasks and transcript. Whatever goes
 * wrong in it ends it and nothing else; `done` never rejects.
 */

export type CallState = 'opening' | 'asking' | 'waiting' | 'in-call' | 'ended'

/** Why a call ended, and what can be done about it. */
export const END_REASONS = {
  left: 'It was told to leave.',
  silence: 'Nobody spoke for a long time, and nothing was being worked on.',
  'max-duration': 'The longest time for a call was reached.',
  refused: 'Somebody in the call turned it down, or nobody answered.',
  'not-admitted':
    'Nobody let it in in time. Its request may have been in the second list of requests, for guests Meet doubts: only the host sees it, and it is turned down by default.',
  'needs-account':
    'This meeting takes no guests. Its host can allow people to ask to join (host controls); this version of the bot has no Google account of its own.',
  blocked: 'Meet does not let this browser ask to join. The bot does not work around that.',
  'no-meeting': 'There is no such meeting.',
  removed: 'It was removed from the call, or the call ended.',
  'unknown-page': 'Meet showed a page this version does not know.',
  crashed: 'Its browser stopped working.',
  'voice-failed': 'The voice provider could not be reached, or refused.',
  'tools-failed': 'The tools could not be connected.',
  shutdown: 'The server was stopped.',
} as const
export type EndReason = keyof typeof END_REASONS

export interface TranscriptLine {
  at: number
  who: 'call' | 'bot'
  text: string
}

export interface CallSummary {
  id: string
  owner: string
  name: string
  state: CallState
  since: number
  reason?: EndReason
}

export interface CallView extends CallSummary {
  meeting: string
  hint?: string
  tasks: { id: string; title: string; state: string; summary: string }[]
  /** Only when the server keeps it. */
  transcript?: TranscriptLine[]
}

export interface Call {
  readonly id: string
  readonly owner: string
  readonly meeting: Meeting
  readonly ended: boolean
  summary(): CallSummary
  view(): CallView
  leave(reason?: EndReason): void
  /** False when there is no such task, or it is over. */
  stopTask(id: string): boolean
  readonly done: Promise<void>
}

export interface VoiceContext {
  audio: GeminiLiveAudio
  instructions: string
  functions: GeminiLiveFunction[]
  config: Config
}

/** What a host of its own, and a test, may put in. */
export interface CallSeams extends AgentSeams {
  /** The voice (default: Gemini Live). It must release nothing before `respond`: see its rule. */
  createTransport?: (context: VoiceContext) => VoiceTransport
  page?: (callId: string) => Pick<MeetPageOptions, 'prepare' | 'headless' | 'sandbox'>
  pollMs?: number
}

export interface CallOptions extends CallSeams {
  id: string
  owner: string
  meeting: Meeting
  name: string
  /** The name is the config's, so its other spellings count. */
  ownName: boolean
  sender?: Sender
  config: Config
  /** For the log: never holds a link, a name or a word of the call. */
  log: (line: string) => void
}

const WAITING_HINT =
  'Asked to join. Somebody in the call has to admit it. If they see no request: the host should look at the second list of requests in the people panel, which is turned down by default.'

const MAX_LINES = 5000

export const geminiLive = ({
  audio,
  instructions,
  functions,
  config,
}: VoiceContext): VoiceTransport =>
  createGeminiLiveTransport({
    credentials: async () => ({ apiKey: config.voiceKey }),
    lang: config.lang,
    ...(config.voice.model && { model: config.voice.model }),
    ...(config.voice.voice && { voice: config.voice.voice }),
    instructions,
    functions,
    // Several people speak in it: no word of theirs approves anything.
    source: 'other',
    createAudio: () => audio,
  })

export const startCall = (options: CallOptions): Call => {
  const { id, owner, meeting, name, config, log, pollMs = 1000 } = options
  const words = wordsFor(config.lang, config.words)
  let state: CallState = 'opening'
  let since = Date.now()
  let reason: EndReason | undefined
  let meet: MeetPage | undefined
  let tasks: CallTasks | undefined
  let session: VoiceSession | undefined
  const transcript: TranscriptLine[] = []
  const stop = Promise.withResolvers<void>()

  const enter = (next: CallState): void => {
    if (state === next || state === 'ended') return
    state = next
    since = Date.now()
    log(`call ${id}: ${next}`)
  }
  const finish = (why: EndReason): void => {
    if (reason) return
    reason = why
    stop.resolve()
  }
  /** Undefined when the call ended meanwhile. */
  const orEnd = async <T>(work: Promise<T>): Promise<T | undefined> => {
    work.catch(() => {})
    const result = await Promise.race([work, stop.promise.then(() => undefined)])
    return reason ? undefined : result
  }
  const pause = (ms: number): Promise<void | undefined> =>
    orEnd(new Promise<void>((resolve) => setTimeout(resolve, ms)))

  /** What the page shows; a page that does not answer is a dead one. */
  const look = async (page: MeetPage): Promise<PageState | undefined> => {
    const late = new Promise<'late'>((resolve) => setTimeout(resolve, 15_000, 'late').unref())
    const seen = await orEnd(Promise.race([page.state(), late]).catch(() => 'late' as const))
    if (seen !== 'late') return seen
    finish('crashed')
    return undefined
  }

  const join = async (page: MeetPage): Promise<boolean> => {
    const until = Date.now() + config.waitMinutes * 60_000
    let asked = false
    let known = false
    while (!reason) {
      const seen = await look(page)
      if (seen === undefined) return false
      if (seen !== 'unknown') known = true
      if (seen === 'in-call') return true
      if (seen === 'lobby' && !asked) {
        enter('asking')
        asked = (await orEnd(page.ask(`${name} (AI assistant)`))) ?? false
        if (!asked) finish('blocked')
        continue
      }
      if (seen === 'waiting') enter('waiting')
      else if (seen === 'ended') finish('removed')
      else if (seen !== 'lobby' && seen !== 'unknown') finish(seen)
      if (Date.now() > until) finish(known ? 'not-admitted' : 'unknown-page')
      await pause(pollMs)
    }
    return false
  }

  const talk = async (page: MeetPage, sound: ReturnType<typeof createCallAudio>): Promise<void> => {
    const now = (): number => performance.now()
    const address = createAddress({
      names: [name, ...(options.ownName ? config.alsoHeardAs : [])],
      exchangeMs: config.exchangeSeconds * 1000,
    })
    // Its greeting is no question to anyone.
    let greeting = true
    const say = (text: string) => (session as VoiceSession).say(text)
    const waits = createPause({ say, waitMs: config.pauseSeconds * 1000 })

    try {
      tasks = await openTasks(
        config,
        async (tool, input, signal) => {
          const what = speakable(
            `${tool.replace(/_+/g, ' ')} ${JSON.stringify(input ?? {}).replace(/["{}[\]\\]+/g, ' ')}`,
            300,
          )
          const go = await waits.ask(fill(words.announce, { action: what.text }), signal)
          if (!go && !reason) void say(words.cancelled)
          return go
        },
        options,
      )
    } catch {
      finish('tools-failed')
    }
    if (reason) return

    const calls = new Map<string, AbortController>()
    const functions = (tasks?.dispatcher.tools ?? []).map(({ name, description, parameters }) => ({
      name,
      description,
      parameters: liveParameters(parameters),
    }))
    const transport = (options.createTransport ?? geminiLive)({
      audio: sound.audio,
      instructions: instructionsFor({ name, sender: options.sender, tasks }),
      functions,
      config,
    })
    const note = (who: TranscriptLine['who'], text: string): void => {
      if (!config.transcript || !text) return
      transcript.push({ at: Date.now(), who, text })
      if (transcript.length > MAX_LINES) transcript.shift()
    }

    const gated = onlyWhenAddressed(transport, address, { now, opens: () => !greeting })
    session = createVoiceSession({
      transport: {
        ...gated,
        open: (handlers, context) =>
          gated.open(
            {
              ...handlers,
              onUtteranceStart(utterance) {
                waits.began(utterance.id)
                handlers.onUtteranceStart(utterance)
              },
              onTranscript(utterance, text, more) {
                waits.heard(utterance, text, more?.incomplete ?? false)
                handlers.onTranscript(utterance, text, more)
              },
              onReconnecting(on) {
                if (on) waits.deaf()
                handlers.onReconnecting(on)
              },
            },
            context,
          ),
      },
      silenceTimeoutMs: config.silenceMinutes * 60_000,
      maxDurationMs: config.maxMinutes * 60_000,
      onEvent(event) {
        if (event.type === 'user') note('call', event.text)
        else if (event.type === 'agent') note('bot', event.spoken)
        else if (event.type === 'closing') event.say(words.goodbye)
        else if (event.type === 'function-call-cancelled') calls.get(event.id)?.abort()
        else if (event.type === 'function-call') {
          const { id: callId, name: fn, arguments: args } = event
          const answer = (output: unknown) => session?.sendFunctionResult(callId, output)
          // Looking is free; whatever starts, steers or stops was asked for just now, or not at all.
          const looks = fn === 'task_status' || fn === 'task_result'
          if (!tasks || (!looks && !address.mayAct(now()))) {
            answer({ ok: false, error: 'not-asked', message: 'Nobody in the call asked for this.' })
            return
          }
          const abort = new AbortController()
          calls.set(callId, abort)
          void tasks.dispatcher.execute(fn, args, { signal: abort.signal }).then((output) => {
            calls.delete(callId)
            answer(output)
          })
        } else if (event.type === 'ended') {
          waits.close()
          finish(
            event.reason === 'silence' || event.reason === 'max-duration'
              ? event.reason
              : 'voice-failed',
          )
        }
      },
    })
    const speech = session
    tasks?.board.subscribe(() => {
      speech.setWorking(
        tasks!.board.list().some((t) => !['done', 'failed', 'stopped'].includes(t.state)),
      )
    })
    tasks?.dispatcher.subscribe((event) => {
      const text = report(event)
      if (text) void say(text).then(({ spoken }) => note('bot', spoken))
    })
    await orEnd(speech.start())
    if (reason) return
    const hello = await orEnd(say(fill(words.hello, { name })))
    if (hello) note('bot', hello.spoken)
    greeting = false

    let odd = 0
    while (!reason) {
      const seen = await look(page)
      if (seen === undefined) return
      odd = seen === 'in-call' ? 0 : odd + 1
      // Meet shows other things for a moment (a reconnection); twice is not a moment.
      if (seen === 'ended' || odd > 10) finish('removed')
      await pause(pollMs * 2)
    }
  }

  /** The outcome in words of the server's own: a failure is never told as a success. */
  const report = (event: TaskDispatcherEvent): string | undefined => {
    const title = speakable(event.task.title, 120).text
    if (event.reason === 'failed') return fill(words.failed, { title })
    if (event.reason === 'stopped') return event.asked ? undefined : fill(words.stopped, { title })
    if (event.reason !== 'finished') return undefined
    const { text, cut } = speakable(tasks?.board.outcome(event.id)?.result?.text ?? '', 600)
    const result = cut ? `${text} ${words.more}` : text
    return fill(event.task.trouble || !text ? words.partly : words.done, { title, result })
  }

  const run = async (): Promise<void> => {
    const sound = createCallAudio((pcm) => void meet?.speak(pcm).catch(() => {}))
    // A page that opens after the call was ended is closed by the same line as any other.
    meet = await openMeetPage(meeting, {
      ...options.page?.(id),
      label: name,
      onHeard: (track, pcm) => sound.heard(track, pcm),
    })
    meet.onGone(() => finish('crashed'))
    if (!(await join(meet))) return
    enter('in-call')
    await talk(meet, sound)
  }

  const done = (async () => {
    try {
      await run()
    } catch {
      // Its text may hold the link.
      finish(session ? 'voice-failed' : 'crashed')
    }
    finish('left')
    session?.dispose()
    await tasks?.close().catch(() => {})
    if ((state as CallState) === 'in-call') await meet?.leave().catch(() => {})
    await meet?.close().catch(() => {})
    enter('ended')
    log(`call ${id}: ${reason}`)
  })()

  const summary = (): CallSummary => ({ id, owner, name, state, since, ...(reason && { reason }) })
  return {
    id,
    owner,
    meeting,
    get ended() {
      return state === 'ended'
    },
    summary,
    view: () => ({
      ...summary(),
      meeting: meeting.code,
      ...(reason
        ? { hint: END_REASONS[reason] }
        : state === 'waiting'
          ? { hint: WAITING_HINT }
          : {}),
      tasks: (tasks?.board.list() ?? []).map((t) => ({
        id: t.id,
        title: t.title,
        state: t.state,
        summary: t.summary,
      })),
      ...(config.transcript && { transcript: [...transcript] }),
    }),
    leave: (why = 'left') => finish(why),
    stopTask: (task) => tasks?.board.stop(task) ?? false,
    done,
  }
}
