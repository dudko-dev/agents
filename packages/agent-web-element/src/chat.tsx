/**
 * The React side of the element: `<AgentProvider>` + `<AgentChat>` of `@dudko.dev/agent-web-react`,
 * exactly as its README shows, with the element's inputs. Nothing of the chat is re-implemented
 * here: what this adds is the page's nodes in the chat (slots, a tool card), the element's events,
 * and the controller handed back to the element (`el.run()`, `el.agent`).
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import type { AgentEvent, BrowserAgentConfig, RunResult } from '@dudko.dev/agent-web'
import type {
  AgentLabelsOverride,
  ChatMessage,
  ThinkingChoice,
  ToolCallView,
} from '@dudko.dev/agent-web-ui'
import {
  AgentChat,
  AgentProvider,
  RemoteAgentProvider,
  useAgentContext,
  type RemoteAgentHeaders,
  type AgentChatProps,
  type AgentChatTurns,
  type AgentChatVoice,
  type AgentRunInfo,
  type AgentRunOutcome,
  type RunGoalOptions,
  type UseAgentOptions,
  type UseAgentReturn,
} from '@dudko.dev/agent-web-react'
import {
  AGENT_EVENTS,
  attachmentNames,
  elementEventsOf,
  runEndOf,
  runFailedOf,
  type AgentEventName,
  type MessageDetail,
  type RunEndDetail,
} from './events.js'
import type { ElementVoice, VoiceLayerProps } from './voice-layer.js'

/** Content a page gives the chat: a DOM node of its own, or text. Never HTML. */
export type HostContent = Node | string | null | undefined

/** `useAgent`'s options the page may set (`deps`, `onEvent`, `autoStart` are the element's). */
export type ElementAgentOptions = Omit<UseAgentOptions, 'deps' | 'onEvent' | 'autoStart'>

type SlotName =
  | 'empty'
  | 'header'
  | 'header-start'
  | 'header-end'
  | 'before-messages'
  | 'after-messages'
  | 'footer-start'
  | 'sidebar'

export interface ElementChatProps {
  /** The element: where the slotted nodes go back to when the chat lets them go. */
  host: HTMLElement
  /**
   * The chat is in the element's shadow root: a slot is a real `<slot>` (the page's nodes stay
   * where the page put them, the browser shows them in the chat). In the light DOM they are moved.
   */
  shadow?: boolean
  /** The agent's config; unused when `remote` is given. */
  config?: BrowserAgentConfig
  /**
   * An agent on a server (the `backend` attribute): the chat is the React package's
   * `useRemoteAgent` on it, not an agent built here.
   */
  remote?: ElementRemote
  /** Bumped by the element for a NEW `config` object: the agent is rebuilt then, and only then. */
  configVersion: number
  agentOptions?: ElementAgentOptions
  /**
   * The thinking level the chat starts with and the levels it offers (the `thinking` /
   * `thinking-levels` attributes or properties); over `agentOptions`' own.
   */
  thinking?: ThinkingChoice
  thinkingLevels?: ThinkingChoice[]
  /** The element's `backgroundRuns` property or attribute; over `agentOptions`'. */
  backgroundRuns?: ElementAgentOptions['backgroundRuns']
  labels?: AgentLabelsOverride
  /** `<AgentChat>`'s data props (`props.ts`'s `chatPropsOf`). */
  chatProps: Record<string, unknown>
  emptyState: HostContent
  slots: Map<SlotName, Node[]>
  renderToolCard?: (call: ToolCallView, message: ChatMessage) => HostContent
  /**
   * Voice (the element's `voice` property): turn by turn and / or a conversation, on engines the
   * page makes. Its code is a chunk loaded only when this is set.
   */
  voice?: ElementVoice
  emit: (name: AgentEventName, detail: unknown) => void
  onController: (controller: UseAgentReturn | undefined) => void
  /**
   * Saved chats bound to the page (local mode): the chat it names (`chat`), and where a change of
   * the chat shown is told (`dd-agent-chat-change`).
   */
  chat?: ElementChatBinding
}

/** The saved chat the page names, and where a change is told. */
export interface ElementChatBinding {
  id: string | undefined
  onChange: NonNullable<AgentChatProps['onChatChange']>
}

/** What the element gives the chat for an agent on a server. */
export interface ElementRemote {
  baseUrl: string
  sessionId?: string
  headers?: RemoteAgentHeaders
  credentials?: RequestCredentials
  /** The `fetch` the gateway is reached with (the element's `backendFetch`). */
  fetch?: typeof fetch
  onSessionId: (sessionId: string | undefined) => void
}

