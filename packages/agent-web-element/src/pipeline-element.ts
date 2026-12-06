/**
 * `<dd-pipeline-editor>`: the React package's pipeline editor (`PipelineEditor`, its canvas and
 * inspector) as a custom element, for a page without React. It draws and edits a definition and
 * tells the page. It never makes a run of its own: a page runs a definition with a pipeline run
 * controller (the ui package's `createPipelineRunController`, which every binding wraps) and hands
 * it over as `controller` - then the editor has its run bar (Run / Stop, Pause / Resume with a note,
 * the run's status) and the results, the React editor's own. Or the page shows a run it follows
 * some other way (an executor) as `state`, the run's state as DATA: drawn on the cards, no run bar.
 *
 * Like `<dd-agent-chat>`: data in (properties), events out, React bundled, the core a peer (the
 * editor checks a definition with its `validatePipeline`), drawn in an open shadow root with the
 * theme tokens on the host. No second editor: a change to what it draws is made in the React
 * package.
 */
import type { PipelineDefinition } from '@dudko.dev/agent-web'
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import {
  emptyPipeline,
  PipelineEditor,
  type PipelineController,
  type PipelineEditorProps,
  type PipelineUiState,
  type PipelineLabelsOverride,
  type PipelineOption,
  type PipelineSelection,
} from '@dudko.dev/agent-web-react/pipeline'
import { adoptPipelineStyles } from './pipeline-styles.js'

/** The tag `@dudko.dev/agent-web-element/pipeline` defines. */
export const PIPELINE_EDITOR_TAG = 'dd-pipeline-editor'

/** `detail: { value }` - the definition after an edit (the element keeps it as its `value`). */
export const EVENT_PIPELINE_CHANGE = 'dd-pipeline-change'
/** `detail: { selection }` - the node or edge selected (`null`: none). */
export const EVENT_PIPELINE_SELECT = 'dd-pipeline-select'

export interface PipelineChangeDetail {
  value: PipelineDefinition
}
export interface PipelineSelectDetail {
  selection: PipelineSelection
}

/**
 * The editor's props a page may set through `options` - data only. Render props, slots, a
 * controller (that is the `controller` property) and `className` / `style` are never taken.
 */
export const PIPELINE_OPTION_KEYS = [
  'showRunBar',
  'showRunSteering',
  'showResults',
  'multilineRequest',
  'showToolbar',
  'showInspector',
  'showIssues',
  'showImport',
  'showExport',
  'showCode',
  'showZoom',
  'showGrid',
  'snap',
  'minZoom',
  'autoFitMinZoom',
  'narrowWidth',
  'allowFullscreen',
  'fitKey',
] as const satisfies readonly (keyof PipelineEditorProps)[]
export type PipelineEditorOptions = Partial<
  Pick<PipelineEditorProps, (typeof PIPELINE_OPTION_KEYS)[number]>
>

/** The attributes the element reads. */
export const PIPELINE_OBSERVED_ATTRIBUTES = ['theme', 'read-only'] as const

/** `light` / `dark`, anything else = the device's scheme. */
export const parsePipelineTheme = (raw: string | null): 'light' | 'dark' | undefined =>
  raw === 'light' || raw === 'dark' ? raw : undefined

/** Only the known keys of `options`, the rest named once in a warning. */
export const pickPipelineOptions = (
  options: unknown,
  warn: (keys: string[]) => void = () => {},
): PipelineEditorOptions => {
  if (!options || typeof options !== 'object') return {}
  const out: Record<string, unknown> = {}
  const dropped: string[] = []
  for (const [key, value] of Object.entries(options)) {
    if ((PIPELINE_OPTION_KEYS as readonly string[]).includes(key)) out[key] = value
    else dropped.push(key)
  }
  if (dropped.length) warn(dropped)
  return out as PipelineEditorOptions
}

/** A list of options: only entries with a string `id` (a page's mistake leaves the rest out). */
export const pipelineOptionsOf = (list: unknown): PipelineOption[] | undefined =>
  Array.isArray(list)
    ? list
        .filter(
          (o): o is PipelineOption =>
            !!o && typeof o === 'object' && typeof (o as PipelineOption).id === 'string',
        )
        .map((o) => ({
          id: o.id,
          ...(typeof o.label === 'string' ? { label: o.label } : {}),
          ...(typeof o.description === 'string' ? { description: o.description } : {}),
        }))
    : undefined

/** Whether a value can be drawn: an object with `nodes` and `edges` arrays (the editor checks the rest). */
export const isDefinition = (value: unknown): value is PipelineDefinition =>
  !!value &&
  typeof value === 'object' &&
  Array.isArray((value as PipelineDefinition).nodes) &&
  Array.isArray((value as PipelineDefinition).edges)

