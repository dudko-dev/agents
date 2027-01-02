/**
 * Voice in the element's chat: the React package's `useVoiceTurns` (turn by turn) and
 * `useVoiceChat` (a conversation) on engines the PAGE makes - `createVoiceTurns` / `createVoiceChat`
 * of `@dudko.dev/agent-web-ui/voice-session` with its own microphone, transcription and voice. A
 * chunk of its own, loaded only by an element whose `voice` is set: a chat without voice carries
 * none of it. Nothing is drawn here; what `<AgentChat voice voiceTurns>` takes is handed up.
 */
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { AgentController } from '@dudko.dev/agent-web-ui/controller'
import type {
  VoiceChat,
  VoiceChatController,
  VoiceTurns,
  VoiceTurnsChat,
  VoiceViewState,
} from '@dudko.dev/agent-web-ui/voice-session'
import type {
  AgentChatTurns,
  AgentChatVoice,
  AgentLabelsOverride,
  UseAgentReturn,
} from '@dudko.dev/agent-web-react'
import { defaultLabels, mergeLabels } from '@dudko.dev/agent-web-react'
import {
  useVoiceChat,
  useVoiceTurns,
  voiceViewStateOf,
  type UseVoiceChatOptions,
  type UseVoiceTurnsOptions,
  type VoiceStartChoice,
  type VoiceTurnsChoice,
} from '@dudko.dev/agent-web-react/voice'

/** Voice turn by turn: `useVoiceTurns`' options, with the chat handed to `create`. */
export interface ElementVoiceTurns extends Omit<UseVoiceTurnsOptions, 'create' | 'renderFace'> {
  /**
   * Make the mode, inside the person's tap: `createVoiceTurns({ chat, ...choice, ... })`. Absent:
   * nothing here can hear the person - the button says so (`onSetUp`).
   */
  create?: (choice: VoiceTurnsChoice, chat: VoiceTurnsChat) => VoiceTurns
}

/** A conversation by voice: some of `useVoiceChat`'s options, and the engine. */
export interface ElementVoiceConversation extends Pick<
  UseVoiceChatOptions,
  | 'limits'
  | 'ways'
  | 'confirm'
  | 'microphoneHelp'
  | 'buttonPlace'
  | 'warnAutopilot'
  | 'approvalModeName'
  | 'disabled'
> {
  /** Make the conversation, inside the person's tap: `createVoiceChat({ chat, transport, ... })`. */
  create: (choice: VoiceStartChoice, chat: VoiceChatController) => VoiceChat
}

/** The element's `voice` property. */
export interface ElementVoice {
  turns?: ElementVoiceTurns
  conversation?: ElementVoiceConversation
}

export interface VoiceLayerProps {
  voice: ElementVoice
  /** The chat's controller as the element wraps it (its `run` tells the page's events). */
  agent: UseAgentReturn
  labels?: AgentLabelsOverride
  onTurns: (turns: AgentChatTurns | undefined) => void
  onVoice: (voice: AgentChatVoice | undefined) => void
}

/**
 * One chat under one name. A chat on a server has no session until its first message
 * (`sessionId` is empty, then the server's id): to a voice mode that began in the empty chat that
 * is the chat it began in, not another one - a change of the id means the chat was left. So the
 * first id an empty chat gets is read as the empty one; any id after it is another chat.
 */
const oneChat = (controller: AgentController) => {
  const began = controller.getSnapshot().sessionId
  let given: string | undefined
  let from: ReturnType<AgentController['getSnapshot']> | undefined
  let shown: ReturnType<AgentController['getSnapshot']> | undefined
  return {
    getSnapshot: () => {
      const s = controller.getSnapshot()
      if (began || !s.sessionId) return s
      given ??= s.sessionId
      if (s.sessionId !== given) return s
      if (from !== s) {
        from = s
        shown = { ...s, sessionId: began }
      }
      return shown!
    },
    /** The id the controller knows the chat by. */
    idOf: (sessionId: string | undefined) =>
      !began && given !== undefined && !sessionId ? given : sessionId,
  }
}

/** The shown chat as voice turn by turn drives it. */
const turnsChatOf = (controller: AgentController, run: AgentController['run']): VoiceTurnsChat => {
  const chat = oneChat(controller)
  return {
    getSnapshot: chat.getSnapshot,
    subscribe: (listener) => controller.subscribe(listener),
    run,
    approve: (id, options) => controller.approve(id, options),
    deny: (id, reason) => controller.deny(id, reason),
    askAboutWrites: () => controller.askAboutWrites(),
    decide: (question, how) => controller.decide(question, how),
    markHeard: (messageId, offset, sessionId) =>
      controller.markHeard(messageId, offset, chat.idOf(sessionId)),
    get disposed() {
      return controller.disposed
    },
  }
}

/** The shown chat as a conversation drives it. */
const chatOf = (controller: AgentController, run: AgentController['run']): VoiceChatController => {
  const chat = oneChat(controller)
  return {
    getSnapshot: chat.getSnapshot,
    subscribe: (listener) => controller.subscribe(listener),
    run,
    stop: () => controller.stop(),
    send: (text, options) => controller.send(text, options),
    sendRemote: (text) => controller.sendRemote(text),
    stopRemote: () => controller.stopRemote(),
    approve: (id, options) => controller.approve(id, options),
    deny: (id, reason) => controller.deny(id, reason),
    answerQuestion: (id, answer) => controller.answerQuestion(id, answer),
    record: (exchange, sessionId) => controller.record(exchange, chat.idOf(sessionId)),
    showSpoken: (messageId, spoken, sessionId) =>
      controller.showSpoken(messageId, spoken, chat.idOf(sessionId)),
    askAboutWrites: () => controller.askAboutWrites(),
    decide: (question, how) => controller.decide(question, how),
    forgetSession: (id, options) => controller.forgetSession(chat.idOf(id) ?? id, options),
    get taskHost() {
      return controller.taskHost
    },
    get agent() {
      return controller.agent
    },
    get disposed() {
      return controller.disposed
    },
  }
}

