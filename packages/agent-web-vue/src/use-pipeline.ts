// `usePipeline` for Vue 3: `@dudko.dev/agent-web-ui/pipeline`'s `createPipelineRunController` and
// Vue's reactivity - nothing else. The controller is the pipeline run (the core's `createPipeline`
// built from the definition, its events folded into a snapshot, run / stop / pause / resume /
// send); this file creates it at the right moment, mirrors its snapshot into a `shallowRef`, hands
// it the latest definition and options, and disposes it with the scope - the same rules as
// `useAgent`. The editor is `<dd-pipeline-editor>` (`@dudko.dev/agent-web-element/pipeline`).
import {
  computed,
  getCurrentInstance,
  getCurrentScope,
  inject,
  onBeforeMount,
  onScopeDispose,
  provide,
  shallowReadonly,
  shallowRef,
  toRaw,
  toValue,
  watch,
  type ComputedRef,
  type InjectionKey,
  type MaybeRefOrGetter,
  type ShallowRef,
} from 'vue'
import type { PipelineDefinition, PipelineResult, PipelineValidation } from '@dudko.dev/agent-web'
import {
  createInitialPipelineRunSnapshot,
  createPipelineRunController,
  type PipelineRunActions,
  type PipelineRunController,
  type PipelineRunControllerOptions,
  type PipelineRunSnapshot,
} from '@dudko.dev/agent-web-ui/pipeline'

/** `usePipeline`'s options: the run controller's (`base`, `models`, `tools`, `runNode`, `onEvent`, …). */
export type UsePipelineOptions = PipelineRunControllerOptions

/** What `usePipeline` returns: the run's state as refs, and the controller's methods. */
export interface UsePipelineReturn extends PipelineRunActions {
  /**
   * Everything a view shows of the run (the controller's snapshot: the reducer's
   * `PipelineUiState` plus `paused`, `held`, `isRunning`, `validation`, `result`) - also what
   * `<dd-pipeline-editor>`'s `state` takes. Read-only; a new frozen object on every change, the
   * same object (and no update) while nothing changes.
   */
  state: Readonly<ShallowRef<PipelineRunSnapshot>>
  /** `'idle' | 'running' | 'done' | 'failed' | 'stopped'`. */
  status: ComputedRef<PipelineRunSnapshot['status']>
  isRunning: ComputedRef<boolean>
  /** Asked to hold before the next step (`pause`), until `resume`. */
  paused: ComputedRef<boolean>
  /** The nodes waiting at the pause right now. */
  held: ComputedRef<string[]>
  /** The definition, checked by the core. */
  validation: ComputedRef<PipelineValidation>
  /** What the last finished run returned. */
  result: ComputedRef<PipelineResult | undefined>
  /**
   * The controller underneath, once it is made (`onBeforeMount`; `undefined` on the server): what
   * `<dd-pipeline-editor>`'s `controller` takes, for its run bar - Run / Stop, Pause / Resume with a
   * note, the run's status - and its results.
   */
  controller: Readonly<ShallowRef<PipelineRunController | undefined>>
}

/** Whether this runs where there is no page: a server render, a test without a DOM. */
const noPage = (): boolean => typeof window === 'undefined'

/**
 * A pipeline run as Vue 3 state. Call it in a component's `setup` (or `<script setup>`) or inside
 * an `effectScope`:
 *
 * - `definition` - a value, a `Ref` or a getter: a new object is checked again (`validation`)
 *   and the next run is built from it; the same object never.
 * - `options` - a value, a `Ref` or a getter: the registries the names resolve to (`base`,
 *   `models`, `skills`, `tools`, `mcpServers`, `configure`), or `resolveNode` / `runNode`, and
 *   `onEvent`. Read at the next run; keep them stable for the node agents to live across runs.
 *
 * The controller is created in `onBeforeMount` in a component (never on the server) and at once in
 * an `effectScope` (only where there is a `window`); until then the state is
 * `createInitialPipelineRunSnapshot(definition)` and the methods do nothing (`run` resolves with
 * `undefined`). It is disposed in `onScopeDispose`: the run aborted, the node agents closed.
 */
