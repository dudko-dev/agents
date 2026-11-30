import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import type { DependencyList } from 'react'
import * as core from '@dudko.dev/agent-web'
import {
  createAgent,
  createRunControl,
  type IUsage,
  type Agent,
  type AgentEvent,
  type AgentEventHandler,
  type AppSamplingRequest,
  type AppSamplingResult,
  type AppSamplingView,
  type AppToolCallRequest,
  type AskUserAnswer,
  type BrowserAgentConfig,
  type CompactResult,
  type RunControl,
  type RunFile,
  type RunResult,
  type SessionWatch,
  type ToolApprovalContext,
  type ToolApprovalDecision,
  type ToolApprovalMode,
  type ToolApprovalRequest,
} from '@dudko.dev/agent-web'
import { createApprovalQueue } from '@dudko.dev/agent-web-ui'
import {
  askUserWith,
  createQuestionQueue,
  questionTimeoutOf,
  type PendingQuestion,
} from '@dudko.dev/agent-web-ui'
import {
  agentStateReducer,
  agentStatusOf,
  createInitialAgentState,
  lessonsOf,
  pendingApprovalsOf,
} from '@dudko.dev/agent-web-ui'
import type {
  AgentUiState,
  ApprovalView,
  ChatAttachment,
  ChatMessage,
} from '@dudko.dev/agent-web-ui'
import { errMessage, followOtherTabs, remoteAnswerOf } from '@dudko.dev/agent-web-ui'

export interface UseAgentOptions {
  /**
   * Rebuild the agent when any of these values change — compared like a
   * `useEffect` dependency array (so it must keep a stable length across
   * renders). Default: build once on mount. Bump this when you switch
   * model/provider so a fresh agent is constructed with the new config.
   *
   * Keep dynamic config (`tools`, `describeState`) referentially stable across
   * renders (e.g. via `useRef`/`useCallback`) so it survives without a rebuild.
   */
  deps?: DependencyList
  /** Invoked for every raw agent event, after the internal reducer folds it. */
  onEvent?: AgentEventHandler
  /** Build the agent immediately on mount (default `true`). */
  autoStart?: boolean
  /** Cap the retained raw event log length (default 200; 0 = unbounded). */
  maxEvents?: number
  /**
   * Where "Always allow" given to an MCP App's tool is kept (the core's `appGrantKey`: the
   * server's identity on its connection, the tool, the app's resource): handed to the core's
   * `approveAppToolCall`, so a new agent - a `deps` change, a remount of the chat - keeps the
   * grant. A new connection (the server removed and added again, reconnected, another server
   * under the same name) starts with none, and a rule's 'deny' or 'read-only' still refuses.
   * Default: one set for the page's life (this module's, shared by every `useAgent` of the page);
   * a reload forgets it, as sampling's "Always for this app" is forgotten. Pass your own set to
   * scope it differently.
   */
  appToolGrants?: Set<string>
  /**
   * Route tool-consent requests into the hook (`pendingApprovals`, `approve`,
   * `deny`) when the config has no `toolApproval.onRequest` of its own
   * (default true). Render them with `<ToolApprovalPrompt>`, or your own UI.
   */
  approvals?: boolean
  /**
   * Route the model's questions (`ask_user`) into the hook (`pendingQuestions`,
   * `answerQuestion`) when the config turns `askUser` on without an `onQuestion` of its own
   * (`askUser: true`, or `{ timeoutMs, maxPerRun }`; default true). A host's own `onQuestion` wins;
   * `askUser` off stays off. Render them with `<QuestionPrompt>`, or your own UI.
   */
  questions?: boolean
  /**
   * What the run never showed the agent — a message sent while the answer was being
   * written — is sent as the next message, once the run has ended (default true).
   * A run the user stopped never does this: those messages stay in `undelivered`
   * for the UI to offer (`sendUndelivered` / `discardUndelivered`).
   */
  followUp?: boolean
  /**
   * Follow a run of the current conversation that goes on in ANOTHER tab of the site (default
   * true; needs a `memory` the tabs share - `IndexedDBStore` - and `sessionLock` not `'off'`): its
   * steps and answer show here live (`remote`) and `isRunning` is true meanwhile. Writing to it or
   * stopping it is explicit: `sendRemote` / `stopRemote` (the chat panel's composer and Stop button
   * use them while they follow such a run). Consent requests stay in that tab.
   */
  watch?: boolean
}

