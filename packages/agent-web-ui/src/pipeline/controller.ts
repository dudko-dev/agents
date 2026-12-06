import {
  createPipeline,
  createPipelineControl,
  nodeResolver,
  PipelineNodeError,
  validatePipeline,
  type AgentEvent,
  type AgentEventHandler,
  type NodeResolverOptions,
  type Pipeline,
  type PipelineControl,
  type PipelineDefinition,
  type PipelineNodeRunner,
  type PipelineOptions,
  type PipelineResult,
  type PipelineStart,
  type PipelineValidation,
} from '@dudko.dev/agent-web'
import { errMessage } from '../util.js'
import type { PipelineLabels } from './labels.js'
import {
  createInitialPipelineState,
  pipelineStateReducer,
  type PipelineAction,
  type PipelineUiState,
} from './state.js'

// A pipeline run as a store, for any front end: the core's `createPipeline` built from a
// definition, run, paused, resumed and steered, its events folded by `pipelineStateReducer` into
// one snapshot. React's `usePipeline` is this controller and `useSyncExternalStore`; the Vue,
// Angular and Svelte bindings create one, subscribe, show its snapshot and call its methods. A
// change to what a pipeline run does in a view is made HERE (tests/pipeline-controller.test.ts),
// never in one binding.

export interface PipelineRunControllerOptions {
  /**
   * The agent config of a node - the core's seam. Give this, or the registries below (they are
   * passed to the core's `nodeResolver`), or `runNode`.
   */
  resolveNode?: PipelineOptions['resolveNode']
  /** With registries: the config every node starts from. */
  base?: NodeResolverOptions['base']
  /** What the names in the definition stand for. A name that is not here fails its node. */
  models?: NodeResolverOptions['models']
  skills?: NodeResolverOptions['skills']
  tools?: NodeResolverOptions['tools']
  mcpServers?: NodeResolverOptions['mcpServers']
  configure?: NodeResolverOptions['configure']
  /** Run a node yourself: the pipeline then only schedules (a test, a mock, a custom runner). */
  runNode?: PipelineNodeRunner<AgentEvent>
  /**
   * The core's check after a node's agent answered (`checkNode`): what it still lacks, as facts
   * you verified (a file it had to write that is not there). The node is asked again with them
   * (`checkRetries`, default 1), then they go under its output.
   */
  checkNode?: PipelineOptions['checkNode']
  checkRetries?: PipelineOptions['checkRetries']
  /** Every raw event, after the reducer folded it. */
  onEvent?: AgentEventHandler
}

export interface PipelineControllerRunOptions {
  /** Start at this node, handed these outputs, instead of the entry (run again from a node). */
  start?: PipelineStart
}

/** What a pipeline run looks like right now: the reducer's state and the run's own flags. */
export interface PipelineRunSnapshot extends PipelineUiState {
  /** Paused (asked to hold before the next step). */
  paused: boolean
  /** The nodes waiting at the pause right now. */
  held: string[]
  isRunning: boolean
  /** The definition, checked by the core: `ok`, `errors`, `warnings`. */
  validation: PipelineValidation
  /** What the last finished run returned. */
  result: PipelineResult | undefined
}

export interface PipelineRunActions {
  /**
   * Run the pipeline on a request. Resolves with the result, or `undefined` when it could not
   * start (a run in flight, an invalid definition) or a node failed - then see `error`.
   */
  run: (
    input: string,
    options?: PipelineControllerRunOptions,
  ) => Promise<PipelineResult | undefined>
  /** Abort the run in flight; it ends with `stoppedBy: 'aborted'`. */
  stop: () => void
  /** Forget the last run (statuses, outputs, the result). Nothing while a run goes on. */
  reset: () => void
  /**
   * Hold the run before its next step: the steps at work finish, the next waits (`held`) until
   * `resume`. Nothing when no run goes on. (The core's `beforeNode`.)
   */
  pause: () => void
  /**
   * Let the held steps start; a `note` goes under each one's request, for that visit only. Resumed
   * before any step was held (the steps at work still finishing), the note goes to the next one.
   * Nothing outside a run.
   */
  resume: (note?: string) => void
  /**
   * A message to the steps at work (or one node's: `nodeId`), taken between their agent's steps.
   * `false`: no step at work took it. (The core's `createPipelineControl`.)
   */
  send: (text: string, nodeId?: string) => boolean
}