/** The chat for the element. */
export const ElementChat = (props: ElementChatProps) => {
  const { emit } = props
  const emitRef = useRef(emit)
  emitRef.current = emit
  // Runs this element started (the box, `el.run()`) that are still going: by chat when several
  // may be answered at once (`backgroundRuns`), else all under one - a gateway may name the
  // session while its first run goes.
  const ownRuns = useRef(new Map<string, number>())
  // With several chats answered at once, a run the element did not start (the chat's "send now")
  // may end while its chat is not on screen: the controller says when, and how.
  const several = Boolean(props.backgroundRuns ?? props.agentOptions?.backgroundRuns)
  const runEnd = useRef({ several, host: props.agentOptions?.onRunEnd })
  runEnd.current = { several, host: props.agentOptions?.onRunEnd }
  const onRunEnd = useCallback((run: AgentRunInfo, outcome: AgentRunOutcome) => {
    const { several, host } = runEnd.current
    if (several && !ownRuns.current.get(run.sessionId)) {
      emitRef.current(AGENT_EVENTS.runEnd, {
        stopped: outcome.stopped,
        ...(outcome.error !== undefined ? { error: outcome.error } : {}),
      })
    }
    host?.(run, outcome)
  }, [])
  // The core's events, as the element's (stable: a new function would not rebuild the agent,
  // `useAgent` reads its options from a ref - but one callback is simpler to reason about).
  // A local agent's events are all live (a run of this element), each counted for its id; a
  // gateway's say so themselves (the remote controller: a turn of a message sent from here) and
  // carry their cursor on the stream.
  const counted = useRef(0)
  const onEvent = useCallback((event: AgentEvent, info?: { live: boolean; id?: string }) => {
    counted.current += 1
    const source = {
      live: info ? info.live : true,
      id: info?.id ?? `local-${counted.current}`,
    }
    for (const out of elementEventsOf(event, source)) emitRef.current(out.name, out.detail)
  }, [])
  const remote = props.remote
  if (remote) {
    return (
      <RemoteAgentProvider
        baseUrl={remote.baseUrl}
        {...(remote.sessionId ? { sessionId: remote.sessionId } : {})}
        {...(remote.headers !== undefined ? { headers: remote.headers } : {})}
        {...(remote.credentials ? { credentials: remote.credentials } : {})}
        {...(remote.fetch ? { fetch: remote.fetch } : {})}
        {...(props.agentOptions?.maxEvents !== undefined
          ? { maxEvents: props.agentOptions.maxEvents }
          : {})}
        {...thinkingOptionsOf(props)}
        onSessionId={remote.onSessionId}
        onEvent={onEvent}
      >
        <ElementChatInner {...props} ownRuns={ownRuns} />
      </RemoteAgentProvider>
    )
  }
  return (
    <AgentProvider
      {...props.agentOptions}
      {...thinkingOptionsOf(props)}
      {...(props.backgroundRuns !== undefined ? { backgroundRuns: props.backgroundRuns } : {})}
      config={props.config!}
      deps={[props.configVersion]}
      onEvent={onEvent}
      onRunEnd={onRunEnd}
    >
      <ElementChatInner {...props} ownRuns={ownRuns} />
    </AgentProvider>
  )
}

// The thinking options the chat is made with: the element's own over `agentOptions`'.
const thinkingOptionsOf = (
  props: ElementChatProps,
): { thinking?: ThinkingChoice; thinkingLevels?: readonly ThinkingChoice[] } => {
  const thinking = props.thinking ?? props.agentOptions?.thinking
  const thinkingLevels = props.thinkingLevels ?? props.agentOptions?.thinkingLevels
  return {
    ...(thinking ? { thinking } : {}),
    ...(thinkingLevels ? { thinkingLevels } : {}),
  }
}

