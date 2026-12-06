import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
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
import { errMessage } from '@dudko.dev/agent-web-ui'
import {
  createInitialPipelineState,
  pipelineStateReducer,
  type PipelineUiState,
} from '@dudko.dev/agent-web-ui/pipeline'

export interface UsePipelineOptions {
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

export interface UsePipelineRunOptions {
  /** Start at this node, handed these outputs, instead of the entry (run again from a node). */
  start?: PipelineStart
}

export interface UsePipelineReturn extends PipelineUiState {
  /**
   * Run the pipeline on a request. Resolves with the result, or `undefined` when it could not
   * start (a run in flight, an invalid definition) or a node failed - then see `error`.
   */
  run: (input: string, options?: UsePipelineRunOptions) => Promise<PipelineResult | undefined>
  /** Abort the run in flight; it ends with `stoppedBy: 'aborted'`. */
  stop: () => void
  /** Forget the last run (statuses, outputs, the result). */
  reset: () => void
  /**
   * Hold the run before its next step: the steps at work finish, the next waits (`held`) until
   * `resume`. Nothing when no run goes on. (The core's `beforeNode`.)
   */
  pause: () => void
  /**
   * Let the held steps start; a `note` goes under each one's request, for that visit only. Resumed
   * before any step was held (the steps at work still finishing), the note goes to the next one.
   */
  resume: (note?: string) => void
  /** Paused (asked to hold before the next step). */
  paused: boolean
  /** The nodes waiting at the pause right now. */
  held: string[]
  /**
   * A message to the steps at work (or one node's: `nodeId`), taken between their agent's steps.
   * `false`: no step at work took it. (The core's `createPipelineControl`.)
   */
  send: (text: string, nodeId?: string) => boolean
  isRunning: boolean
  /** The definition, checked by the core: `ok`, `errors`, `warnings`. */
  validation: PipelineValidation
  /** What the last finished run returned. */
  result: PipelineResult | undefined
}

/**
 * The React binding of the core's `createPipeline`: builds the pipeline from a definition,
 * runs it, and folds its events into a renderable {@link PipelineUiState} (per-node status and
 * visits, which edges fired, what each node's agent is doing, outputs, usage).
 *
 * ```tsx
 * const pipeline = usePipeline(definition, { base: { model, credentials }, tools: { files } })
 * // <PipelineEditor value={definition} onChange={setDefinition} controller={pipeline} />
 * ```
 *
 * The node agents live as long as the definition and the options stay the same objects, so
 * keep them referentially stable (`useMemo`) for a node to remember across runs.
 */
export const usePipeline = (
  definition: PipelineDefinition,
  options: UsePipelineOptions = {},
): UsePipelineReturn => {
  const [state, dispatch] = useReducer(pipelineStateReducer, undefined, createInitialPipelineState)
  const validation = useMemo(() => validatePipeline(definition), [definition])

  const latest = useRef({ definition, options, validation })
  latest.current = { definition, options, validation }
  const built = useRef<{ pipeline: Pipeline; key: unknown[] } | undefined>(undefined)
  const controller = useRef<AbortController | undefined>(undefined)
  const result = useRef<PipelineResult | undefined>(undefined)
  const running = useRef(false)
  const mounted = useRef(true)
  const [paused, setPaused] = useState(false)
  const [held, setHeld] = useState<string[]>([])
  const pausedRef = useRef(false)
  const waiting = useRef(new Map<symbol, { nodeId: string; go: (note?: string) => void }>())
  const control = useRef<PipelineControl | undefined>(undefined)
  /** A note given by a `resume` while nothing was held yet: it goes to the next step that starts. */
  const pendingNote = useRef<string | undefined>(undefined)
  const showHeld = useCallback(() => {
    if (mounted.current) setHeld([...waiting.current.values()].map((w) => w.nodeId))
  }, [])
  /** The core's `beforeNode`: through at once, or held until `resume` (a stop ends the wait). */
  const gate = useCallback(
    (
      { nodeId }: { nodeId: string },
      signal: AbortSignal,
    ): Promise<string | undefined> | string | undefined => {
      if (!pausedRef.current) {
        const note = pendingNote.current
        pendingNote.current = undefined
        return note
      }
      return new Promise<string | undefined>((resolve) => {
        const key = Symbol(nodeId)
        const done = (note?: string) => {
          signal.removeEventListener('abort', stopped)
          waiting.current.delete(key)
          showHeld()
          resolve(note)
        }
        const stopped = () => done()
        signal.addEventListener('abort', stopped, { once: true })
        waiting.current.set(key, { nodeId, go: done })
        showHeld()
      })
    },
    [showHeld],
  )

  const close = useCallback(() => {
    const before = built.current
    built.current = undefined
    void before?.pipeline.close().catch(() => {})
  }, [])

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      controller.current?.abort()
      close()
    }
  }, [close])

  const run = useCallback(
    async (
      input: string,
      runOptions?: UsePipelineRunOptions,
    ): Promise<PipelineResult | undefined> => {
      if (running.current) return undefined
      const { definition: def, options: opts, validation: checked } = latest.current
      dispatch({ type: 'run.start', input })
      result.current = undefined
      if (!checked.ok) {
        dispatch({
          type: 'run.error',
          error: checked.errors.map((e) => e.message).join('; '),
          nodeId: checked.errors.find((e) => e.nodeId)?.nodeId,
        })
        return undefined
      }
      running.current = true
      // A run starts with no note of an earlier one.
      pendingNote.current = undefined
      const abort = new AbortController()
      controller.current = abort
      const talk = createPipelineControl()
      control.current = talk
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
        if (!built.current || built.current.key.some((value, i) => value !== key[i])) {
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
          built.current = {
            key,
            pipeline: createPipeline(def, {
              runNode: opts.runNode,
              resolveNode,
              ...(opts.checkNode ? { checkNode: opts.checkNode } : {}),
              ...(opts.checkRetries !== undefined ? { checkRetries: opts.checkRetries } : {}),
            }),
          }
        }
        const done = await built.current.pipeline.run({
          input,
          signal: abort.signal,
          beforeNode: gate,
          control: talk,
          ...(runOptions?.start ? { start: runOptions.start } : {}),
          onEvent: (event) => {
            // The host's clock, for the visits' times (the reducer has none of its own).
            if (mounted.current) dispatch({ type: 'event', event, at: Date.now() })
            latest.current.options.onEvent?.(event)
          },
        })
        result.current = done
        if (mounted.current) dispatch({ type: 'run.result', result: done })
        return done
      } catch (err) {
        if (mounted.current) {
          dispatch({
            type: 'run.error',
            error: errMessage(err),
            nodeId: err instanceof PipelineNodeError ? err.nodeId : undefined,
          })
        }
        return undefined
      } finally {
        running.current = false
        if (controller.current === abort) controller.current = undefined
        if (control.current === talk) control.current = undefined
        // A run that ended (stopped, failed, done) is not paused any more.
        pausedRef.current = false
        pendingNote.current = undefined
        if (mounted.current) setPaused(false)
      }
    },
    [close, gate],
  )

  const pause = useCallback(() => {
    if (!running.current) return
    pausedRef.current = true
    setPaused(true)
  }, [])
  const resume = useCallback((note?: string) => {
    // Outside a run there is nothing to resume - and a note kept now would reach the NEXT run.
    if (!running.current) return
    pausedRef.current = false
    setPaused(false)
    const held = [...waiting.current.values()]
    // Resumed before the steps at work finished: the note is kept for the next step that starts.
    if (!held.length) pendingNote.current = note?.trim() ? note : undefined
    for (const w of held) w.go(note)
  }, [])
  const send = useCallback(
    (text: string, nodeId?: string) =>
      control.current?.send(text, nodeId !== undefined ? { nodeId } : undefined) ?? false,
    [],
  )

  const stop = useCallback(() => controller.current?.abort(), [])
  const reset = useCallback(() => {
    if (running.current) return
    result.current = undefined
    dispatch({ type: 'reset' })
  }, [])

  return {
    ...state,
    run,
    stop,
    reset,
    pause,
    resume,
    paused,
    held,
    send,
    isRunning: state.status === 'running',
    validation,
    result: result.current,
  }
}
