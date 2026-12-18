# Pipeline editor

![The pipeline editor: four agents on a canvas, a node selected in the inspector](https://raw.githubusercontent.com/dudko-dev/agents/main/packages/agent-web-react/docs/media/pipeline-light.png)

Try it in [Pipeline Studio](https://agent.dudko.dev/studio/), a whole app built on it.

A canvas editor for the core's **pipelines** - graphs of agents with conditions and loops, described
in plain JSON ([what a pipeline is, and how it runs](https://github.com/dudko-dev/agents/blob/main/packages/agent-web/docs/capabilities.md#pipelines-a-graph-of-agents)).
It lives behind its own entry, so a chat host never carries it:

```tsx
import {
  PipelineEditor,
  usePipeline,
  type PipelineDefinition,
} from '@dudko.dev/agent-web-react/pipeline'
import '@dudko.dev/agent-web-react/pipeline.css'

function Editor({ model, credentials, fileTools }) {
  const [definition, setDefinition] = useState<PipelineDefinition>(starter)
  const base = useMemo(() => ({ model, credentials }), [model, credentials])
  const tools = useMemo(() => ({ files: fileTools }), [fileTools])
  const pipeline = usePipeline(definition, { base, tools })
  return (
    <PipelineEditor
      value={definition}
      onChange={setDefinition}
      controller={pipeline}
      tools={[{ id: 'files', label: 'Workspace files' }]}
    />
  )
}
```

Try it in Pipeline Studio: <https://agent.dudko.dev/studio/>.

- [What is in the entry](#what-is-in-the-entry)
- [`PipelineEditor`](#pipelineeditor)
- [`usePipeline`](#usepipeline)
- [Vue, Angular, Svelte: the run controller](#vue-angular-svelte-the-run-controller)
- [The reducer](#the-reducer)
- [Editing helpers](#editing-helpers)
- [Copy as code](#copy-as-code)
- [The canvas](#the-canvas)
- [Keyboard, touch and screen readers](#keyboard-touch-and-screen-readers)
- [Styling](#styling)
- [Label reference](#label-reference)

A page without React gets the same editor as a web component, `<dd-pipeline-editor>`
(`@dudko.dev/agent-web-element/pipeline` - [its
section](https://agent.dudko.dev/docs/element/#the-pipeline-editor-dd-pipeline-editor)), with this
run bar when the page hands it a run controller, and the run from the Vue, Angular or Svelte
binding ([below](#vue-angular-svelte-the-run-controller)).

## What is in the entry

Two layers, kept apart:

- **The canvas** (`Canvas`, `CanvasPort`, and its maths as plain functions) is a generic
  node-and-edge canvas. It knows nothing about agents and imports nothing from the rest of the
  package, so it can be used for any graph.
- **The editor** on top of it: `PipelineEditor` and its parts (`PipelineNodeCard`,
  `PipelineInspector`, `PipelineResults`, `PipelineIssues`, `PipelineCodeDialog`), the `usePipeline`
  hook, the pure `pipelineStateReducer`, the editing helpers and `pipelineToCode`.

The entry also re-exports the core's pipeline API (`createPipeline`, `nodeResolver`,
`validatePipeline`, `normalizePipeline`, `PIPELINE_LIMITS`, the error classes and the definition
types), so a page imports everything about pipelines from one place.

It has **no dependency of its own**: the canvas is this package's code (Pointer Events, a
`ResizeObserver`, SVG and CSS), MIT like the rest - no canvas, graph or drag library, and nobody
else's mark on it. It needs a core that has `createPipeline`; the main entry (`useAgent`, the
chat) does not, and never loads any of this.

## `PipelineEditor`

A controlled component: the definition comes in as `value`, every edit goes out through
`onChange` as a new definition. It never keeps a copy.

| Prop                                      | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `value`, `onChange`                       | The `PipelineDefinition`, and what receives each edited one.                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `controller`                              | What `usePipeline` returns. Adds the run bar - Run / Stop, Pause / Resume with a note for the steps that start next ("Message to the run"), the run's status badge (Running, Pausing, Paused before the held steps, Finished, Failed, Stopped) - live statuses on the nodes and edges, and the results. Pause / Resume and the badge need the controller's `pause` and `resume` (`usePipeline` has them; without them the results' summary carries the status). Without it the component is an editor only. |
| `showRunSteering`                         | Pause / Resume and the note in the run bar (default `true`, when the controller can). Pipeline Studio turns it off: it steers in a panel of its own.                                                                                                                                                                                                                                                                                                                                                        |
| `models`, `skills`, `tools`, `mcpServers` | `PipelineOption[]` (`{ id, label?, description? }`): what a node may name - the keys of the registries your resolver has. A name in the definition that is not in the list is shown as _not available_ and can still be unticked.                                                                                                                                                                                                                                                                           |
| `selection`, `onSelectionChange`          | Optional control of what is selected: `{ kind: 'node' \| 'edge', id }` or `null`.                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `input`, `onInputChange`                  | Optional control of the request in the run bar.                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `validate`                                | Checks the definition. Default: the core's `validatePipeline`.                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `renderNode`                              | `({ node, view, entry, selected, invalid, card }) => ReactNode`: replace the node card (`card` is the one the editor would draw). Place `<CanvasPort>`s yourself for a node with routes.                                                                                                                                                                                                                                                                                                                    |
| `renderContent`                           | `(text) => ReactNode` for a node's output and the final answer - plug a Markdown renderer in. Default: plain text.                                                                                                                                                                                                                                                                                                                                                                                          |
| `slots`                                   | `toolbarStart`, `toolbarEnd`, `canvas` (over the canvas), `inspectorFooter`, `runBarEnd`, `resultsFooter`, `resultsFinal` (at the top of the final answer: what the run made - with it the final answer never says only "Nothing yet").                                                                                                                                                                                                                                                                     |
| `multilineRequest`                        | The run bar's request as a multi-line field that grows with its text (capped, then it scrolls): Enter is a new line, Ctrl+Enter / Cmd+Enter runs, and a hint (`runHint`) says so. For requests with line breaks. Default `false`: one line, Enter runs.                                                                                                                                                                                                                                                     |
| `show*`                                   | `showToolbar`, `showInspector`, `showRunBar`, `showResults`, `showIssues`, `showImport`, `showExport`, `showCode`, `showZoom`, `showGrid` - all `true` by default.                                                                                                                                                                                                                                                                                                                                          |
| `snap`                                    | The grid nodes snap to, in pixels (default 20; 0 = none).                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `readOnly`                                | Look and run, but do not edit.                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `fitKey`                                  | Change it when you load another document: the canvas fits it.                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `autoFitMinZoom`                          | The smallest zoom the canvas fits to by itself (when it opens, on `fitKey`, when its box changes). Default 0.7 in the narrow layout - a wide graph shows from its entry, readable, and one that fits whole at 0.35 or more (two or three nodes on a phone) whole - and the canvas's minimum otherwise; a number given always holds; `0` fits the whole graph on every width (Pipeline Studio does). The Fit button always shows all of it.                                                                  |
| `minZoom`                                 | The smallest zoom of the canvas (default 0.25). Lower lets a wide graph fit a phone whole (with `autoFitMinZoom={0}`).                                                                                                                                                                                                                                                                                                                                                                                      |
| `narrowWidth`                             | Under this width of the component (default 760) the inspector is a bottom sheet and the toolbar is icons. It follows the component's own width, not the window's.                                                                                                                                                                                                                                                                                                                                           |
| `labels`, `theme`, `className`            | Every string (see [the reference](#label-reference)); `'light'` / `'dark'` to force a scheme.                                                                                                                                                                                                                                                                                                                                                                                                               |
| `allowFullscreen`                         | A Full screen button in the toolbar (default `false`): the editor fills the window - inside the page, CSS only (`awr-pipeline--fullscreen`, `data-fullscreen`), not the browser's full screen; the page under it does not scroll. Escape (unless the Copy as code dialog is open) or the button (Exit full screen) brings it back.                                                                                                                                                                          |
| `fullscreen`, `onFullscreenChange`        | Optional control of the full screen state.                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `highlightNode`                           | A node to highlight on the canvas (`awr-pnode--highlighted`, `data-highlighted`) - a visit a host shows elsewhere. A visit opened in the editor's own results wins, and is brought into view.                                                                                                                                                                                                                                                                                                               |
| `onOpenFile`                              | `(path, visit) => void`: a file a visit wrote was clicked in its details - open it. Without it the paths are plain text.                                                                                                                                                                                                                                                                                                                                                                                    |
| `renderVisitExtra`                        | `(visit) => ReactNode`: more of a visit's details, under the editor's own (your actions: the files after it, run again from it).                                                                                                                                                                                                                                                                                                                                                                            |

What it draws:

- **A node card**: the name, the model, badges for its skills, tool groups and MCP servers, its
  routes as labelled output ports, the run status (idle, waiting, running, done, failed, skipped),
  the number of visits, and - while it runs - one line of what its agent is doing.
- **Edges** as curves with an arrowhead and their condition written on them; a loop swings around
  below its nodes. During a run an edge that fired is highlighted while its target waits or runs.
- **The inspector**, for the selected node (name, id, instructions, model, skills, tools, MCP
  servers, routes, `join`, entry), the selected connection (the condition: `always`, `contains`,
  `matches`, `route`, `otherwise`, and its fields) or - with nothing selected - the pipeline (name,
  entry node, limits - visits per node, node runs in total, and what a limit does: go on with what
  is left, or stop the run, `limits.onLimit`).
- **The toolbar**: add node, delete, zoom, fit, import JSON, export JSON, copy as code, and the
  validation chip - errors and warnings, each leading to its node or edge when picked. A loop is
  not a warning when the limits bound it (`limits.maxNodeVisits` / `limits.maxRuns`, or the
  engine's defaults): it is shown as information, "Has loops — bounded by N visits per node and M
  node runs in total" (`pipelineIssueView`); only a loop without a finite bound stays a warning.
- **The run bar and the results**: the final answer, and every node's visit as a row - its name,
  route and status - that opens to its details: what it **received** (the request, or each
  output it was handed, by the visit that wrote it), its **output**, its **route and why** (the
  router's `reason`), its **tool calls** (name, input and result, clipped, failed ones marked), the
  **files** it wrote or deleted, and its tokens and time. The node of the open
  visit is highlighted on the canvas. When a cap ended the run, the summary says "Stopped at a
  limit" and which node hit which cap (`cappedAt`).

A definition without positions (written by hand, or by a model) is laid out in columns from the
entry; the positions are written into the definition with the first edit. Edges without ids get
them written down the same way (the runner's positional `e0`, `e1`, ... shift when an edge is
removed; an editor needs them fixed).

Every part is exported, to compose your own editor:

```tsx
<PipelineInspector value={def} onChange={setDef} selection={selection} models={models} />
<PipelineResults state={pipeline} definition={def} renderContent={(t) => <Markdown text={t} />} />
// a visit's details with your file links and your actions, its node highlighted:
<PipelineResults state={run} definition={def} onOpenFile={openFile}
  renderVisitExtra={(visit) => <MyActions visit={visit} />} onVisitFocus={(v) => setHighlight(v?.nodeId)}
  final={<SiteCard />} />
<PipelineIssues validation={pipeline.validation} onPick={(issue) => select(issueTarget(issue, def))} />
// or, as the editor shows it - a bounded loop as a note:
const view = pipelineIssueView(def, validation)
<PipelineIssues validation={{ ...validation, warnings: view.warnings }} notes={view.notes} />
<PipelineCodeDialog definition={def} open={open} onClose={() => setOpen(false)} />
<PipelineNodeCard node={node} view={pipelineNodeView(pipeline, node.id)} entry />
```

### A node's agent settings

The inspector's **Agent** group edits the node's `settings.agent` (the format's
[agent settings](https://github.com/dudko-dev/agents/tree/main/packages/agent-web-ui#the-pipeline-definition-format)):
the output cap of one model call (`maxOutputTokens`, 0 = no cap), the model rounds per step of its
plan (`maxSteps`), `thinking` (Off, Low, Medium, High, Extra high, Max), `temperature` and **Planning** (`planning`: "No plan: one step"
runs the node without a planner - the core's `planning: false` - one model call fewer for a node
whose work is a single step) and **Final answer** (`synthesize`: "None: the steps' own words" - the
core's `synthesize: false` - makes what the steps said the node's output). Empty fields are the runner's defaults; the editor
writes nothing for them. What runs the node applies them - Pipeline Studio does, through
`configureNode`; a host of its own reads them with `nodeAgentSettingsOf(node.settings)` and maps
them onto the core's `limits.perCall.executor` / `.synthesizer`, `maxStepsPerTask`, `thinking`,
`temperature`, `planning` and `synthesize`.

## `usePipeline`

`usePipeline(definition, options)` builds the pipeline with the core, runs it and folds its
events into state.

| Option                                                         | Meaning                                                                                                                                                                                                                              |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `resolveNode`                                                  | `(node) => BrowserAgentConfig`: the core's seam, when you decide a node's config yourself.                                                                                                                                           |
| `base`, `models`, `skills`, `tools`, `mcpServers`, `configure` | The registries of the core's `nodeResolver`, used when there is no `resolveNode`. A name that is not registered fails its node: a definition cannot reach anything you did not put here.                                             |
| `runNode`                                                      | Run a node yourself - the pipeline then only schedules. Also how to drive the UI without a model.                                                                                                                                    |
| `onEvent`                                                      | Every raw event, after the reducer folded it.                                                                                                                                                                                        |
| `checkNode`, `checkRetries`                                    | The core's check after a node's agent answered: what it still lacks, as facts you verified (a file it had to write that is not there). The node is asked again with them (`checkRetries`, default 1), then they go under its output. |

It returns the state (below) plus:

| Field                                        | Meaning                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `run(input, options?)`                       | Resolves with the `PipelineResult`, or `undefined` when it could not start (a run in flight, an invalid definition) or a node failed - then read `error`. `options.start` (`{ nodeId, from? }`, the core's `PipelineStart`): start at that node, handed those outputs - run again from a node.                                                                                             |
| `stop()`                                     | Aborts the run; it ends with `stoppedBy: 'aborted'`.                                                                                                                                                                                                                                                                                                                                       |
| `reset()`                                    | Forgets the last run.                                                                                                                                                                                                                                                                                                                                                                      |
| `pause()`, `resume(note?)`, `paused`, `held` | Holds the run before its next step (the steps at work finish; `held` names the nodes waiting) and lets them go; a `note` goes under each held step's request, for that visit only (resumed before any step was held, it goes to the next step that starts) - the core's `beforeNode`. A held step is shown as started (the core announces a visit before its gate). A stop ends the pause. |
| `send(text, nodeId?)`                        | A message to the steps at work (or one node's), taken between their agent's steps - the core's `createPipelineControl`. `false`: no step at work took it; `true` means taken - one taken while the step writes its answer is not read.                                                                                                                                                     |
| `isRunning`, `validation`, `result`          | Whether a run is in flight; `validatePipeline(definition)`; what the last finished run returned.                                                                                                                                                                                                                                                                                           |

The node agents live as long as the definition and the options stay **the same objects**, so keep
them stable (`useMemo`) if a node should remember across runs; a change builds the pipeline anew at
the next run.

`usePipeline` is `@dudko.dev/agent-web-ui/pipeline`'s `createPipelineRunController` and React
(`useSyncExternalStore`): the controller is given the latest definition and options at every
render and disposed when the component unmounts (the run aborted, the node agents closed). What
it returns is the controller's snapshot (`PipelineRunSnapshot`) and its methods.

## Vue, Angular, Svelte: the run controller

What a pipeline run does in a view - building the pipeline, running, pausing, resuming with a
note, messages to the steps at work, folding the events - is the ui package's
`createPipelineRunController(definition, options)` (`@dudko.dev/agent-web-ui/pipeline`), with no
framework: `getSnapshot()` (frozen, the same object until a change), `subscribe(listener)`,
`run` / `stop` / `reset` / `pause` / `resume` / `send` (the table above),
`update(definition, options?)` (a new definition object is checked again at once - the listeners
hear of it a microtask later - and the next run is built from it) and `dispose()` (the run
aborted, the held steps let go, the node agents closed, the listeners dropped, the snapshot
frozen). `createInitialPipelineRunSnapshot(definition)` is what a view shows before one.

Each binding wraps it in its own way, from a `./pipeline` entry of its own (a chat never carries
the core's pipeline engine), with the editor as the web component `<dd-pipeline-editor>`: the
definition as its `value`, the binding's controller as its `controller`, `dd-pipeline-change` back
into the definition. The element then has the run bar above - Run / Stop, Pause / Resume with a
note, the status badge - the live cards and the results; nothing of the run is yours to draw. (A
run followed some other way, an executor's, goes in as `state` instead: drawn on the cards, no run
bar.) The bindings add no component.

| Framework    | Import                                                                                       | The run                                                                                                                                                                                                |
| ------------ | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Vue 3        | `usePipeline`, `providePipeline` / `injectPipeline` from `@dudko.dev/agent-web-vue/pipeline` | `state` a `shallowRef` of the snapshot, computed refs (`status`, `isRunning`, `paused`, `held`, `validation`, `result`), the methods - [docs](https://agent.dudko.dev/docs/vue/#pipelines-usepipeline) |
| Angular      | `injectPipeline` from `@dudko.dev/agent-web-angular/pipeline`                                | `state` a signal of the snapshot, computed signals, the methods, disposed with the injector - [docs](https://agent.dudko.dev/docs/angular/#pipelines-injectpipeline)                                   |
| Svelte 4 / 5 | `createPipeline` from `@dudko.dev/agent-web-svelte/pipeline`                                 | a store (`$pipeline` is the snapshot), derived stores, the methods, `update`, `destroy` - [docs](https://agent.dudko.dev/docs/svelte/#pipelines-createpipeline)                                        |

```html
<!-- Vue -->
<dd-pipeline-editor
  :value.prop="definition"
  :controller.prop="pipeline.controller.value"
  @dd-pipeline-change="definition = $event.detail.value"
/>
<!-- Angular (CUSTOM_ELEMENTS_SCHEMA) -->
<dd-pipeline-editor
  [value]="definition()"
  [controller]="pipeline.controller"
  (dd-pipeline-change)="definition.set($any($event).detail.value)"
></dd-pipeline-editor>
<!-- Svelte 5 -->
<dd-pipeline-editor value="{definition}" controller="{pipeline}" ondd-pipeline-change="{(e)" ="">
  (definition = e.detail.value)}></dd-pipeline-editor
>
```

The binding pages of the Vue, Angular and Svelte packages' browser tests run exactly this: a
scripted run driven from the element's run bar, paused and resumed with a note.

## The reducer

`pipelineStateReducer(state, action)` is pure - no React, no clock, no randomness - like
`agentStateReducer` for one agent. Build your own UI on it:

```ts
let state = createInitialPipelineState()
state = pipelineStateReducer(state, { type: 'run.start', input })
await pipeline.run({
  input,
  onEvent: (event) => {
    state = pipelineStateReducer(state, { type: 'event', event })
  },
})
```

Actions: `run.start` (`input`), `event` (any event of the run, and `at`: the host's clock in ms -
`usePipeline` passes `Date.now()` - for the visits' times; the reducer has no clock), `run.result` (`result`),
`run.error` (`error`, `nodeId?`), `reset`. An action that changes nothing returns the same object,
so a stream of text deltas does not re-render anything.

`PipelineUiState`:

| Field                                                                        | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `status`                                                                     | `idle`, `running`, `done`, `failed`, `stopped`. A run a cap cut short is `done`, with `stoppedBy`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `nodes[id]`                                                                  | `status` (`idle`, `waiting`, `running`, `done`, `failed`, `skipped`), `visits`, `from` (who activated the visit), `outputs` (`{ visit, text, route?, reason? }[]`), `activity`, `error`, `skipped` (the cap that refused it), `usage`. A node the run has not touched is absent: read it with `pipelineNodeView(state, id)`.                                                                                                                                                                                                                                                                                                                                                                                                                |
| `nodes[id].activity`                                                         | The node's own agent, in one line: `phase`, the plan `step` with `stepIndex` / `stepTotal`, the `tool` being called, `toolCalls`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `edges[id]`                                                                  | The last decision on the edge: `fired`, `visit` (of the source), `count` (times it fired), `live` (it fired and its target has not consumed it yet), `from`, `to`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `lastFired`                                                                  | The edges the node that finished last fired.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `visits`                                                                     | The run as a timeline: one entry per node visit, in the order they started, with `status`, `text`, `route`, `reason` (why the route, the router's words), `error`, `inputs` (`{ nodeId, visit? }[]`: the visits whose outputs it was handed; no `visit` for one handed in from outside the run), `tools` (`{ name, input, output?, ok? }[]`, JSON cut at `PIPELINE_VIEW_LIMITS.toolText` = 4000 characters, at most `toolCalls` = 200), `files` (`{ path, change: 'written' \| 'deleted' }[]`, from `file.written` / `file.deleted` and generate_image's result, each path once, at most 500), `usage` (counted from the node's `usage` events while it runs, its own total once it finished), `startedAt` / `endedAt` (the actions' `at`). |
| `capped`                                                                     | The first activation a cap refused: `{ nodeId, reason }`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `text`, `usage`, `runs`, `stoppedBy`, `error`, `failedNode`, `input`, `name` | The final answer; the tokens of all nodes; node visits started; why it stopped; what failed and where.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

`waiting` is a node an edge fired towards that has not started: it waits for its wave, or - a
fan-in - for its other branch. When a run ends by a failure or an abort, nothing is left
`running`: such a node goes back to `done` (it has outputs) or `idle`.

## Editing helpers

Pure functions from a definition to a new one. They keep the graph consistent and return the
**same object** when there is nothing to change.

| Function                                                                         | What it does                                                                                                                                                                                         |
| -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `addNode(def, node?)`                                                            | Adds a node with a free id (from its name, or `node`; a taken id is made unique). The first node becomes the entry.                                                                                  |
| `updateNode(def, id, patch)`                                                     | Patches fields; an emptied one (`''`, `[]`, `undefined`) is removed.                                                                                                                                 |
| `moveNode(def, id, position)`                                                    | Sets `position`, rounded.                                                                                                                                                                            |
| `removeNode(def, id)`                                                            | Removes the node and every edge that touches it; the entry moves to the first node left.                                                                                                             |
| `renameNode(def, id, nextId)`                                                    | Changes the id; its edges and the entry follow. Refused when the id is empty or taken.                                                                                                               |
| `setEntry(def, id)`                                                              | The node that receives the request.                                                                                                                                                                  |
| `addEdge(def, { from, to, when?, id? })`                                         | Connects two existing nodes, once (the same ends and the same condition twice is refused), with a unique id.                                                                                         |
| `updateEdge(def, id, { from?, to?, when? })`                                     | Changes the condition or the ends; `always` leaves no `when`.                                                                                                                                        |
| `removeEdge(def, id)`                                                            | Removes it; the other edges keep their ids.                                                                                                                                                          |
| `renameRoute(def, nodeId, label, nextLabel)`                                     | Renames a route and the edges that take it.                                                                                                                                                          |
| `setLimits(def, patch)`, `setPipelineName(def, name)`                            | Set or clear; no empty `limits` left behind.                                                                                                                                                         |
| `ensureEdgeIds(def)`                                                             | Writes an id on every edge.                                                                                                                                                                          |
| `autoLayout(def, { columnGap?, rowGap?, all? })`                                 | Places the nodes that have no position, in columns from the entry.                                                                                                                                   |
| `parsePipelineJson(text)`                                                        | Reads an imported definition: throws a plain message when it is not JSON or not a pipeline's shape; one that parses but does not validate comes back as it is, for the editor to show what is wrong. |
| `issueTarget(issue, def)`                                                        | What a validation issue is about, as a selection.                                                                                                                                                    |
| `pipelineIssueView(def, validation)`, `pipelineLoopBound(def)`                   | The check as the editor shows it: `{ errors, warnings, notes }` - the core's `cycle` warning becomes a note (`PipelineNote`: `maxNodeVisits`, `maxRuns`) when the loop has a finite bound.           |
| `uniqueNodeId`, `uniqueEdgeId`, `slugifyId`, `nextNodePosition`, `emptyPipeline` | Small ones.                                                                                                                                                                                          |

## Copy as code

`pipelineToCode(definition, { target, positions?, input? })` returns a TypeScript snippet that runs
the definition - `target: 'browser'` with `@dudko.dev/agent-web`, `target: 'node'` with
`@dudko.dev/agent`. The names the definition uses (models, skills, tool groups, MCP servers) appear
as variables for you to supply; a definition never carries a model or a key. Positions are left
out unless `positions: true` (the runner ignores them).

## Saving and running on a server

The editor edits the engine's `PipelineDefinition`. To STORE a pipeline - versions on a server,
a file to share - wrap it in the pipeline definition format of
[`@dudko.dev/agent-web-ui/pipeline-format`](../../agent-web-ui/README.md#the-pipeline-definition-format):
`definitionToDocument(definition, { base })` makes the document (a format and schema version, a
stable name, edge ids, each node's secret NAMES), `validatePipelineDocument` checks it (and refuses
a secret value), `documentToDefinition` gives the editor its `value` back. A run on a server feeds
the same reducer: fold the server's `pipeline.*` and node events with `pipelineStateReducer` and
pass the state as the editor's `controller`, as Pipeline Studio (`apps/studio`, against
`examples/pipelines`) does.

## The canvas

`Canvas` is the editor's lower layer, usable alone for any graph. It is controlled: nodes, edges
and positions are props, changes are callbacks.

```tsx
import { Canvas, CanvasPort } from '@dudko.dev/agent-web-react/pipeline'

;<Canvas
  nodes={[
    { id: 'a', x: 0, y: 0, label: 'First' },
    { id: 'b', x: 320, y: 0, label: 'Second' },
  ]}
  edges={[{ id: 'e', from: 'a', to: 'b', label: 'then' }]}
  renderNode={(node) => <div className="card">{node.label}</div>}
  selection={selection}
  onSelectionChange={setSelection}
  onNodeMove={(id, position) => move(id, position)}
  onConnect={({ from, fromPort, to }) => connect(from, to)}
  onDelete={(target) => remove(target)}
/>
```

| Prop                                                                                         | Meaning                                                                                                                                                                                                                          |
| -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `nodes`                                                                                      | `{ id, x, y, label, description?, ports?, width?, height? }[]`. `label` and `description` are what a screen reader hears.                                                                                                        |
| `edges`                                                                                      | `{ id, from, to, fromPort?, label?, description?, tone? }[]`; `tone` is `default`, `active`, `done`, `muted` or `danger`.                                                                                                        |
| `renderNode`                                                                                 | `(node, { selected, dragging, connectable }) => ReactNode`: the node's HTML.                                                                                                                                                     |
| `selection`, `onSelectionChange`                                                             | A node or an edge, or `null`.                                                                                                                                                                                                    |
| `viewport`, `onViewportChange`                                                               | `{ x, y, zoom }`. Leave both out and the canvas keeps its own.                                                                                                                                                                   |
| `onNodeMove`, `onNodeMoveEnd`                                                                | While a node is dragged (or moved with the arrow keys), and when it stops.                                                                                                                                                       |
| `onConnect`, `onDelete`, `onOpen`                                                            | A port was connected to a node; Delete was pressed; Enter or a double click.                                                                                                                                                     |
| `snap`, `showGrid`, `showControls`, `minZoom`, `maxZoom`, `fitOnMount`, `fitKey`, `readOnly` | The grid step (20), the dot grid, the zoom buttons, the zoom range (0.25-2), fitting, look-only.                                                                                                                                 |
| `autoFitMinZoom`                                                                             | The smallest zoom the canvas fits to by itself. A graph that does not fit at it is shown from its top-left corner at that zoom - readable - and the Fit button still shows all of it. The editor uses 0.7 on a narrow component. |
| `labels`                                                                                     | Its own strings: `CanvasLabels`, defaults in `defaultCanvasLabels`.                                                                                                                                                              |

A node has one output port on its right side. Give it `ports: [{ id, label? }]` and place a
`<CanvasPort id>` for each inside `renderNode` - the edge with that `fromPort` starts at the
port's centre (the canvas measures it). Edges enter a node at the middle of its left side.

Edges are routed together (`routeEdges`). A forward edge - its target to the right of its
source - is a smooth curve. A loop back (the target to the left or above, a node to itself), a wrap
from the end of one row to the start of the next, and a forward edge a curve would draw across a
card are rounded orthogonal paths: out of the port to the right, along a channel beside the
source, across on a lane no card stands on (between the rows, or above or below them), and into
the input from the left. Parallel edges get channels and lanes of their own, a few pixels apart,
and a label sits on its edge's lane, clear of the cards.

A `ref` gives `fit()`, `zoomIn()`, `zoomOut()`, `center(nodeId)`, `reveal(nodeId)` (centre it only
when it is out of view), `focus({ kind, id })`, `getViewport()` and `getSize()`.

The canvas fits the graph when it first has a size, and again whenever its box changes - until
the person pans or zooms; from then on the view is theirs.

The maths is exported as plain functions, tested as they are: `screenToWorld`, `worldToScreen`,
`panBy`, `zoomAt`, `pinchViewport`, `fitViewport`, `centerOn`, `boundsOf`, `isRectVisible`,
`snapTo`, `snapPoint`, `rectContains`, `hitNode`, `hitEdge`, `distanceToCurve`, `inputAnchor`,
`outputAnchor`, `edgeCurve`, `curvePath`, `curvePoint`, `readingOrder`, and the router:
`routeEdges(nodes, edges, options?)` (every edge's `{ kind, points, curve?, path, label }`),
`roundedPath`, `distanceToRoute`, `routeHitsRect`, `segmentHitsRect`, `estimateLabelSize`.

## Keyboard, touch and screen readers

| Input                                                                  | What it does                                                                                                |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Drag the background; the wheel; two fingers                            | Pan.                                                                                                        |
| Ctrl / Cmd + wheel; pinch; the zoom buttons; `+` `-` `0` on the canvas | Zoom; `0` and _Fit_ show everything.                                                                        |
| Drag a node                                                            | Move it (snapped to the grid).                                                                              |
| Drag from a port to a node                                             | Connect them. Or press the port, then the node - the way to do it on a phone, and with a keyboard.          |
| Click, tap                                                             | Select a node or an edge. A double click (or Enter) opens the inspector on it.                              |
| Tab                                                                    | Walks the nodes left to right, top to bottom; after each node, its ports and the connections that leave it. |
| Arrow keys on a node                                                   | Move it one grid step (Shift: five). On the canvas itself: pan.                                             |
| `C` on a node, or Enter on a port                                      | Start a connection; move to the target node and press Enter. Escape cancels.                                |
| Delete / Backspace                                                     | Remove the selected node or connection.                                                                     |
| Escape                                                                 | Cancel a connection, else clear the selection.                                                              |

A touch that starts on the canvas belongs to the canvas (`touch-action: none` on it, and on
nothing else): one finger pans, two zoom, and the page behind neither scrolls nor zooms. On a
narrow component the inspector is a bottom sheet: a bar with the selection's name that opens over
the canvas.

During a run the editor brings a node that starts into view when it is outside it (a graph
larger than a phone's canvas).

A screen reader hears the canvas as an application with its keyboard help, each node by its name
with its state ("running, visit 2"), what it connects to and receives from, and each connection
with its ends and condition. Node starts, finishes and failures of a run are announced politely.
Focus is always visible (`:focus-visible`), and `prefers-reduced-motion` turns the animations off.

## Styling

`pipeline.css` is a **separate stylesheet** (not part of `styles.css`), copied verbatim into
`dist`: a chat host does not pay for it, and it stands on its own - an editor host need not load
`styles.css`. It follows the same rules: every class is prefixed `awr-` (`awr-canvas...` for the
canvas, `awr-pipeline...` and `awr-p...` for the editor), and every colour is one of the chat's
`--awr-*` custom properties with the same light and dark defaults. Override them on
`.awr-pipeline` (or on `.awr-canvas`, used alone); `data-awr-theme="light|dark"` (the `theme`
prop) forces a scheme.

```css
.awr-pipeline {
  --awr-bg: #0b101a; /* cards, the toolbar, the inspector */
  --awr-canvas-bg: #04070e; /* the canvas behind the nodes (default: --awr-bg) */
  --awr-accent: #2f9fe0;
  --awr-radius: 14px;
  --awr-focus: #8fd0f7; /* the focus ring (default: --awr-accent) */
  --awr-ease: cubic-bezier(0.22, 1, 0.36, 1); /* every transition */
  --awr-inspector-width: 320px;
}
```

## Label reference

Every string the editor shows or says is a key of `PipelineLabels`. Pass a partial object as
`labels` (to a component, or to `<PipelineLabelsProvider>` for a whole tree); whatever you leave out
falls back to `defaultPipelineLabels`. Keys marked _(fn)_ are functions, so plurals work in any
language; _(map)_ keys are objects, merged key by key.

- **Toolbar:** `toolbar`, `addNode`, `deleteSelected`, `fit`, `zoomIn`, `zoomOut`, `importJson`,
  `exportJson`, `copyCode`, `newNodeName` _(fn: n)_, `importFailed` _(fn: reason)_.
- **Validation:** `issues`, `noIssues`, `errors` _(fn: n)_, `warnings` _(fn: n)_, `notes` _(fn: n)_,
  `issueError`, `issueWarning`, `issueInfo`, `loopBounded` _(fn: maxNodeVisits, maxRuns)_.
- **Canvas:** `emptyCanvas`, `nodeDescription` _(fn: status, visits)_, and `canvas` _(map)_ - the
  canvas's own `CanvasLabels`: `canvas` (its name), `help` (the keyboard instructions), `node`
  (what a node is called), `edge` _(fn: from, to, description)_, `port` _(fn: node, port)_,
  `connectsTo` _(fn: names)_, `receivesFrom` _(fn: names)_, `zoomIn`, `zoomOut`, `fit`,
  `zoomLevel` _(fn: percent)_, `connectHint` _(fn: from)_, `cancel`, `connected` _(fn: from, to)_.
- **Node card:** `nodeStatus` _(map by status)_, `entry`, `defaultModel`, `skillsBadge` _(fn: n)_,
  `toolsBadge` _(fn: n)_, `mcpBadge` _(fn: n)_, `visits` _(fn: n)_, `anyOutput`,
  `activityPlanning`, `activityReplanning`, `activityAnswering`,
  `activityStep` _(fn: index, total, step)_, `activityStepAt` _(fn: index, step - a step whose
  plan length is unknown: an older server's event)_, `activityTool` _(fn: name)_,
  `skippedBy` _(map by cap)_.
- **Inspector:** `inspector`, `inspectorNode`, `inspectorEdge`, `inspectorPipeline`, `close`,
  `expand`, `collapse`, `fieldId`, `fieldIdHint`, `idTaken`, `idEmpty`, `fieldName`,
  `fieldInstructions`, `instructionsPlaceholder`, `fieldModel`, `unknownOption` _(fn: name)_,
  `fieldSkills`, `fieldTools`, `fieldMcp`, `noOptions`, `fieldRoutes`, `routesHint`, `routeLabel`,
  `routeDescription`, `addRoute`, `removeRoute` _(fn: label)_, `fieldJoin`, `joinAll`, `joinAny`,
  `fieldAgent`, `agentHint`, `fieldMaxOutput`, `maxOutputHint`, `fieldMaxSteps`, `maxStepsHint`,
  `fieldThinking`, `thinkingHint`, `thinkingLevels` _(map by level)_, `fieldTemperature`, `fieldPlanning`,
  `planningHint`, `planningOn`, `planningOff`, `fieldSynthesize`, `synthesizeHint`, `synthesizeOn`,
  `synthesizeOff`, `runnerDefault`,
  `isEntry`, `makeEntry`, `deleteNode`, `edgeEnds` _(fn: from, to)_, `fieldCondition`,
  `conditionKinds` _(map by kind)_, `conditionHints` _(map by kind)_, `fieldText`,
  `caseSensitive`, `fieldPattern`, `fieldFlags`, `fieldRoute`, `noRoutes`, `deleteEdge`,
  `pipelineName`, `pipelineNamePlaceholder`, `fieldEntry`, `fieldMaxNodeVisits`, `fieldMaxRuns`,
  `fieldOnLimit`, `onLimitContinue`, `onLimitStop`, `limitDefault` _(fn: n)_,
  `counts` _(fn: nodes, edges)_.
- **Run:** `runPlaceholder`, `runHint`, `runInput`, `run`, `stop`, `fixErrorsFirst`, `runBar`,
  `pause`, `resume`, `runNote`, `runNotePlaceholder`, `pausing`, `pausedBefore` _(fn: names)_,
  `runStatus` _(map by status)_, `stoppedBy` _(map by reason)_, `limitStatus`,
  `cappedAt` _(fn: node, cap)_, `announceNode` _(fn: name, status)_.
- **Results:** `results`, `showResults`, `hideResults`, `finalAnswer`, `nodeOutputs`,
  `noOutputYet`, `visitTitle` _(fn: name, visit)_, `routeTaken` _(fn: label)_,
  `receivedFrom` _(fn: names)_, `usage` _(fn: input, output)_, `runsCount` _(fn: n)_,
  `visitReceived`, `visitRequest`, `visitHandedIn`, `visitOutput`, `visitNoOutput`, `visitWhy`,
  `visitTools` _(fn: n)_, `visitFiles` _(fn: n)_, `toolInput`, `toolResult`, `toolFailed`,
  `toolRunning`, `fileWritten`, `fileDeleted`, `took` _(fn: duration)_.
- **Full screen:** `fullscreen`, `exitFullscreen`.
- **Copy as code:** `codeTitle`, `codeBrowser`, `codeNode`, `copy`, `copied`.