const TurnsPart = memo(function TurnsPart({
  turns: options,
  controller,
  run,
  labels,
  onTurns,
}: {
  turns: ElementVoiceTurns
  controller: AgentController
  run: AgentController['run']
  labels?: AgentLabelsOverride
  onTurns: VoiceLayerProps['onTurns']
}) {
  const { create, labels: own, ...rest } = options
  const latest = useRef({ create, controller, run })
  latest.current = { create, controller, run }
  const turns = useVoiceTurns({
    ...rest,
    create: create
      ? (choice) => {
          const now = latest.current
          return now.create!(choice, turnsChatOf(now.controller, now.run))
        }
      : undefined,
    ...(own || labels ? { labels: mergeLabels(mergeLabels(defaultLabels, labels), own) } : {}),
  })
  // Another controller (a new session's): nothing goes on.
  const stop = useRef(turns.stop)
  stop.current = turns.stop
  useEffect(() => () => void stop.current(), [controller])
  useLayoutEffect(() => {
    onTurns({ parts: turns.parts })
  })
  useLayoutEffect(() => () => onTurns(undefined), [onTurns])
  return null
})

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

const TalkPart = memo(function TalkPart({
  conversation,
  controller,
  run,
  questions,
  labels,
  onVoice,
}: {
  conversation: ElementVoiceConversation
  controller: AgentController
  run: AgentController['run']
  /** Questions and forms waiting in the transcript: the voice screen gives way to the chat. */
  questions: number
  labels?: AgentLabelsOverride
  onVoice: VoiceLayerProps['onVoice']
}) {
  const { create, ...rest } = conversation
  const [view, setView] = useState<VoiceViewState>(IDLE)
  const current = useRef<VoiceChat>(undefined)
  const begun = useRef<VoiceStartChoice>(undefined)
  const meters = useRef(new Set<(level: number) => void>())
  const levels = useCallback((listener: (level: number) => void) => {
    meters.current.add(listener)
    return () => void meters.current.delete(listener)
  }, [])

  const show = (voice: VoiceChat) => {
    if (current.current !== voice) return
    const s = voice.getSnapshot()
    for (const listener of meters.current) listener(s.level)
    const next = voiceViewStateOf(s.session, {
      elapsedSeconds: s.seconds,
      heard: s.heard,
      said: s.saying,
      level: 0,
      autopilot: s.autopilot,
      ...(s.assistantName ? { assistantName: s.assistantName } : {}),
      ...(s.overheard ? { overheard: s.overheard } : {}),
    })
    setView((was) => (same(was, next) ? was : next))
  }

  /** Inside the person's tap: nothing is awaited before the microphone is asked for. */
  const begin = (choice: VoiceStartChoice) => {
    const before = current.current
    before?.stop()
    begun.current = choice
    let voice: VoiceChat
    try {
      voice = create(choice, chatOf(controller, run))
    } catch (err) {
      setView({ ...IDLE, error: err })
      return
    }
    before?.dispose()
    current.current = voice
    voice.subscribe(() => show(voice))
    voice.start().catch(() => {})
    show(voice)
  }

  const voice = useVoiceChat({
    ...rest,
    state: view,
    onStart: begin,
    onEnd: () => current.current?.stop(),
    onAnswer: (id, decision) =>
      decision === 'allow' ? controller.approve(id) : controller.deny(id),
    onAutopilotOff: () => current.current?.setAutopilot(false),
    onSendOverheard: (id) => current.current?.sendOverheard(id),
    onRetry: () => {
      if (begun.current) begin(begun.current)
    },
    onDismiss: () => setView(IDLE),
    needsChat: questions > 0,
    levels,
    ...(labels ? { labels } : {}),
  })

  // Another controller, or the chat gone: the microphone and the voice with it.
  useEffect(
    () => () => {
      current.current?.dispose()
      current.current = undefined
    },
    [controller],
  )
  useLayoutEffect(() => {
    onVoice({ parts: voice.parts })
  })
  useLayoutEffect(() => () => onVoice(undefined), [onVoice])
  return null
})

/** The element's voice: each mode the page gave, on the chat's own controller. */
export const VoiceLayer = ({ voice, agent, labels, onTurns, onVoice }: VoiceLayerProps) => {
  const controller = agent.agentController
  if (!controller) return null
  const questions = agent.pendingQuestions.length
  return (
    <>
      {voice.turns && (
        <TurnsPart
          turns={voice.turns}
          controller={controller}
          run={agent.run}
          {...(labels ? { labels } : {})}
          onTurns={onTurns}
        />
      )}
      {voice.conversation && (
        <TalkPart
          conversation={voice.conversation}
          controller={controller}
          run={agent.run}
          questions={questions}
          {...(labels ? { labels } : {})}
          onVoice={onVoice}
        />
      )}
    </>
  )
}
