// `@dudko.dev/agent-web-svelte/pipeline`: a pipeline run as a Svelte store. A THIN binding of
// `@dudko.dev/agent-web-ui/pipeline`'s `createPipelineRunController` (the core's `createPipeline`
// built from a definition, its events folded, run / stop / pause / resume / send) with the same
// store contract and lifecycle as `createAgent`. Its own entry: it imports the core's pipeline API
// (through the ui package), which a chat does not need. The editor is `<dd-pipeline-editor>`
// (`@dudko.dev/agent-web-element/pipeline`).
import type { PipelineDefinition, PipelineResult, PipelineValidation } from '@dudko.dev/agent-web'
import {
  createInitialPipelineRunSnapshot,
  createPipelineRunController,
  type PipelineRunActions,
  type PipelineRunController,
  type PipelineRunControllerOptions,
  type PipelineRunSnapshot,
} from '@dudko.dev/agent-web-ui/pipeline'
import { controllerStore, type Readable } from './store.js'

export type { Readable } from './store.js'
export type {
  PipelineControllerRunOptions,
  PipelineRunActions,
  PipelineRunControllerOptions,
  PipelineRunSnapshot,
  PipelineUiState,
  PipelineNodeView,
} from '@dudko.dev/agent-web-ui/pipeline'
export { pipelineNodeView } from '@dudko.dev/agent-web-ui/pipeline'

/**
 * The run controller's options: the registries a definition's names resolve to (`base`,
 * `models`, `skills`, `tools`, `mcpServers`, `configure`), or `resolveNode` / `runNode`,
 * `checkNode` / `checkRetries`, `onEvent`. Read at the next run.
 */
export type CreatePipelineOptions = PipelineRunControllerOptions

/**
 * What `createPipeline` returns: a readable store of the run's snapshot (`$pipeline`: the
 * reducer's `PipelineUiState` plus `paused`, `held`, `isRunning`, `validation`, `result` - also
 * what `<dd-pipeline-editor>`'s `state` takes), the controller's methods (plain functions),
 * derived stores, `select`, `update` and `destroy`.
 */
export interface PipelineStore extends Readable<PipelineRunSnapshot>, PipelineRunActions {
  /** `idle` | `running` | `done` | `failed` | `stopped`. */
  readonly status: Readable<PipelineRunSnapshot['status']>
  readonly isRunning: Readable<boolean>
  /** Asked to hold before the next step (`pause`), until `resume`. */
  readonly paused: Readable<boolean>
  /** The nodes waiting at the pause right now. */
  readonly held: Readable<string[]>
  /** The definition, checked by the core. */
  readonly validation: Readable<PipelineValidation>
  /** What the last finished run returned. */
  readonly result: Readable<PipelineResult | undefined>
  /** A store of one part of the snapshot: `run` only when `pick`'s result changes. */
  select: <T>(pick: (snapshot: PipelineRunSnapshot) => T) => Readable<T>
  /**
   * Take a new definition (and, when given, new options - they replace the old ones whole). A
   * NEW definition object is checked again and the next run is built from it; the same object
   * only applies the options. Call it with the latest definition whenever it may have changed
   * (`$effect`, `$:`).
   */
  update: (definition: PipelineDefinition, options?: CreatePipelineOptions) => void
  /** End the store for good: the run aborted, the node agents closed, every method a no-op. */
  destroy: () => void
  /** Whether `destroy` was called. */
  readonly destroyed: boolean
}

/**
 * A pipeline run as a Svelte store. Nothing is made until the store has a subscriber: the
 * controller is made a microtask after the first subscriber arrives and disposed a microtask
 * after the last one leaves (its run aborted) - so a component that reads `$pipeline` owns it; a
 * server render makes none. Until there is a controller, `run` resolves with `undefined` and the
 * other methods do nothing.
 *
 * ```svelte
 * <script>
 *   import { createPipeline } from '@dudko.dev/agent-web-svelte/pipeline'
 *   const pipeline = createPipeline(definition, { base: { model, credentials } })
 * </script>
 * <!-- The editor's run bar drives it: Run / Stop, Pause / Resume with a note. -->
 * <dd-pipeline-editor value={definition} controller={pipeline}></dd-pipeline-editor>
 * ```
 */
export const createPipeline = (
  definition: PipelineDefinition,
  options: CreatePipelineOptions = {},
): PipelineStore => {
  let latest = definition
  let latestOptions = options
  const store = controllerStore<PipelineRunSnapshot, PipelineRunController>(
    () => createPipelineRunController(latest, latestOptions),
    () => createInitialPipelineRunSnapshot(latest),
  )
  const live = store.live

  const actions: PipelineRunActions = {
    run: async (input, runOptions) => live()?.run(input, runOptions),
    stop: () => live()?.stop(),
    reset: () => live()?.reset(),
    pause: () => live()?.pause(),
    resume: (note) => live()?.resume(note),
    send: (text, nodeId) => live()?.send(text, nodeId) ?? false,
  }

  const update: PipelineStore['update'] = (next, nextOptions) => {
    if (store.destroyed) return
    const changed = next !== latest
    latest = next
    if (nextOptions) latestOptions = nextOptions
    const controller = live()
    if (controller) {
      controller.update(next, latestOptions)
      // Read at once: the controller tells its own listeners a microtask later.
      store.set(controller.getSnapshot())
    } else if (changed) store.set(createInitialPipelineRunSnapshot(next))
  }

  const { select } = store
  return {
    subscribe: store.subscribe,
    ...actions,
    status: select((s) => s.status),
    isRunning: select((s) => s.isRunning),
    paused: select((s) => s.paused),
    held: select((s) => s.held),
    validation: select((s) => s.validation),
    result: select((s) => s.result),
    select,
    update,
    destroy: store.destroy,
    get destroyed() {
      return store.destroyed
    },
  }
}