/** The database a store says it lives in (the core's IndexedDB stores do). */
const dbNameOf = (store: unknown): string | undefined => {
  const name = (store as { dbName?: unknown } | null | undefined)?.dbName
  return typeof name === 'string' && name ? name : undefined
}

export interface ApproveOptions {
  /** Also allow this tool for the rest of the agent's life ("always allow"). */
  remember?: boolean
}

export interface RunGoalOptions {
  /**
   * What the transcript shows for this turn when it differs from what the
   * agent receives — e.g. the typed text without the attached files' contents.
   * `''` with `attachments`: a message of attachments only - the transcript shows them, no text.
   */
  label?: string
  /** Images sent to the model with the goal (vision models; see `agent.capabilities`). */
  images?: RunFile[]
  /** PDFs / files / URLs sent to the model with the goal. */
  files?: RunFile[]
  /** What the transcript shows as attached to this turn (thumbnails, chips). */
  attachments?: ChatAttachment[]
}

export interface UseAgentReturn extends AgentUiState {
  /**
   * Run a goal. Resolves with the RunResult, or `undefined` if it couldn't start. When the
   * conversation is running in another tab, the run waits for it (`sessionBusy`; the core's
   * `sessionLock`) and then goes, with that run's turn in its memory.
   */
  run: (goal: string, options?: RunGoalOptions) => Promise<RunResult | undefined>
  /**
   * Abort the in-flight run of THIS tab (observed between phases and mid-stream), going or waiting
   * for the session. A run followed from another tab is stopped only by `stopRemote`.
   */
  stop: () => void
  /**
   * Stop the conversation's run in another tab (`remote`), when that tab allows it (the core's
   * `sessionRelay`). A no-op when none is followed.
   */
  stopRemote: () => void
  /**
   * Say something to the conversation's run in another tab (`remote`): it reaches that run's
   * model at its next boundary, marked as from another tab. `false` when no such run is followed
   * or the text is empty. Until that tab answers, the text is in `queued` marked
   * `sentTo: 'another-tab'` (shown "waiting for the other tab to pick it up") - with no time
   * limit: a tab the browser froze answers when it wakes. Taken, that run's own entry takes its
   * place; refused, or that run ended without it, it comes back in `undelivered`.
   */
  sendRemote: (text: string) => boolean
  /**
   * Say something to the agent while it works. It is shown to the model at the next
   * boundary (between tool calls, or when the step ends — where the replanner then
   * re-checks the plan), never cutting a tool call short. `false` when no run is in
   * flight or the text is empty — then use `run`. Watch `queued` / `notes`. Only this tab's run:
   * for the conversation's run in another tab, `sendRemote`.
   */
  send: (text: string) => boolean
  /** Stop ONE running subagent (`SubagentView.id`); the run and its siblings go on. */
  stopSubagent: (id: string) => boolean
  /**
   * Delete one of the agent's own lessons (`learned`), e.g. one gone stale. Resolves false when
   * there is no such lesson (or no agent yet). Needs `config.learning`.
   */
  forgetSkill: (name: string) => Promise<boolean>
  /** Send the `undelivered` messages (a stopped run's leftovers) as a new message. */
  sendUndelivered: () => void
  /** Drop the `undelivered` messages. */
  discardUndelivered: () => void
  /** Clear the whole conversation — transcript, current run, and the agent's memory. */
  reset: () => void
  /** Rebuild the agent now (e.g. after the user stores a new API key). */
  reload: () => void
  /** The built agent, once ready. */
  agent: Agent | undefined
  isRunning: boolean
  isReady: boolean
  /** Tool calls waiting for the user's consent. */
  pendingApprovals: ApprovalView[]
  /** Let a pending call run (`remember` → never ask for this tool again). */
  approve: (id: string, options?: ApproveOptions) => void
  /** Refuse a pending call; the model is told and works around it. */
  deny: (id: string, reason?: string) => void
  /**
   * The model's questions waiting for the person in THIS tab (`ask_user`, when the hook answers
   * them - see `UseAgentOptions.questions`), oldest first, each with `expiresAt` when the core
   * stops waiting. Another tab's questions are in `questions` (marked `remote`), never here.
   */
  pendingQuestions: PendingQuestion[]
  /**
   * Answer one: `{ choice: [label] }` (labels as offered; several only when `multiple`),
   * `{ other: text }` (only when `allowOther`) or `{ declined: true }`. False when no such question
   * is waiting (answered, expired, stopped). The answer goes to the core and is not kept here.
   */
  answerQuestion: (id: string, answer: AskUserAnswer) => boolean
  /** The consent policy in effect. */
  approvalMode: ToolApprovalMode
  /** Switch the consent policy live — the "autopilot" toggle. */
  setApprovalMode: (mode: ToolApprovalMode) => void
  /**
   * Ask the agent's consent gate about a tool call an MCP App wants to make (the core's
   * `Agent.approveAppToolCall`: the same rules and modes as the model's calls - 'autopilot' asks
   * nothing -, "always allow" kept apart from the model's and for the page's life, not the
   * agent's: `appToolGrants`). The request joins `pendingApprovals` with `app` set,
   * and waits across runs - a run ending or `stop()` does not answer it; `signal` does (the
   * app's frame going away). `call.frame` (the frame's `AppView.id`) is put on the request's
   * `app`, so it is drawn with THAT frame; `call.serverId` (`McpAppTool.serverId`) scopes the
   * grant to the server's connection. Resolves when the call may go; throws when it may not.
   */
  approveAppToolCall: (call: AppToolCall, signal?: AbortSignal) => Promise<void>
  /**
   * Answer a completion an MCP App asks for (its `sampling/createMessage`) with the agent's model:
   * the core's `Agent.sampleForApp` - checked, rate-limited per app, put to `approve` (shown
   * exactly what the model gets), then sent with no tools and none of the conversation. The
   * tokens count in `totalUsage` (a `usage` event of phase `'app'`, never the run's); the answer
   * is returned to the caller and never reaches the transcript, the memory or the model's context.
   * Throws the core's `AppSamplingError` (its `rpcCode` is what the app is told).
   */
  sampleForApp: (
    request: AppSamplingRequest,
    approve: (view: AppSamplingView) => Promise<boolean>,
    signal?: AbortSignal,
  ) => Promise<AppSamplingResult>
  /** Summarise the stored transcript now (needs `config.memory`). */
  compact: () => Promise<CompactResult | undefined>
  /** The memory session runs use (config.sessionId until switched). */
  sessionId: string
  /**
   * Switch to another conversation: its id becomes the memory session of the
   * next runs, and its saved transcript (chat history) is shown.
   */
  loadChat: (chat: { sessionId: string; messages?: ChatMessage[]; totalUsage?: IUsage }) => void
}

