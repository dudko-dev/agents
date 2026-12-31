// A conversation by voice in the chat (Settings → Voice → Conversation): the library's controller
// and screen, joined to the shown chat. Its own chunk, loaded before the button is offered, so
// that the start - and the microphone - happens inside the person's tap. It draws nothing of the
// chat itself: what `<AgentChat voice>` takes is handed up (`onVoice`).
import type { ToolApprovalMode } from '@dudko.dev/agent-web'
import type { AgentController } from '@dudko.dev/agent-web-ui/controller'
import {
  cleanAssistantName,
  createVoiceChat,
  voiceProblemOf,
  voiceViewStateOf,
  type VoiceChat,
  type VoiceChatTask,
  type VoiceViewState,
} from '@dudko.dev/agent-web-ui/voice-session'
import {
  speechSynthesisSupported,
  type AgentChatVoice,
  type AgentLabelsOverride,
} from '@dudko.dev/agent-web-react'
import {
  SettledButton,
  useVoiceChat,
  type VoiceStartChoice,
} from '@dudko.dev/agent-web-react/voice'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useI18n } from '../i18n/react.tsx'
import { useHasServers, useMcp } from '../mcp/use-mcp.ts'
import type { TaskRuns } from '../agent/runs.ts'
import { PROVIDERS } from '../providers/registry.ts'
import type { ProviderId } from '../providers/types.ts'
import { isFrozen, onFreeze } from '../state/other-tabs.ts'
import { voiceTaskBoard, voiceTasksGo } from '../state/voice-tasks.ts'
import { registerWork, until } from '../state/work.ts'
import { holdAsAnswer } from '../switch/locks.ts'
import { Dialog } from '../ui/Dialog.tsx'
import type { TalkSettings } from '../ui/settings/ConversationBlock.tsx'
import {
  autopilotFor,
  carries,
  failureOf,
  needsNetwork,
  notAgreed,
  priceOf,
  replyReaderOf,
  soundTo,
  warnsAutopilot,
  AUTOPILOT_WARNING,
  wayOf,
  waysFor,
  type VoiceWay,
} from './logic.ts'
import { chatOf, transportOf } from './session.ts'
import {
  priceText,
  readSentence,
  soundSentence,
  stopWord,
  voiceWordsOf,
  wayTitle,
} from './words.ts'

const NO_TASKS: readonly VoiceChatTask[] = []
const IDLE: VoiceViewState = {
  status: 'idle',
  working: false,
  microphone: 'off',
  reconnecting: false,
  hearing: false,
  approval: undefined,
  closing: undefined,
  error: undefined,
  elapsedSeconds: 0,
  heard: '',
  said: '',
  level: 0,
  autopilot: false,
}

/** Whether two states draw the same: the level goes past React (`levels`). */
const same = (a: VoiceViewState, b: VoiceViewState): boolean => {
  const keys = Object.keys(b) as (keyof VoiceViewState)[]
  return (
    Object.keys(a).length === keys.length &&
    keys.every((k) =>
      k === 'approval' || k === 'overheard'
        ? JSON.stringify(a[k]) === JSON.stringify(b[k])
        : a[k] === b[k],
    )
  )
}

export interface ConversationProps {
  /** The chat's controller, and the run a typed message goes. */
  controller: AgentController
  run: AgentController['run']
  /** Where the runs of background tasks are told, as the chat's own are. */
  taskRuns: TaskRuns
  talk: TalkSettings
  /** The chat's approval mode now. */
  mode: ToolApprovalMode
  /** The app's words for the chat components. */
  labels: AgentLabelsOverride
  /** Questions and forms waiting: the voice screen gives way to the chat. */
  questions: number
  /** Nothing new may be started (no agent yet, or this window only stays to save). */
  disabled: boolean
  /** Another screen lies over the chat: the conversation ends, its indicator would be hidden. */
  covered: boolean
  /** The app was opened on `/app/voice`: the start dialog is offered, once. */
  offer: boolean
  onOffered: () => void
  /** Offered and no way can work: the setting says what to connect. */
  onNoWay: () => void
  onVoice: (voice: AgentChatVoice | undefined) => void
  /** A conversation holds the microphone. */
  onActive: (active: boolean) => void
}

/** What a conversation that was begun is retried with. */
interface Begun {
  way: VoiceWay
  autopilot: boolean
}