/**
 * Whether a value can be shown as a run's state: an object with a `status` string and `nodes`,
 * `edges` objects and a `visits` array - the ui package's `PipelineUiState`, which its
 * `pipelineStateReducer` and every binding's pipeline controller give.
 */
export const isPipelineState = (value: unknown): value is PipelineUiState => {
  if (!value || typeof value !== 'object') return false
  const s = value as Record<string, unknown>
  return (
    typeof s.status === 'string' &&
    !!s.nodes &&
    typeof s.nodes === 'object' &&
    !!s.edges &&
    typeof s.edges === 'object' &&
    Array.isArray(s.visits) &&
    Array.isArray(s.lastFired)
  )
}

/**
 * What the editor draws a run from: the state as it is, with a run and a stop that do nothing
 * (the element shows no run bar - the page runs the pipeline).
 */
export const shownRunOf = (state: PipelineUiState): PipelineController => ({
  ...state,
  run: async () => undefined,
  stop: () => {},
  isRunning: state.status === 'running',
})

/**
 * What `controller` takes: a pipeline run as a store - the ui package's `PipelineRunController`
 * (`createPipelineRunController`, Angular's `injectPipeline().controller`, Vue's
 * `usePipeline().controller.value`) or a Svelte store of the same snapshot (Svelte's
 * `createPipeline`). `subscribe` returns the way to stop listening; a listener called with no value
 * reads `getSnapshot()`.
 */
export interface PipelineRunSource {
  subscribe: (listener: (snapshot?: unknown) => void) => (() => void) | { unsubscribe(): void }
  getSnapshot?: () => unknown
  run: (input: string) => Promise<unknown>
  stop: () => void
  pause?: () => void
  resume?: (note?: string) => void
}

/** Whether a value can be a `controller`: `subscribe`, `run` and `stop` functions. */
export const isPipelineRunSource = (value: unknown): value is PipelineRunSource => {
  if (!value || typeof value !== 'object') return false
  const c = value as Record<string, unknown>
  return (
    typeof c.subscribe === 'function' && typeof c.run === 'function' && typeof c.stop === 'function'
  )
}

/**
 * What the editor draws a controller's run from: its snapshot, and its methods (the run bar's
 * Run, Stop, Pause, Resume call them).
 */
export const runControllerOf = (
  source: PipelineRunSource,
  snapshot: PipelineUiState & { paused?: boolean; held?: string[]; isRunning?: boolean },
): PipelineController => ({
  ...snapshot,
  run: (input: string) => source.run(input),
  stop: () => source.stop(),
  isRunning: snapshot.isRunning ?? snapshot.status === 'running',
  ...(typeof source.pause === 'function' && typeof source.resume === 'function'
    ? {
        pause: () => source.pause?.(),
        resume: (note?: string) => source.resume?.(note),
        paused: Boolean(snapshot.paused),
        held: Array.isArray(snapshot.held) ? snapshot.held : [],
      }
    : {}),
})

/** The properties a page may set before the tag is defined (an upgrade takes them over). */
export const PIPELINE_PROPERTIES = [
  'value',
  'controller',
  'state',
  'selection',
  'models',
  'skills',
  'tools',
  'mcpServers',
  'labels',
  'options',
  'theme',
  'readOnly',
] as const

const Base: typeof HTMLElement =
  typeof HTMLElement === 'undefined' ? (class {} as unknown as typeof HTMLElement) : HTMLElement

export class PipelineEditorElement extends Base {
  static get observedAttributes(): string[] {
    return [...PIPELINE_OBSERVED_ATTRIBUTES]
  }

  #value: PipelineDefinition | undefined
  #selection: PipelineSelection = null
  #models: PipelineOption[] | undefined
  #skills: PipelineOption[] | undefined
  #tools: PipelineOption[] | undefined
  #mcpServers: PipelineOption[] | undefined
  #labels: PipelineLabelsOverride | undefined
  #options: PipelineEditorOptions = {}
  #state: PipelineUiState | undefined
  #controller: PipelineRunSource | undefined
  #snapshot: PipelineUiState | undefined
  #unsubscribe: (() => void) | undefined
  #warned = false
  #root: Root | undefined
  #mount: HTMLElement | undefined
  #pending = false

