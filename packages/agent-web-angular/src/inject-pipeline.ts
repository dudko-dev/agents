// `injectPipeline`: a pipeline run's controller (`@dudko.dev/agent-web-ui/pipeline`'s
// `createPipelineRunController`) and Angular - the snapshot as a signal, a few computed signals
// over it, the controller's methods, and its life tied to the injector it was made in. The same
// rules as `injectAgent`: plain functions over `@angular/core`, no controller off the browser.
import {
  DestroyRef,
  Injector,
  PLATFORM_ID,
  assertInInjectionContext,
  computed,
  effect,
  inject,
  isSignal,
  runInInjectionContext,
  signal,
  untracked,
  type Signal,
} from '@angular/core'
import type { PipelineDefinition, PipelineResult, PipelineValidation } from '@dudko.dev/agent-web'
import {
  createInitialPipelineRunSnapshot,
  createPipelineRunController,
  type PipelineRunActions,
  type PipelineRunController,
  type PipelineRunControllerOptions,
  type PipelineRunSnapshot,
} from '@dudko.dev/agent-web-ui/pipeline'

export interface InjectPipelineOptions extends PipelineRunControllerOptions {
  /**
   * The injector whose life the run shares (its `DestroyRef`, its `PLATFORM_ID`). Pass it to call
   * `injectPipeline` outside an injection context. Default: the current injection context's.
   */
  injector?: Injector
}

export interface InjectedPipeline extends PipelineRunActions {
  /**
   * The whole snapshot (`PipelineRunSnapshot`: the reducer's `PipelineUiState` plus `paused`,
   * `held`, `isRunning`, `validation`, `result`) - also what `<dd-pipeline-editor>`'s `state`
   * takes. A new value exactly when the controller has a new snapshot.
   */
  state: Signal<PipelineRunSnapshot>
  /** 'idle' | 'running' | 'done' | 'failed' | 'stopped'. */
  status: Signal<PipelineRunSnapshot['status']>
  isRunning: Signal<boolean>
  /** Asked to hold before the next step (`pause`), until `resume`. */
  paused: Signal<boolean>
  /** The nodes waiting at the pause right now. */
  held: Signal<string[]>
  /** The definition, checked by the core. */
  validation: Signal<PipelineValidation>
  /** What the last finished run returned. */
  result: Signal<PipelineResult | undefined>
  /** The controller underneath (`undefined` on the server, where none is made). */
  controller: PipelineRunController | undefined
}

const inertActions = (): PipelineRunActions => ({
  run: async () => undefined,
  stop: () => {},
  reset: () => {},
  pause: () => {},
  resume: () => {},
  send: () => false,
})

/**
 * A pipeline run as Angular signals. Call it in an injection context (a component's field
 * initializer or constructor), or pass `injector`.
 *
 * - `definition` - a value or a `Signal`: a new object is checked again (`validation`) and the
 *   next run is built from it; the same object never.
 * - `options` - the registries a definition's names resolve to (`base`, `models`, `skills`,
 *   `tools`, `mcpServers`, `configure`), or `resolveNode` / `runNode`, and `onEvent`.
 *
 * Destroying the injector (the component) disposes the controller: the run aborted, the node
 * agents closed. Off the browser (`PLATFORM_ID`) no controller is made: the initial snapshot and
 * methods that do nothing.
 */
export const injectPipeline = (
  definition: PipelineDefinition | Signal<PipelineDefinition>,
  options: InjectPipelineOptions = {},
): InjectedPipeline => {
  const { injector: given, ...controllerOptions } = options
  if (!given) assertInInjectionContext(injectPipeline)
  const injector = given ?? inject(Injector)
  return runInInjectionContext(injector, () => {
    const definitionOf = (): PipelineDefinition =>
      isSignal(definition) ? untracked(definition) : definition
    const first = definitionOf()
    const browser = inject(PLATFORM_ID) === 'browser'
    const controller = browser ? createPipelineRunController(first, controllerOptions) : undefined

    const snapshot = signal<PipelineRunSnapshot>(
      controller ? controller.getSnapshot() : createInitialPipelineRunSnapshot(first),
    )
    if (controller) {
      // `set` skips an equal value: the controller keeps one object until a change. `untracked`:
      // a method called inside a computed may still write.
      const read = () => untracked(() => snapshot.set(controller.getSnapshot()))
      const unsubscribe = controller.subscribe(read)
      inject(DestroyRef).onDestroy(() => {
        unsubscribe()
        controller.dispose()
      })
      if (isSignal(definition)) {
        let current = first
        effect(() => {
          const next = definition()
          if (next === current) return
          current = next
          untracked(() => controller.update(next))
          // Read at once: the controller tells its listeners a microtask later.
          read()
        })
      }
    }

    const state = snapshot.asReadonly()
    return {
      state,
      status: computed(() => state().status),
      isRunning: computed(() => state().isRunning),
      paused: computed(() => state().paused),
      held: computed(() => state().held),
      validation: computed(() => state().validation),
      result: computed(() => state().result),
      ...(controller
        ? {
            run: controller.run,
            stop: controller.stop,
            reset: controller.reset,
            pause: controller.pause,
            resume: controller.resume,
            send: controller.send,
          }
        : inertActions()),
      controller,
    }
  })
}