export const Conversation = memo(function Conversation({
  controller,
  run,
  taskRuns,
  talk,
  mode,
  labels,
  questions,
  disabled,
  covered,
  offer,
  onOffered,
  onNoWay,
  onVoice,
  onActive,
}: ConversationProps) {
  const { t, locale } = useI18n()
  const [view, setView] = useState<VoiceViewState>(IDLE)
  /** A request was left to the screen (a skill, no clear answer): only the chat has its card. */
  const [leftToChat, setLeftToChat] = useState(false)
  /** The sound goes to someone the person has not agreed to yet: asked first. */
  const [asking, setAsking] = useState<Begun & { warned: boolean; providers: ProviderId[] }>()
  /** A call for speech that failed, said in the app's words. */
  const [problem, setProblem] = useState<string>()
  /** What goes on in the background, of whichever chat: also after the conversation. */
  const [tasks, setTasks] = useState(NO_TASKS)
  const current = useRef<VoiceChat>(undefined)
  const begun = useRef<Begun>(undefined)
  const modeRef = useRef(mode)
  modeRef.current = mode
  // A tool of one of the person's servers is named aloud by its title.
  const { state: mcp } = useMcp(useHasServers())
  const mcpRef = useRef(mcp)
  mcpRef.current = mcp
  const meters = useRef(new Set<(level: number) => void>())
  const levels = useCallback((listener: (level: number) => void) => {
    meters.current.add(listener)
    return () => void meters.current.delete(listener)
  }, [])

  const ways = waysFor({
    googleKey: talk.googleKey,
    chain: talk.chain,
    canSpeak: speechSynthesisSupported(),
  })
  const way = wayOf(talk.way, ways)
  const warn = warnsAutopilot({ setting: talk.autopilot, mode, seen: talk.autopilotSeen })

  /** What the screen is drawn from, as the conversation stands. */
  const show = useCallback(
    (voice: VoiceChat) => {
      const s = voice.getSnapshot()
      for (const listener of meters.current) listener(s.level)
      const state = voiceViewStateOf(s.session, {
        elapsedSeconds: s.seconds,
        heard: s.heard,
        said: s.saying,
        level: 0,
        autopilot: s.autopilot && carries(modeRef.current),
        ...(s.assistantName ? { assistantName: s.assistantName } : {}),
        ...(s.overheard ? { overheard: s.overheard } : {}),
      })
      let next: VoiceViewState = state
      // The request in hand: said in words on its card, also while it is only announced.
      const request = s.approval
      const call =
        request && controller.getSnapshot().pendingApprovals.find((a) => a.id === request.id)
      if (request && call) {
        // All of it, on the card: aloud it is said short.
        const words = voiceWordsOf(t).describe(call, { full: true })
        const detail = words.charAt(0).toLocaleUpperCase(locale) + words.slice(1)
        if (state.approval) next = { ...state, approval: { ...state.approval, detail } }
        else if (request.stage !== 'asking') {
          const stop = stopWord(t)
          next = {
            ...state,
            approval: {
              id: request.id,
              question: detail,
              attempt: 0,
              strict: 'off',
              waiting: false,
              title: t('talk.autoTitle'),
              detail,
              auto: {
                line: request.waitMs
                  ? t('talk.autoIn', { seconds: Math.ceil(request.waitMs / 1000), stop })
                  : t('talk.autoSoon', { stop }),
                stop: t('talk.stop'),
              },
            },
          }
        }
      }
      setLeftToChat(!!call && request?.stage === 'asking' && !next.approval)
      if (next.error !== undefined && next.microphone === 'off') {
        const failure = failureOf(next.error, navigator.onLine)
        if (failure) next = { ...next, problem: failure === 'offline' ? 'network' : 'unknown' }
      }
      // Switched off by the button or the phrase: a retry keeps it off.
      if (!s.autopilot && begun.current) begun.current.autopilot = false
      setView((was) => (same(was, next) ? was : next))
      setTasks(s.tasks)
    },
    [controller, t, locale],
  )

  /** Inside the person's tap: nothing is awaited before the microphone is asked for. */
  const begin = (chosen: Begun, warned: boolean) => {
    // Until the next one is made it keeps the list of its tasks.
    const before = current.current
    before?.stop()
    begun.current = chosen
    setProblem(undefined)
    if (!navigator.onLine && needsNetwork(chosen.way, talk.chain.stt)) {
      setView({ ...IDLE, error: new Error('offline'), problem: 'network' })
      return
    }
    const chat = chatOf(controller, run)
    // (Those that go are still asked after and stopped in it with the switch off.)
    const board =
      talk.tasks || voiceTasksGo() ? voiceTaskBoard(controller, talk.taskTokens) : undefined
    let voice: VoiceChat
    try {
      voice = createVoiceChat({
        chat,
        transport: transportOf({
          way: chosen.way,
          chain: talk.chain,
          locale,
          t,
          onProblem: setProblem,
        }),
        autopilot: chosen.autopilot,
        approvals: {
          read: replyReaderOf(chat.decide),
          strict: talk.strict ? 'code' : 'off',
        },
        words: voiceWordsOf(t),
        toolTitle: (name) =>
          mcpRef.current.servers.flatMap((s) => s.tools).find((tool) => tool.key === name)?.title,
        tasks: board
          ? {
              board,
              // What tools check of the person's words, databases, failures: kept for a task as
              // for a run of its chat.
              onTaskEvent: (event, { id: runId, sessionId, said }) =>
                taskRuns.observe(event, { runId, sessionId }, said),
              onTaskEnd: ({ id: runId, sessionId }) => taskRuns.end({ runId, sessionId }),
            }
          : false,
        ...(cleanAssistantName(talk.name) ? { assistantName: talk.name } : {}),
        silenceTimeoutMs: talk.silenceMinutes * 60_000,
        maxDurationMs: talk.maxMinutes * 60_000,
      })
    } catch (err) {
      setView({ ...IDLE, error: err })
      return
    }
    before?.dispose()
    current.current = voice
    voice.subscribe(() => show(voice))
    voice.start().then(
      () => {
        // The warning is shown once: accepted, and the conversation began.
        if (warned && chosen.autopilot)
          talk.onChange({ voiceChatAutopilotSeenVersion: AUTOPILOT_WARNING })
      },
      // The state says why (the microphone refused, no connection).
      () => {},
    )
    show(voice)
  }

  /** Who gets the sound is agreed to before the first conversation with them. */
  const askThenBegin = (chosen: Begun, warned: boolean) => {
    const providers = notAgreed(soundTo(chosen.way, talk.chain.stt), talk.consent)
    if (providers.length) setAsking({ ...chosen, warned, providers })
    else begin(chosen, warned)
  }

  const start = (choice: VoiceStartChoice) => {
    const picked = wayOf((choice.way as VoiceWay | undefined) ?? talk.way, ways)
    if (!picked) return
    const autopilot = autopilotFor({
      setting: talk.autopilot,
      mode,
      seen: talk.autopilotSeen,
      accepted: choice.autopilot,
    })
    askThenBegin({ way: picked, autopilot }, warn)
  }

  const retry = () => {
    const last = begun.current
    if (!last || !ways.includes(last.way)) return
    askThenBegin(
      { way: last.way, autopilot: last.autopilot && talk.autopilot && carries(mode) },
      warn,
    )
  }

  const active = view.microphone !== 'off'
  const failure =
    view.error === undefined || active ? undefined : failureOf(view.error, navigator.onLine)
  // What the views cannot know: why it failed, in the app's words.
  const words = useMemo<AgentLabelsOverride>(() => {
    const own =
      failure === 'key'
        ? { errorUnknown: t('talk.errorKey', { provider: PROVIDERS.google.label }) }
        : failure === 'offline'
          ? { errorNetwork: t('talk.errorOffline') }
          : view.error !== undefined &&
              view.elapsedSeconds === 0 &&
              voiceProblemOf(view.error) === 'unknown'
            ? { errorUnknown: t('talk.errorStart') }
            : undefined
    return own ? { ...labels, voice: { ...labels.voice, ...own } } : labels
  }, [labels, failure, view.error, view.elapsedSeconds, t])

  const voice = useVoiceChat({
    state: view,
    onStart: start,
    onEnd: () => current.current?.stop(),
    // The person's tap, and nothing else, answers on the screen.
    onAnswer: (id, decision) =>
      decision === 'allow' ? controller.approve(id) : controller.deny(id),
    tasks,
    onStopTask: (id) => current.current?.stopTask(id) ?? false,
    onAutopilotOff: () => current.current?.setAutopilot(false),
    onSendOverheard: (id) => current.current?.sendOverheard(id),
    onRetry: retry,
    onDismiss: () => setView(IDLE),
    ways: ways.map((w) => {
      const price = priceOf(w, talk.chain)
      return {
        id: w,
        title: wayTitle(t, w),
        ...(price ? { price: priceText(t, price) } : {}),
        note: `${soundSentence(t, w, talk.chain)} ${readSentence(t, w, talk.chain)}`.trim(),
      }
    }),
    ...(way ? { way } : {}),
    onWayChange: (id) => talk.onChange({ voiceChatWay: id as VoiceWay }),
    limits: {
      silenceMinutes: talk.silenceMinutes,
      maxMinutes: talk.maxMinutes,
      inSettings: true,
    },
    warnAutopilot: warn,
    needsChat: questions > 0 || leftToChat,
    levels,
    disabled,
    labels: words,
  })

  const offered = useRef(false)
  useEffect(() => {
    if (!offer || offered.current || disabled) return
    offered.current = true
    // The dialog, never the microphone.
    if (way) voice.open()
    else onNoWay()
    onOffered()
  })

  // A mode changed while talking: the badge says what holds now.
  useEffect(() => {
    if (current.current) show(current.current)
  }, [mode, show])

  useEffect(() => {
    if (!covered) return
    current.current?.stop()
    setAsking(undefined)
  }, [covered])

  // Another tab deleted everything or restored a backup: the microphone is let go.
  useEffect(() => onFreeze(() => current.current?.stop()), [])

  // Left (the chat screen gone, or another controller): nothing goes on.
  useEffect(
    () => () => {
      current.current?.dispose()
      current.current = undefined
    },
    [controller],
  )

  // A conversation is work under way, like an answer: what ends the answers ends it too
  // (`state/work.ts`), and a move of the storage by another tab waits for it.
  const activeRef = useRef(active)
  activeRef.current = active
  useEffect(
    () =>
      registerWork({
        working: () => activeRef.current,
        stop: async () => {
          current.current?.stop()
          await until(() => !activeRef.current)
        },
      }),
    [],
  )
  useEffect(() => (active ? holdAsAnswer() : undefined), [active])

  // Closing or reloading the page asks first while the microphone is on.
  useEffect(() => {
    onActive(active)
    if (!active) return
    const ask = (event: BeforeUnloadEvent) => {
      // A window that was replaced reloads without a question.
      if (isFrozen()) return
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', ask)
    return () => window.removeEventListener('beforeunload', ask)
  }, [active, onActive])
  useEffect(() => () => onActive(false), [onActive])

  const offeredHere = way !== undefined || active
  useLayoutEffect(() => {
    onVoice(
      offeredHere
        ? {
            parts: (shape) => {
              const parts = voice.parts(shape)
              return problem && active
                ? {
                    ...parts,
                    dock: (
                      <>
                        <p className="notice notice--bar" role="status" data-testid="talk-problem">
                          <span>{problem}</span>
                          <button
                            type="button"
                            className="btn btn--small"
                            onClick={() => setProblem(undefined)}
                          >
                            {t('common.dismiss')}
                          </button>
                        </p>
                        {parts.dock}
                      </>
                    ),
                  }
                : parts
            },
          }
        : undefined,
    )
  })
  useLayoutEffect(() => () => onVoice(undefined), [onVoice])

  if (!asking) return null
  const to = asking.providers.map((p) => PROVIDERS[p].label).join(', ')
  const read = readSentence(t, asking.way, talk.chain)
  return (
    <Dialog
      title={t('talk.consentTitle', { provider: to })}
      onClose={() => setAsking(undefined)}
      testId="talk-consent"
    >
      <p>{soundSentence(t, asking.way, talk.chain)}</p>
      {read && <p>{read}</p>}
      <p>{t('talk.consentKept')}</p>
      <div className="prow__actions dialog__actions">
        <button type="button" className="btn" onClick={() => setAsking(undefined)}>
          {t('common.cancel')}
        </button>
        <SettledButton
          className="btn btn--primary"
          onClick={() => {
            const { providers, warned, ...chosen } = asking
            talk.onChange((stored) => ({
              voiceChatConsent: [...new Set([...stored.voiceChatConsent, ...providers])],
            }))
            setAsking(undefined)
            begin(chosen, warned)
          }}
        >
          {t('talk.consentAllow')}
        </SettledButton>
      </div>
    </Dialog>
  )
})
