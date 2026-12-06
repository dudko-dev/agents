import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { PipelineDefinition, PipelineResult, PipelineValidation } from '@dudko.dev/agent-web'
import {
  createPipelineRunController,
  type PipelineControllerRunOptions,
  type PipelineRunActions,
  type PipelineRunController,
  type PipelineRunControllerOptions,
  type PipelineUiState,
} from '@dudko.dev/agent-web-ui/pipeline'

/** The run controller's options (`@dudko.dev/agent-web-ui/pipeline`'s `PipelineRunControllerOptions`). */
export interface UsePipelineOptions extends PipelineRunControllerOptions {}

export interface UsePipelineRunOptions extends PipelineControllerRunOptions {}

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
 * It is `@dudko.dev/agent-web-ui/pipeline`'s `createPipelineRunController` and React: the
 * controller is given the latest definition and options at every render, read through
 * `useSyncExternalStore`, and disposed when the component unmounts (the run aborted, the node
 * agents closed; StrictMode's second mount gets a new one). The methods keep their identity.
 *
 * The node agents live as long as the definition and the options stay the same objects, so
 * keep them referentially stable (`useMemo`) for a node to remember across runs.
 */
export const usePipeline = (
  definition: PipelineDefinition,
  options: UsePipelineOptions = {},
): UsePipelineReturn => {
  const current = useRef<PipelineRunController | undefined>(undefined)
  current.current ??= createPipelineRunController(definition, options)
  const [controller, setController] = useState(current.current)
  // The latest definition and options, as the render gives them: `run` reads them, and the new
  // definition's check is in the snapshot this render reads (the listeners hear a microtask later).
  current.current.update(definition, options)

  const latest = useRef({ definition, options })
  latest.current = { definition, options }
  useEffect(() => {
    // StrictMode's second mount, or a remount: the disposed controller is replaced.
    if (current.current!.disposed) {
      current.current = createPipelineRunController(
        latest.current.definition,
        latest.current.options,
      )
      setController(current.current)
    }
    const made = current.current!
    return () => made.dispose()
  }, [])

  const subscribe = useCallback(
    (listener: () => void) => controller.subscribe(listener),
    [controller],
  )
  const read = () => controller.getSnapshot()
  const snapshot = useSyncExternalStore(subscribe, read, read)

  const [actions] = useState((): PipelineRunActions => ({
    run: (input, runOptions) => current.current!.run(input, runOptions),
    stop: () => current.current!.stop(),
    reset: () => current.current!.reset(),
    pause: () => current.current!.pause(),
    resume: (note) => current.current!.resume(note),
    send: (text, nodeId) => current.current!.send(text, nodeId),
  }))

  return { ...snapshot, ...actions }
}