export const usePipeline = (
  definition: MaybeRefOrGetter<PipelineDefinition>,
  options: MaybeRefOrGetter<UsePipelineOptions | undefined> = undefined,
): UsePipelineReturn => {
  if (!getCurrentScope())
    throw new Error(
      'usePipeline() needs a component setup() or an effectScope(): it is disposed with it',
    )
  const definitionOf = (): PipelineDefinition => toRaw(toValue(definition))
  const optionsOf = (): UsePipelineOptions => toRaw(toValue(options)) ?? {}

  const state = shallowRef<PipelineRunSnapshot>(createInitialPipelineRunSnapshot(definitionOf()))
  let controller: PipelineRunController | undefined
  const controllerRef = shallowRef<PipelineRunController | undefined>(undefined)
  let disposed = false
  let unsubscribe = (): void => {}

  const start = (): void => {
    if (disposed || controller) return
    const made = createPipelineRunController(definitionOf(), optionsOf())
    controller = made
    controllerRef.value = made
    // A shallowRef set to the same object triggers nothing: no update without a change.
    const read = (): void => {
      state.value = made.getSnapshot()
    }
    unsubscribe = made.subscribe(read)
    read()
  }

  // A new definition object: checked again, read at once (the controller tells its listeners a
  // microtask later). The same object never.
  watch(
    definitionOf,
    (next) => {
      if (!controller) {
        state.value = createInitialPipelineRunSnapshot(next)
        return
      }
      controller.update(next, optionsOf())
      state.value = controller.getSnapshot()
    },
    { flush: 'sync' },
  )
  watch(optionsOf, (next) => controller?.update(definitionOf(), next), { flush: 'sync' })

  if (getCurrentInstance()) onBeforeMount(start)
  else if (!noPage()) start()

  onScopeDispose(() => {
    disposed = true
    unsubscribe()
    controller?.dispose()
  })

  const c = (): PipelineRunController | undefined => controller
  const actions: PipelineRunActions = {
    run: async (input, runOptions) => c()?.run(input, runOptions),
    stop: () => c()?.stop(),
    reset: () => c()?.reset(),
    pause: () => c()?.pause(),
    resume: (note) => c()?.resume(note),
    send: (text, nodeId) => c()?.send(text, nodeId) ?? false,
  }

  return {
    state: shallowReadonly(state) as Readonly<ShallowRef<PipelineRunSnapshot>>,
    status: computed(() => state.value.status),
    isRunning: computed(() => state.value.isRunning),
    paused: computed(() => state.value.paused),
    held: computed(() => state.value.held),
    validation: computed(() => state.value.validation),
    result: computed(() => state.value.result),
    controller: shallowReadonly(controllerRef) as Readonly<
      ShallowRef<PipelineRunController | undefined>
    >,
    ...actions,
  }
}

/** The key `providePipeline` provides under (for `provide` / `inject` of your own). */
export const PIPELINE_KEY: InjectionKey<UsePipelineReturn> = Symbol(
  '@dudko.dev/agent-web-vue:pipeline',
)

/**
 * `usePipeline(definition, options)`, provided to the component's descendants
 * (`injectPipeline`). Returns the same object `usePipeline` does. Call it in a component's `setup`.
 */
export const providePipeline = (
  definition: MaybeRefOrGetter<PipelineDefinition>,
  options?: MaybeRefOrGetter<UsePipelineOptions | undefined>,
): UsePipelineReturn => {
  const pipeline = usePipeline(definition, options)
  provide(PIPELINE_KEY, pipeline)
  return pipeline
}

/** The pipeline run an ancestor provided with `providePipeline`. Throws when none did. */
export const injectPipeline = (): UsePipelineReturn => {
  const pipeline = inject(PIPELINE_KEY, null)
  if (!pipeline) throw new Error('injectPipeline(): no ancestor called providePipeline()')
  return pipeline
}