  /** The definition shown; an edit replaces it (and fires `dd-pipeline-change`). */
  get value(): PipelineDefinition {
    this.#value ??= emptyPipeline()
    return this.#value
  }
  set value(next: PipelineDefinition | null | undefined) {
    if (next != null && !isDefinition(next)) {
      console.warn('<dd-pipeline-editor> value: not a pipeline definition (nodes and edges); kept')
      return
    }
    this.#value = next ?? undefined
    // A selection of something the new definition does not have is no selection.
    const sel = this.#selection
    const stale =
      sel &&
      !(sel.kind === 'node' ? this.value.nodes : this.value.edges).some((x) => x.id === sel.id)
    if (stale) this.#selection = null
    this.#render()
    // Said, as a click that clears it would: a page that mirrors the selection stays in step.
    if (stale) this.#selected(null)
  }
  #selected(selection: PipelineSelection): void {
    this.dispatchEvent(
      new CustomEvent<PipelineSelectDetail>(EVENT_PIPELINE_SELECT, {
        detail: { selection },
        bubbles: true,
        composed: true,
      }),
    )
  }
  /**
   * A run to show on the canvas: its state (the ui package's `PipelineUiState` - a binding's
   * pipeline snapshot, `pipelineStateReducer`'s state, an executor's run folded by it). Statuses,
   * the edges that fired and what each node's agent is doing are drawn; `null` shows none.
   * Anything else is refused with a warning.
   */
  get state(): PipelineUiState | undefined {
    return this.#state
  }
  set state(next: PipelineUiState | null | undefined) {
    if (next != null && !isPipelineState(next)) {
      console.warn('<dd-pipeline-editor> state: not a pipeline run state; kept')
      return
    }
    this.#state = next ?? undefined
    this.#render()
  }
  /**
   * A pipeline run to drive and show (see `PipelineRunSource`): the editor gets its run bar - Run /
   * Stop, Pause / Resume with a note for the steps that start next, the run's status - and the
   * results. The page owns the controller (and disposes it); `null` takes it away. It wins over
   * `state`. Anything else is refused with a warning.
   */
  get controller(): PipelineRunSource | undefined {
    return this.#controller
  }
  set controller(next: PipelineRunSource | null | undefined) {
    if (next != null && !isPipelineRunSource(next)) {
      console.warn('<dd-pipeline-editor> controller: not a pipeline run controller; kept')
      return
    }
    if (next === this.#controller) return
    this.#controller = next ?? undefined
    this.#listen()
    this.#render()
  }
  #listen(): void {
    this.#unsubscribe?.()
    this.#unsubscribe = undefined
    this.#snapshot = undefined
    const source = this.#controller
    if (!source || !this.isConnected) return
    const read = (pushed?: unknown) => {
      const value = isPipelineState(pushed) ? pushed : source.getSnapshot?.()
      this.#snapshot = isPipelineState(value) ? value : undefined
      this.#render()
    }
    const off = source.subscribe(read)
    this.#unsubscribe = typeof off === 'function' ? off : () => off?.unsubscribe()
    if (!this.#snapshot) read()
  }
  get selection(): PipelineSelection {
    return this.#selection
  }
  set selection(next: PipelineSelection | undefined) {
    this.#selection = next ?? null
    this.#render()
  }
  get models(): PipelineOption[] | undefined {
    return this.#models
  }
  set models(list: PipelineOption[] | undefined) {
    this.#models = pipelineOptionsOf(list)
    this.#render()
  }
  get skills(): PipelineOption[] | undefined {
    return this.#skills
  }
  set skills(list: PipelineOption[] | undefined) {
    this.#skills = pipelineOptionsOf(list)
    this.#render()
  }
  get tools(): PipelineOption[] | undefined {
    return this.#tools
  }
  set tools(list: PipelineOption[] | undefined) {
    this.#tools = pipelineOptionsOf(list)
    this.#render()
  }
  get mcpServers(): PipelineOption[] | undefined {
    return this.#mcpServers
  }
  set mcpServers(list: PipelineOption[] | undefined) {
    this.#mcpServers = pipelineOptionsOf(list)
    this.#render()
  }
  get labels(): PipelineLabelsOverride | undefined {
    return this.#labels
  }
  set labels(labels: PipelineLabelsOverride | undefined) {
    this.#labels = labels && typeof labels === 'object' ? labels : undefined
    this.#render()
  }
  get options(): PipelineEditorOptions {
    return this.#options
  }
  set options(options: PipelineEditorOptions | undefined) {
    this.#options = pickPipelineOptions(options, (keys) => {
      if (this.#warned) return
      this.#warned = true
      console.warn(`<dd-pipeline-editor> options: not taken: ${keys.join(', ')}`)
    })
    this.#render()
  }
  /** `light` / `dark` (the `theme` attribute); unset = the device's scheme. */
  get theme(): 'light' | 'dark' | undefined {
    return parsePipelineTheme(this.getAttribute('theme'))
  }
  set theme(theme: 'light' | 'dark' | undefined) {
    const t = parsePipelineTheme(theme ?? null)
    if (t) this.setAttribute('theme', t)
    else this.removeAttribute('theme')
  }
  /** Shown, not editable (the `read-only` attribute). */
  get readOnly(): boolean {
    return this.hasAttribute('read-only')
  }
  set readOnly(on: boolean) {
    this.toggleAttribute('read-only', !!on)
  }

  attributeChangedCallback(): void {
    this.#render()
  }

  connectedCallback(): void {
    // A property set on the element before its tag was defined is an own property that hides the
    // accessor: take it over (a lazy import, a framework that sets properties first).
    for (const key of PIPELINE_PROPERTIES) {
      if (Object.prototype.hasOwnProperty.call(this, key)) {
        const v = (this as Record<string, unknown>)[key]
        delete (this as Record<string, unknown>)[key]
        ;(this as Record<string, unknown>)[key] = v
      }
    }
    if (!this.#root) {
      const shadow = this.shadowRoot ?? this.attachShadow({ mode: 'open' })
      adoptPipelineStyles(shadow)
      this.#mount = shadow.ownerDocument.createElement('div')
      this.#mount.className = 'awr-element__root'
      shadow.append(this.#mount)
      this.#root = createRoot(this.#mount)
    }
    if (!this.#unsubscribe) this.#listen()
    this.#render()
  }

  disconnectedCallback(): void {
    // A move (disconnected and connected again in the same task) keeps the editor.
    queueMicrotask(() => {
      if (this.isConnected) return
      this.#unsubscribe?.()
      this.#unsubscribe = undefined
      if (!this.#root) return
      this.#root.unmount()
      this.#root = undefined
      this.#mount?.remove()
      this.#mount = undefined
    })
  }

  #render(): void {
    if (this.#pending || !this.#root) return
    this.#pending = true
    queueMicrotask(() => {
      this.#pending = false
      this.#draw()
    })
  }

  /**
   * Draws now. An edit is drawn in its own event (not a microtask later): React restores a
   * controlled field to the value it last drew at the end of the event, and a later render put
   * the caret at the end of the text.
   */
  #draw(): void {
    if (!this.#root) return
    {
      const theme = this.theme
      this.#root.render(
        createElement(PipelineEditor, {
          ...this.#options,
          value: this.value,
          onChange: (next: PipelineDefinition) => {
            this.#value = next
            this.#draw()
            this.dispatchEvent(
              new CustomEvent<PipelineChangeDetail>(EVENT_PIPELINE_CHANGE, {
                detail: { value: next },
                bubbles: true,
                composed: true,
              }),
            )
          },
          selection: this.#selection,
          onSelectionChange: (selection: PipelineSelection) => {
            this.#selection = selection
            this.#draw()
            this.#selected(selection)
          },
          ...(this.#controller && this.#snapshot
            ? { controller: runControllerOf(this.#controller, this.#snapshot) }
            : {
                showRunBar: false,
                showResults: false,
                ...(this.#state ? { controller: shownRunOf(this.#state) } : {}),
              }),
          readOnly: this.readOnly,
          ...(theme ? { theme } : {}),
          ...(this.#models ? { models: this.#models } : {}),
          ...(this.#skills ? { skills: this.#skills } : {}),
          ...(this.#tools ? { tools: this.#tools } : {}),
          ...(this.#mcpServers ? { mcpServers: this.#mcpServers } : {}),
          ...(this.#labels ? { labels: this.#labels } : {}),
        }),
      )
    }
  }
}

/**
 * Defines the editor under `tagName` (default `dd-pipeline-editor`) - never twice: a name already
 * defined is left as it is and its class returned. Nothing on a server.
 */
export const definePipelineEditor = (
  tagName: string = PIPELINE_EDITOR_TAG,
): typeof PipelineEditorElement | undefined => {
  if (typeof customElements === 'undefined') return undefined
  const existing = customElements.get(tagName)
  if (existing) {
    if (
      !(existing.prototype instanceof PipelineEditorElement) &&
      existing !== PipelineEditorElement
    )
      console.warn(`<${tagName}> is already defined by another element; left as it is`)
    return existing as typeof PipelineEditorElement
  }
  class DefinedPipelineEditor extends PipelineEditorElement {}
  customElements.define(tagName, DefinedPipelineEditor)
  return DefinedPipelineEditor
}