/**
 * The primary React binding for `@dudko.dev/agent-web`. Builds the agent from a
 * {@link BrowserAgentConfig}, streams its typed events into a renderable
 * {@link AgentUiState} (plan, steps, tool calls, thoughts, consent requests,
 * subagents, streamed final answer, token usage, model-load progress and a chat
 * transcript), and exposes `run` / `stop` / `reset` / `reload` plus consent
 * (`approve` / `deny` / `setApprovalMode`) and `compact`.
 *
 * ```tsx
 * const agent = useAgent({
 *   model: { providerType: 'openai', model: 'gpt-4o-mini', credentialRef: 'openai' },
 *   credentials,
 *   tools,
 *   toolApproval: { mode: 'ask-writes' }, // requests land in agent.pendingApprovals
 * })
 * // <button disabled={!agent.isReady} onClick={() => agent.run(text)}>Run</button>
 * ```
 */
/**
 * A tool call an MCP App asks for, as `approveAppToolCall` takes it: the core's request, plus
 * `frame` - the host's id of the frame that asked (`AppView.id`), put on the request's `app`.
 */
export type AppToolCall = AppToolCallRequest & { frame?: string }

/** "Always allow" given to MCP Apps' tools, for the page's life (`UseAgentOptions.appToolGrants`). */
const pageAppToolGrants = new Set<string>()