export interface PipelineRunController extends PipelineRunActions {
  /** The snapshot: frozen, the same object until something changes, a new one after. */
  getSnapshot: () => PipelineRunSnapshot
  /** Called after every change (never at once); returns the unsubscribe. */
  subscribe: (listener: () => void) => () => void
  /**
   * The latest definition and options. A new definition object is checked again (listeners hear
   * of it a microtask later); the built pipeline is made again at the next run when the
   * definition or one of the options it is built from is a new object. `onEvent` is read at
   * each event.
   */
  update: (definition: PipelineDefinition, options?: PipelineRunControllerOptions) => void
  /**
   * The end: the run in flight aborted, the held steps let go, the built pipeline closed, the
   * listeners dropped, the snapshot frozen. A run that was in flight still resolves.
   */
  dispose: () => void
  readonly disposed: boolean
}

const freezeSnapshot = (snapshot: PipelineRunSnapshot): PipelineRunSnapshot => {
  Object.freeze(snapshot.held)
  return Object.freeze(snapshot)
}

/** The snapshot before any run: what a view shows before (or without) a controller. */
export const createInitialPipelineRunSnapshot = (
  definition: PipelineDefinition,
): PipelineRunSnapshot =>
  freezeSnapshot({
    ...createInitialPipelineState(),
    paused: false,
    held: [],
    isRunning: false,
    validation: validatePipeline(definition),
    result: undefined,
  })

/**
 * The core's `createPipeline` as a store: builds the pipeline from a definition (at the first
 * run, again when the definition or what it is built from changes), runs it, and folds its events
 * into a {@link PipelineRunSnapshot} (per-node status and visits, which edges fired, what each
 * node's agent is doing, outputs, usage, the pause).
 *
 * ```ts
 * const pipeline = createPipelineRunController(definition, { base: { model, credentials } })
 * pipeline.subscribe(() => draw(pipeline.getSnapshot()))
 * await pipeline.run('Write the release notes')
 * pipeline.dispose()
 * ```
 *
 * The node agents live as long as the definition and the options stay the same objects, so keep
 * them referentially stable for a node to remember across runs.
 */