const ElementChatInner = ({
  remote,
  host,
  shadow = false,
  labels,
  chatProps,
  emptyState,
  slots,
  renderToolCard,
  emit,
  onController,
  chat,
  voice,
  ownRuns,
}: ElementChatProps & { ownRuns: RefObject<Map<string, number>> }) => {
  const agent = useAgentContext()
  const emitRef = useRef(emit)
  emitRef.current = emit

  // Runs this element started: their end is told with their result. The chat's own runs (its
  // "send now" of what a stopped run never showed the agent) are told when they stop running
  // (below); `skipEnds` keeps one run from being told twice. With several chats answered at once
  // those are told by `onRunEnd` (`ElementChat`) instead.
  const skipEnds = useRef(0)
  const wasRunning = useRef(false)
  const { run, runRefusal, getSnapshot } = agent
  const wrappedRun = useCallback(
    async (goal: string, options?: RunGoalOptions): Promise<RunResult | undefined> => {
      // Refused by a limit: nothing is sent, so nothing is told (the run says why itself).
      if (runRefusal?.()) return run(goal, options)
      const at = getSnapshot?.()
      const chat = at?.backgroundRuns ? at.sessionId : ''
      const own = (by: number) => ownRuns.current.set(chat, (ownRuns.current.get(chat) ?? 0) + by)
      const detail: MessageDetail = {
        text: options?.label ?? goal,
        attachments: attachmentNames(options?.attachments),
        steering: false,
      }
      emitRef.current(AGENT_EVENTS.message, detail)
      own(1)
      let end: RunEndDetail | undefined
      try {
        const result = await run(goal, options)
        // `undefined`: not ready, or a run already going - no run of its own started.
        if (result) end = runEndOf(result)
        return result
      } catch (err) {
        end = runFailedOf(err)
        throw err
      } finally {
        own(-1)
        if (end) {
          // Its end not seen below yet: skip it there.
          if (!chat && wasRunning.current) skipEnds.current += 1
          emitRef.current(AGENT_EVENTS.runEnd, end)
        }
      }
    },
    [run, runRefusal, getSnapshot, ownRuns],
  )
  const send = agent.send
  const wrappedSend = useCallback(
    (text: string): boolean => {
      const sent = send(text)
      if (sent) emitRef.current(AGENT_EVENTS.message, { text, attachments: [], steering: true })
      return sent
    },
    [send],
  )
  // The person's pick (the chip, `/think`): told to the page. The page's own (`el.thinking`)
  // goes through `forPage` below, untold.
  const setThinking = agent.setThinking
  const wrappedSetThinking = useCallback(
    (level: ThinkingChoice): boolean => {
      const before = agent.thinking
      const taken = setThinking(level)
      if (taken && level !== before)
        emitRef.current(AGENT_EVENTS.thinkingChange, { thinking: level })
      return taken
    },
    [setThinking, agent.thinking],
  )
  const controller = useMemo<UseAgentReturn>(
    () => ({ ...agent, run: wrappedRun, send: wrappedSend, setThinking: wrappedSetThinking }),
    [agent, wrappedRun, wrappedSend, wrappedSetThinking],
  )
  const forPage = useMemo<UseAgentReturn>(
    () => ({ ...controller, setThinking }),
    [controller, setThinking],
  )

  // A run the element did not start: its end is told when it stops running, without a result.
  const running = agent.isRunning && !agent.remote?.running
  const several = agent.backgroundRuns === true
  useEffect(() => {
    if (wasRunning.current && !running && !several) {
      if (skipEnds.current > 0) skipEnds.current -= 1
      else if (!ownRuns.current.get(''))
        emitRef.current(AGENT_EVENTS.runEnd, {
          stopped: Boolean(agent.stopped),
          ...(agent.error ? { error: agent.error } : {}),
        })
    }
    wasRunning.current = running
  }, [running, agent.stopped, agent.error, several, ownRuns])

  // Ready: once per agent built - and once for an agent on a server (it has none here).
  const readyFor = useRef<unknown>(undefined)
  useEffect(() => {
    if (remote) {
      if (agent.isReady && readyFor.current !== remote.baseUrl) {
        readyFor.current = remote.baseUrl
        emitRef.current(AGENT_EVENTS.ready, { agent: undefined })
      }
      return
    }
    if (agent.agent && agent.status !== 'initializing' && readyFor.current !== agent.agent) {
      readyFor.current = agent.agent
      emitRef.current(AGENT_EVENTS.ready, { agent: agent.agent })
    }
  }, [agent.agent, agent.status, agent.isReady, remote])

  // The agent could not be built from `config`: an error of phase 'build', once per failure.
  const buildError = !agent.agent && agent.status === 'error' ? (agent.error ?? 'error') : undefined
  useEffect(() => {
    if (buildError) emitRef.current(AGENT_EVENTS.error, { error: buildError, phase: 'build' })
  }, [buildError])

  // The element reads the controller for `el.run()`, `el.agent`, `el.status`.
  useEffect(() => {
    onController(forPage)
  }, [forPage, onController])
  useEffect(() => () => onController(undefined), [onController])

  const slot = (name: SlotName): ReactNode =>
    !slots.get(name)?.length ? undefined : shadow ? (
      <slot name={name} className="awr-element__slot" />
    ) : (
      <SlotHost nodes={slots.get(name)!} home={host} />
    )
  const chatSlots: NonNullable<AgentChatProps['slots']> = {}
  if (slots.get('header')?.length) chatSlots.header = slot('header')
  if (slots.get('header-start')?.length) chatSlots.headerStart = slot('header-start')
  if (slots.get('header-end')?.length) chatSlots.headerEnd = slot('header-end')
  if (slots.get('before-messages')?.length) chatSlots.beforeMessages = slot('before-messages')
  if (slots.get('after-messages')?.length) chatSlots.afterMessages = slot('after-messages')
  if (slots.get('footer-start')?.length) chatSlots.footerStart = slot('footer-start')
  if (slots.get('sidebar')?.length) chatSlots.sidebar = slot('sidebar')

  const empty = slots.get('empty')?.length ? slot('empty') : hostContent(emptyState)
  const toolCard = useMemo<AgentChatProps['renderToolCard']>(
    () =>
      renderToolCard
        ? (call, message) => {
            const out = renderToolCard(call, message)
            return out === null || out === undefined ? null : hostContent(out)
          }
        : undefined,
    [renderToolCard],
  )

  // Voice: the layer is loaded when the page first asks for it; what it makes is handed to the
  // chat, which is never remounted for it.
  const [Layer, setLayer] = useState<((props: VoiceLayerProps) => ReactNode) | undefined>()
  const [voiceTurns, setVoiceTurns] = useState<AgentChatTurns>()
  const [talk, setTalk] = useState<AgentChatVoice>()
  const wantsVoice = Boolean(voice?.turns || voice?.conversation)
  useEffect(() => {
    if (!wantsVoice || Layer) return
    let live = true
    void import('./voice-layer.js').then(
      (m) => {
        if (live) setLayer(() => m.VoiceLayer)
      },
      () => {},
    )
    return () => {
      live = false
    }
  }, [wantsVoice, Layer])

  return (
    <>
      <AgentChat
        {...(chatProps as Partial<AgentChatProps>)}
        controller={controller}
        {...(labels ? { labels } : {})}
        {...(empty !== undefined ? { emptyState: empty } : {})}
        {...(Object.keys(chatSlots).length ? { slots: chatSlots } : {})}
        {...(toolCard ? { renderToolCard: toolCard } : {})}
        {...(chat ? { chatId: chat.id, onChatChange: chat.onChange } : {})}
        {...(wantsVoice && voiceTurns ? { voiceTurns } : {})}
        {...(wantsVoice && talk ? { voice: talk } : {})}
      />
      {Layer && voice && wantsVoice && (
        <Layer
          voice={voice}
          agent={controller}
          {...(labels ? { labels } : {})}
          onTurns={setVoiceTurns}
          onVoice={setTalk}
        />
      )}
    </>
  )
}

/**
 * The page's content in the chat: a string is a text node (React escapes it - never HTML), a DOM
 * node is moved in as it is; anything else is nothing.
 */
export const hostContent = (content: HostContent): ReactNode => {
  if (typeof content === 'string') return content
  if (typeof Node !== 'undefined' && content instanceof Node) return <NodeHost node={content} />
  return undefined
}

/** A DOM node of the page, in a `display: contents` box React draws and never fills itself. */
const NodeHost = ({ node }: { node: Node }) => {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const box = ref.current
    if (!box) return
    box.appendChild(node)
    return () => {
      if (node.parentNode === box) box.removeChild(node)
    }
  }, [node])
  return <span ref={ref} className="awr-element__node" />
}

/** A slot's nodes, moved into the chat; back into the element (`home`) when the slot goes. */
const SlotHost = ({ nodes, home }: { nodes: Node[]; home: HTMLElement }) => {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const box = ref.current
    if (!box) return
    for (const node of nodes) box.appendChild(node)
    return () => {
      for (const node of nodes) if (node.parentNode === box) home.appendChild(node)
    }
  }, [nodes, home])
  return <span ref={ref} className="awr-element__slot" />
}