export const useAgent = (
  config: BrowserAgentConfig,
  options: UseAgentOptions = {},
): UseAgentReturn => {
  const [state, dispatch] = useReducer(agentStateReducer, undefined, createInitialAgentState)
  const agentRef = useRef<Agent | undefined>(undefined)
  const abortRef = useRef<AbortController | undefined>(undefined)
  // The in-flight run's control: how `send` and `stopSubagent` reach it.
  const controlRef = useRef<RunControl | undefined>(undefined)
  const stateRef = useRef(state)
  stateRef.current = state
  const [generation, setGeneration] = useState(0)

  // Keep the latest callbacks/config without forcing an agent rebuild.
  const configRef = useRef(config)
  configRef.current = config
  const optionsRef = useRef(options)
  optionsRef.current = options

  // Consent requests waiting for approve()/deny(), by request id. One the core stops waiting
  // for (its timeoutMs ran out, the run stopped) leaves its queue by its signal. An MCP App's are
  // kept in a queue of their own: they are not the run's, so a run ending (or stopped) does not
  // answer them.
  const [approvals] = useState(createApprovalQueue)
  const [appApprovals] = useState(createApprovalQueue)
  const settleAll = useCallback(
    (decision: ToolApprovalDecision) => approvals.settleAll(decision),
    [approvals],
  )
  // The model's questions waiting for the person (ask_user), by id. One the core stops waiting
  // for (its timeoutMs ran out, the run stopped) leaves by its signal; a run's end takes the rest
  // down. The timeout is read from the config the agent was built with, when a question arrives.
  const [pendingQuestions, setPendingQuestions] = useState<PendingQuestion[]>([])
  const [questionQueue] = useState(() =>
    createQuestionQueue({
      timeoutMs: () => questionTimeoutOf(configRef.current.askUser),
      onChange: setPendingQuestions,
    }),
  )
  const uiOnRequest = useCallback(
    (req: ToolApprovalRequest, ctx?: ToolApprovalContext) =>
      (req.app ? appApprovals : approvals).handler(req, ctx),
    [approvals, appApprovals],
  )

  // The memory session runs go to; a chat-history switch changes it.
  const [sessionId, setSessionId] = useState(config.sessionId ?? 'default')
  const sessionRef = useRef(sessionId)
  sessionRef.current = sessionId

  const configMode = config.toolApproval?.mode ?? 'autopilot'
  const [approvalMode, setApprovalModeState] = useState<ToolApprovalMode>(configMode)
  const modeRef = useRef<ToolApprovalMode>(configMode)

  const setApprovalMode = useCallback((mode: ToolApprovalMode) => {
    modeRef.current = mode
    agentRef.current?.setToolApprovalMode(mode)
    setApprovalModeState(mode)
  }, [])

  // The config's mode is the source of truth when IT changes; applied live.
  useEffect(() => {
    if (configMode !== modeRef.current) setApprovalMode(configMode)
  }, [configMode, setApprovalMode])

  const reload = useCallback(() => setGeneration((g) => g + 1), [])

  // The build's own status. A rebuild while a run is in flight (a setting
  // changed mid-run) must not flip the UI out of 'running': the run keeps the
  // agent it started with, and the new one takes the next run.
  type BuildStatus = { status: 'idle' | 'initializing' | 'ready' | 'error'; error?: string }
  const buildStatusRef = useRef<BuildStatus>({ status: 'idle' })
  const setBuildStatus = useCallback((next: BuildStatus) => {
    buildStatusRef.current = next
    if (!abortRef.current) dispatch({ type: 'status', ...next })
  }, [])

  // Build (and rebuild) the agent. Model resolution is async (dynamic provider
  // imports, vault key fetch, WebLLM weight download), so this lives in effect.
  const { autoStart, deps } = options
  useEffect(() => {
    // Any dep change invalidates the current agent first.
    agentRef.current = undefined
    const cfg = configRef.current
    // Skip building until we're asked to (autoStart / reload) and actually have
    // a model — a local WebGPU model may still be downloading (config.model
    // undefined), in which case we sit idle rather than build a broken agent.
    const shouldBuild = (autoStart !== false || generation > 0) && Boolean(cfg.model)
    if (!shouldBuild) {
      setBuildStatus({ status: 'idle' })
      return
    }
    // Consent requests come to the hook unless the host handles them itself.
    const routeApprovals = optionsRef.current.approvals !== false && !cfg.toolApproval?.onRequest
    // ...and so do the model's questions, when askUser is on without a handler of the host's.
    const askUser =
      optionsRef.current.questions !== false
        ? askUserWith(cfg.askUser, questionQueue.handler)
        : cfg.askUser
    const built: BrowserAgentConfig = {
      ...cfg,
      ...(routeApprovals
        ? { toolApproval: { ...cfg.toolApproval, mode: modeRef.current, onRequest: uiOnRequest } }
        : {}),
      ...(askUser !== cfg.askUser ? { askUser } : {}),
    }
    let cancelled = false
    setBuildStatus({ status: 'initializing' })
    createAgent(built)
      .then((agent) => {
        if (cancelled) return
        agent.setToolApprovalMode(modeRef.current)
        agentRef.current = agent
        // The notebook belongs to the agent just built: what its store brought back (or nothing).
        dispatch({ type: 'notebook', lessons: lessonsOf(agent.listLearnedSkills()) })
        setBuildStatus({ status: 'ready' })
      })
      .catch((err) => {
        if (cancelled) return
        setBuildStatus({ status: 'error', error: errMessage(err) })
      })
    return () => {
      cancelled = true
    }
    // `config` is intentionally excluded: rebuilds are driven only by `deps` /
    // reload(), so a new config object every render doesn't churn the agent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [generation, autoStart, ...(deps ?? [])])

  // Another tab's run of this conversation: followed here, steered and stopped through the
  // core's watchSession. The session's memory must be one the tabs share (its database names the
  // channel); with `sessionLock: 'off'` nobody relays.
  const watchRef = useRef<SessionWatch | undefined>(undefined)
  // A run of this tab has started (its `run.start`): it holds the session. While it only WAITS
  // for the session, the other tab's run is still followed.
  const startedRef = useRef(false)
  const watchDb =
    options.watch !== false && config.sessionLock !== 'off' ? dbNameOf(config.memory) : undefined
  useEffect(() => {
    const watchSession = (core as { watchSession?: typeof core.watchSession }).watchSession
    if (!watchDb || typeof watchSession !== 'function') return
    const watch = watchSession({
      dbName: watchDb,
      sessionId,
      onEvent: (event) => {
        // A run of this tab holds the session: a late message of the one before it is not ours.
        if (startedRef.current) return
        dispatch({
          type: 'event',
          event,
          remote: true,
          maxEvents: optionsRef.current.maxEvents,
          at: Date.now(),
        })
      },
      onState: (s) => {
        if (startedRef.current && s.running) return
        dispatch({
          type: 'remote',
          remote: {
            running: s.running,
            ...(s.runId ? { runId: s.runId } : {}),
            ...(s.ended ? { ended: s.ended } : {}),
          },
        })
      },
    })
    watchRef.current = watch
    return () => {
      watch.close()
      if (watchRef.current === watch) watchRef.current = undefined
    }
  }, [watchDb, sessionId])

  // The notebook in another tab changed (its store announces `skills`): read it again.
  const skillsDb = dbNameOf(typeof config.learning === 'object' ? config.learning.store : undefined)
  useEffect(() => {
    return followOtherTabs(
      core,
      skillsDb,
      (change) => change.kind === 'skills',
      () => {
        const agent = agentRef.current
        if (!agent || typeof agent.reloadLearnedSkills !== 'function') return
        void agent
          .reloadLearnedSkills()
          .then((skills) => dispatch({ type: 'notebook', lessons: lessonsOf(skills) }))
          .catch(() => {})
      },
    )
  }, [skillsDb])

  // Abort any in-flight run (and release waiting consent requests and questions) on unmount.
  // The queues outlive it: StrictMode (a host's development build) unmounts and mounts the same
  // hook again, and a disposed question queue declined every later question at once.
  useEffect(
    () => () => {
      abortRef.current?.abort()
      settleAll({ approved: false, reason: 'the view was closed' })
      appApprovals.settleAll({ approved: false, reason: 'the view was closed' })
      questionQueue.cancel()
    },
    [settleAll, appApprovals, questionQueue],
  )

  // `run` calls itself (the follow-up of a run), so it is reached through a ref.
  const runRef = useRef<
    ((goal: string, runOptions?: RunGoalOptions) => Promise<RunResult | undefined>) | undefined
  >(undefined)

  const run = useCallback(
    async (goal: string, runOptions?: RunGoalOptions): Promise<RunResult | undefined> => {
      const agent = agentRef.current
      if (!agent || abortRef.current) return undefined // not ready, or already running
      const controller = new AbortController()
      abortRef.current = controller
      const control = createRunControl()
      controlRef.current = control
      // What the run never showed the agent; read once it is over.
      let left: string[] = []
      // Stopped - here, or from another tab (the run's own result says so).
      let stopped = false
      // Whether it began (its run.start): a run stopped while it only waited began nothing.
      let began = false
      const shownGoal = runOptions?.label ?? goal
      dispatch({ type: 'status', status: 'running' })
      // Shown at once: the run's own turn (`run.start`) comes once it has the session.
      // A message of attachments only has no text to show (`label: ''`): its attachments are it.
      const shownAtAll = Boolean(shownGoal.trim() || runOptions?.attachments?.length)
      if (shownAtAll) {
        dispatch({
          type: 'submitted',
          goal: shownGoal,
          ...(runOptions?.attachments?.length ? { attachments: runOptions.attachments } : {}),
        })
      }
      try {
        const result = await agent.run(goal, {
          signal: controller.signal,
          control,
          sessionId: sessionRef.current,
          ...(runOptions?.images?.length ? { images: runOptions.images } : {}),
          ...(runOptions?.files?.length ? { files: runOptions.files } : {}),
          onEvent: (event) => {
            const start = event.type === 'run.start'
            // From here the session is this run's: whatever the run before it still sends is late.
            if (start) {
              startedRef.current = true
              began = true
            }
            const shown =
              start && runOptions?.label !== undefined
                ? { ...event, goal: runOptions.label }
                : event
            dispatch({
              type: 'event',
              event: shown,
              maxEvents: optionsRef.current.maxEvents,
              at: Date.now(),
              // What the user sent waits with the run: shown as queued meanwhile.
              ...(event.type === 'session.busy' && shownAtAll
                ? {
                    goal:
                      shownGoal.trim() ||
                      (runOptions?.attachments ?? []).map((a) => a.name).join(', '),
                  }
                : {}),
              ...(start && runOptions?.attachments?.length
                ? { attachments: runOptions.attachments }
                : {}),
            })
            try {
              optionsRef.current.onEvent?.(event)
            } catch {
              /* a bad host handler must not break the run */
            }
          },
        })
        left = result.undelivered ?? []
        stopped = result.stopped
        return result
      } catch (err) {
        left = control.pending()
        dispatch({
          type: 'event',
          event: { type: 'error', phase: 'run', error: errMessage(err) },
          maxEvents: optionsRef.current.maxEvents,
        })
        return undefined
      } finally {
        abortRef.current = undefined
        startedRef.current = false
        controlRef.current = undefined
        settleAll({ approved: false, reason: 'the run ended' })
        // A question the core still had open is no one's now (the core stopped waiting already).
        questionQueue.cancel()
        // Whatever the agent did meanwhile: rebuilt, still building, or gone.
        dispatch({ type: 'status', ...buildStatusRef.current })
        // Stopped while it waited for the session: what the user sent goes back to them.
        if (stopped && !began && shownGoal.trim()) left = [shownGoal, ...left]
        if (left.length > 0) {
          if (!controller.signal.aborted && !stopped && optionsRef.current.followUp !== false) {
            // Said too late for this run: just send it next.
            dispatch({ type: 'undelivered', texts: [] })
            void runRef.current?.(left.join('\n\n'))
          } else {
            dispatch({ type: 'undelivered', texts: left })
          }
        } else {
          dispatch({ type: 'undelivered', texts: [] })
        }
      }
    },
    [settleAll, questionQueue],
  )
  runRef.current = run

  const send = useCallback((text: string): boolean => controlRef.current?.send(text) ?? false, [])
  // Ids of what this tab sent to another tab's run, while it waits for that tab's answer.
  const remoteSendsRef = useRef(0)
  const sendRemote = useCallback((text: string): boolean => {
    const watch = watchRef.current
    const clean = typeof text === 'string' ? text.trim() : ''
    if (!watch?.state.running || !clean) return false
    // Shown as waiting for that tab until it answers - however long: a tab the browser froze in
    // the background answers when it wakes. Taken there, that run's own `message.queued` (marked
    // from another tab) takes the entry's place. Refused, or that run ended without it: the text
    // comes back here, to be sent again or dropped - and only then, so a message never has two
    // runs. The watch closed (another conversation in view, or the view gone): nothing to offer
    // here, and that tab may still take it.
    const id = `to-other-tab-${(remoteSendsRef.current += 1)}`
    dispatch({ type: 'remote-send', id, text: clean })
    void watch.send(clean).then((ok) => {
      const answer = remoteAnswerOf(ok, watchRef.current === watch)
      dispatch({ type: 'remote-answer', id, text: clean, answer })
    })
    return true
  }, [])
  const stopRemote = useCallback(() => {
    if (watchRef.current?.state.running) void watchRef.current.stop()
  }, [])
  const stopSubagent = useCallback(
    (id: string): boolean => controlRef.current?.stopSubagent(id) ?? false,
    [],
  )
  const sendUndelivered = useCallback(() => {
    const texts = stateRef.current.undelivered
    if (texts.length === 0) return
    dispatch({ type: 'undelivered', texts: [] })
    void runRef.current?.(texts.join('\n\n'))
  }, [])
  const discardUndelivered = useCallback(() => dispatch({ type: 'undelivered', texts: [] }), [])

  const stop = useCallback(() => {
    // The run's signal first: the core ends a question's wait as stopped, then nobody is asked.
    abortRef.current?.abort()
    settleAll({ approved: false, reason: 'stopped by the user' })
    questionQueue.cancel()
  }, [settleAll, questionQueue])

  const answerQuestion = useCallback(
    (id: string, answer: AskUserAnswer): boolean => questionQueue.answer(id, answer),
    [questionQueue],
  )

  const reset = useCallback(() => {
    dispatch({ type: 'reset' })
    // "New conversation" means the agent forgets it too, not just the view.
    void configRef.current.memory?.clear(sessionRef.current).catch(() => {})
  }, [])

  const loadChat = useCallback(
    (chat: { sessionId: string; messages?: ChatMessage[]; totalUsage?: IUsage }) => {
      abortRef.current?.abort()
      sessionRef.current = chat.sessionId
      setSessionId(chat.sessionId)
      dispatch({ type: 'load', messages: chat.messages ?? [], totalUsage: chat.totalUsage })
    },
    [],
  )

  const forgetSkill = useCallback(async (name: string): Promise<boolean> => {
    const agent = agentRef.current
    if (!agent) return false
    return agent.forgetSkill(name, (event) =>
      dispatch({ type: 'event', event, maxEvents: optionsRef.current.maxEvents, at: Date.now() }),
    )
  }, [])

  // The waiting request with this id - the run's or an app's.
  const approve = useCallback(
    (id: string, opts?: ApproveOptions) => {
      if (!approvals.approve(id, { remember: opts?.remember })) {
        appApprovals.approve(id, { remember: opts?.remember })
      }
    },
    [approvals, appApprovals],
  )

  const deny = useCallback(
    (id: string, reason?: string) => {
      if (!approvals.deny(id, reason)) appApprovals.deny(id, reason)
    },
    [approvals, appApprovals],
  )

  const approveAppToolCall = useCallback(
    async ({ frame, ...call }: AppToolCall, signal?: AbortSignal): Promise<void> => {
      const agent = agentRef.current
      if (!agent) throw new Error('The agent is not ready')
      // An older core has no gate for apps: refuse rather than let the call through.
      if (typeof agent.approveAppToolCall !== 'function') {
        throw new Error('This version of @dudko.dev/agent-web cannot ask about an app’s calls')
      }
      await agent.approveAppToolCall(
        call,
        (event) => {
          // Decided (or given up on): nothing waits on the answer any more. The queue drops a
          // request whose signal aborted; this also covers a core that sends no signal.
          if (event.type === 'tool.approval-resolved')
            appApprovals.deny(event.id, 'no longer asked')
          dispatch({
            type: 'event',
            // The frame that asked rides on the request's `app`: drawn with that frame.
            event:
              frame !== undefined && event.type === 'tool.approval-requested' && event.app
                ? ({ ...event, app: { ...event.app, frame } } as AgentEvent)
                : event,
            maxEvents: optionsRef.current.maxEvents,
            at: Date.now(),
          })
        },
        signal,
        { remembered: optionsRef.current.appToolGrants ?? pageAppToolGrants },
      )
    },
    [],
  )

  const sampleForApp = useCallback(
    async (
      request: AppSamplingRequest,
      approve: (view: AppSamplingView) => Promise<boolean>,
      signal?: AbortSignal,
    ): Promise<AppSamplingResult> => {
      const agent = agentRef.current
      if (!agent) throw new Error('The agent is not ready')
      // An older core cannot: refuse rather than answer without the core's checks.
      if (typeof agent.sampleForApp !== 'function') {
        throw new Error('This version of @dudko.dev/agent-web cannot answer an app’s sampling')
      }
      return agent.sampleForApp(request, {
        approve,
        ...(signal ? { signal } : {}),
        sessionId: sessionRef.current,
        // The only event: its tokens (phase 'app'). The answer is never dispatched.
        onEvent: (event) =>
          dispatch({
            type: 'event',
            event,
            maxEvents: optionsRef.current.maxEvents,
            at: Date.now(),
          }),
      })
    },
    [],
  )

  const compact = useCallback(async (): Promise<CompactResult | undefined> => {
    const agent = agentRef.current
    if (!agent) return undefined
    const result = await agent.compact({ sessionId: sessionRef.current })
    if (result.compacted) {
      dispatch({
        type: 'event',
        event: {
          type: 'context.compacted',
          scope: 'history',
          beforeTokens: result.beforeTokens,
          afterTokens: result.afterTokens,
        },
        maxEvents: optionsRef.current.maxEvents,
        at: Date.now(),
      })
    }
    return result
  }, [])

  // Another tab's run of this conversation counts as running here: the composer steers it, Stop
  // stops it, and nothing else starts the session meanwhile.
  const remoteRunning = state.remote?.running === true
  return {
    ...state,
    // `running` over ready / idle only: a build in progress or an error stays visible.
    status: agentStatusOf(state),
    run,
    stop,
    stopRemote,
    send,
    sendRemote,
    stopSubagent,
    forgetSkill,
    sendUndelivered,
    discardUndelivered,
    reset,
    reload,
    agent: agentRef.current,
    isRunning: state.status === 'running' || remoteRunning,
    isReady: state.status === 'ready' && !remoteRunning,
    // Another tab's consent requests are answered there, never here.
    pendingApprovals: pendingApprovalsOf(state),
    approve,
    deny,
    pendingQuestions,
    answerQuestion,
    approvalMode,
    setApprovalMode,
    approveAppToolCall,
    sampleForApp,
    compact,
    sessionId,
    loadChat,
  }
}