export const createPipelineRunController = (
  initialDefinition: PipelineDefinition,
  initialOptions: PipelineRunControllerOptions = {},
): PipelineRunController => {
  let definition = initialDefinition
  let options = initialOptions
  let validation = validatePipeline(definition)
  let state: PipelineUiState = createInitialPipelineState()
  let result: PipelineResult | undefined
  let paused = false
  let held: string[] = []
  let snapshot: PipelineRunSnapshot | undefined
  let disposed = false
  const listeners = new Set<() => void>()

  let built: { pipeline: Pipeline; key: unknown[] } | undefined
  let abort: AbortController | undefined
  let running = false
  let control: PipelineControl | undefined
  const waiting = new Map<symbol, { nodeId: string; go: (note?: string) => void }>()
  /** A note given by a `resume` while nothing was held yet: it goes to the next step that starts. */
  let pendingNote: string | undefined

  const changed = (): void => {
    snapshot = undefined
    for (const listener of [...listeners]) {
      // A listener that throws must not keep the others from hearing of the change.
      try {
        listener()
      } catch (err) {
        queueMicrotask(() => {
          throw err
        })
      }
    }
  }
  /** Folds the actions in one go: the listeners hear once, of where they lead. */
  const dispatch = (...actions: PipelineAction[]): void => {
    if (disposed) return
    const next = actions.reduce(pipelineStateReducer, state)
    if (next === state) return
    state = next
    changed()
  }
  const setPaused = (value: boolean): void => {
    if (disposed || paused === value) return
    paused = value
    changed()
  }
  const showHeld = (): void => {
    if (disposed) return
    held = [...waiting.values()].map((w) => w.nodeId)
    changed()
  }

  /** The core's `beforeNode`: through at once, or held until `resume` (a stop ends the wait). */
  const gate = (
    { nodeId }: { nodeId: string },
    signal: AbortSignal,
  ): Promise<string | undefined> | string | undefined => {
    if (!paused) {
      const note = pendingNote
      pendingNote = undefined
      return note
    }
    return new Promise<string | undefined>((resolve) => {
      const key = Symbol(nodeId)
      const done = (note?: string) => {
        signal.removeEventListener('abort', stopped)
        waiting.delete(key)
        showHeld()
        resolve(note)
      }
      const stopped = () => done()
      signal.addEventListener('abort', stopped, { once: true })
      waiting.set(key, { nodeId, go: done })
      showHeld()
    })
  }

  const close = (): void => {
    const before = built
    built = undefined
    void before?.pipeline.close().catch(() => {})
  }

  const run: PipelineRunActions['run'] = async (input, runOptions) => {
    if (running || disposed) return undefined
    const def = definition
    const opts = options
    const checked = validation
    // The last result goes with the run that starts (one change: `run.start` always is one).
    result = undefined
    dispatch({ type: 'run.start', input })
    if (!checked.ok) {
      dispatch({
        type: 'run.error',
        error: checked.errors.map((e) => e.message).join('; '),
        nodeId: checked.errors.find((e) => e.nodeId)?.nodeId,
      })
      return undefined
    }
    running = true
    // A run starts with no note of an earlier one.
    pendingNote = undefined
    const aborter = new AbortController()
    abort = aborter
    const talk = createPipelineControl()
    control = talk
    // The run's end (`pipeline.finished`) is folded together with its result: a view must never
    // see a run that is done and has no answer yet (the answer comes with the result).
    let finished: PipelineAction | undefined
    try {
      const key = [
        def,
        opts.resolveNode,
        opts.runNode,
        opts.base,
        opts.models,
        opts.skills,
        opts.tools,
        opts.mcpServers,
        opts.configure,
        opts.checkNode,
        opts.checkRetries,
      ]
      if (!built || built.key.some((value, i) => value !== key[i])) {
        close()
        const resolveNode =
          opts.resolveNode ??
          (opts.base
            ? nodeResolver({
                base: opts.base,
                models: opts.models,
                skills: opts.skills,
                tools: opts.tools,
                mcpServers: opts.mcpServers,
                configure: opts.configure,
              })
            : undefined)
        built = {
          key,
          pipeline: createPipeline(def, {
            runNode: opts.runNode,
            resolveNode,
            ...(opts.checkNode ? { checkNode: opts.checkNode } : {}),
            ...(opts.checkRetries !== undefined ? { checkRetries: opts.checkRetries } : {}),
          }),
        }
      }
      const done = await built.pipeline.run({
        input,
        signal: aborter.signal,
        beforeNode: gate,
        control: talk,
        ...(runOptions?.start ? { start: runOptions.start } : {}),
        onEvent: (event) => {
          // The host's clock, for the visits' times (the reducer has none of its own).
          const action: PipelineAction = { type: 'event', event, at: Date.now() }
          if (event.type === 'pipeline.finished') finished = action
          else dispatch(action)
          if (!disposed) options.onEvent?.(event)
        },
      })
      if (!disposed) result = done
      dispatch(...(finished ? [finished] : []), { type: 'run.result', result: done })
      return done
    } catch (err) {
      dispatch(...(finished ? [finished] : []), {
        type: 'run.error',
        error: errMessage(err),
        nodeId: err instanceof PipelineNodeError ? err.nodeId : undefined,
      })
      return undefined
    } finally {
      running = false
      if (abort === aborter) abort = undefined
      if (control === talk) control = undefined
      // A run that ended (stopped, failed, done) is not paused any more.
      pendingNote = undefined
      setPaused(false)
    }
  }

  const pause = (): void => {
    if (!running) return
    setPaused(true)
  }
  const resume = (note?: string): void => {
    // Outside a run there is nothing to resume - and a note kept now would reach the NEXT run.
    if (!running) return
    setPaused(false)
    const at = [...waiting.values()]
    // Resumed before the steps at work finished: the note is kept for the next step that starts.
    if (!at.length) pendingNote = note?.trim() ? note : undefined
    for (const w of at) w.go(note)
  }
  const send = (text: string, nodeId?: string): boolean =>
    control?.send(text, nodeId !== undefined ? { nodeId } : undefined) ?? false
  const stop = (): void => abort?.abort()
  const reset = (): void => {
    if (running || disposed) return
    const had = result !== undefined
    result = undefined
    const before = state
    dispatch({ type: 'reset' })
    if (had && state === before) changed()
  }

  let told = false
  const update: PipelineRunController['update'] = (next, nextOptions) => {
    if (disposed) return
    if (nextOptions) options = nextOptions
    if (next === definition) return
    definition = next
    validation = validatePipeline(next)
    snapshot = undefined
    // A microtask later: a view may call this while it draws (React's render), and reads the new
    // snapshot right away; the listeners hear of it after.
    if (told) return
    told = true
    queueMicrotask(() => {
      told = false
      if (!disposed) changed()
    })
  }

  const dispose = (): void => {
    if (disposed) return
    // Quiet first: what the abort lets go (the held steps, the run's end) changes nothing seen.
    disposed = true
    listeners.clear()
    abort?.abort()
    // The pipeline's agents are closed.
    close()
  }

  return {
    getSnapshot: () =>
      (snapshot ??= freezeSnapshot({
        ...state,
        paused,
        held,
        isRunning: state.status === 'running',
        validation,
        result,
      })),
    subscribe: (listener) => {
      if (disposed) return () => {}
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    update,
    dispose,
    get disposed() {
      return disposed
    },
    run,
    stop,
    reset,
    pause,
    resume,
    send,
  }
}

/** The tone of the run bar's status pill: one of the design system's status badges. */
export type PipelineRunTone =
  'idle' | 'running' | 'pausing' | 'paused' | 'done' | 'failed' | 'stopped' | 'limit'

/** What the run bar's status pill shows: its tone (`awr-pipeline__status--<tone>`) and its text. */
export interface PipelineRunBarStatus {
  tone: PipelineRunTone
  text: string
}

/**
 * The run bar's status pill for a run: Running, Pausing (the steps at work finish first), Paused
 * before the held steps (by name), Finished, Failed, Stopped, Stopped at a limit; `undefined` before
 * the first run. Framework-free: the React editor (and so `<dd-pipeline-editor>`) draws it.
 */
export const pipelineRunBarStatus = (
  run: Pick<PipelineUiState, 'status'> &
    Partial<Pick<PipelineUiState, 'capped' | 'runs'>> & {
      paused?: boolean
      held?: readonly string[]
    },
  labels: Pick<PipelineLabels, 'runStatus' | 'limitStatus' | 'pausing' | 'pausedBefore'>,
  nameOf: (nodeId: string) => string = (id) => id,
): PipelineRunBarStatus | undefined => {
  if (run.status === 'idle') return undefined
  if (run.status === 'running' && run.paused) {
    const held = run.held ?? []
    return held.length
      ? { tone: 'paused', text: labels.pausedBefore(held.map(nameOf).join(', ')) }
      : { tone: 'pausing', text: labels.pausing }
  }
  if (run.capped && run.status !== 'running') {
    return {
      tone: 'limit',
      text: run.status === 'done' ? labels.limitStatus : labels.runStatus[run.status],
    }
  }
  return { tone: run.status, text: labels.runStatus[run.status] }
}
