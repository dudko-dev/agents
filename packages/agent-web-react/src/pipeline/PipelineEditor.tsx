import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import {
  validatePipeline,
  type PipelineCondition,
  type PipelineDefinition,
  type PipelineIssue,
  type PipelineNode,
  type PipelineValidation,
} from '@dudko.dev/agent-web'
import {
  Canvas,
  type CanvasConnection,
  type CanvasEdge,
  type CanvasHandle,
  type CanvasNode,
} from '../canvas/Canvas.js'
import { screenToWorld, snapPoint } from '@dudko.dev/agent-web-ui/canvas'
import {
  AlertIcon,
  CheckIcon,
  ChevronIcon,
  DownloadIcon,
  PlusIcon,
  StopIcon,
  XIcon,
} from '../components/icons.js'
import { formatDuration, formatTokens } from '@dudko.dev/agent-web-ui'
import { errMessage } from '@dudko.dev/agent-web-ui'
import {
  pipelineIssueView,
  pipelineRunBarStatus,
  pipelineToCode,
  type PipelineCodeTarget,
  type PipelineNote,
} from '@dudko.dev/agent-web-ui/pipeline'
import {
  addEdge,
  addNode,
  autoLayout,
  ensureEdgeIds,
  issueTarget,
  moveNode,
  parsePipelineJson,
  removeEdge,
  removeNode,
  slugifyId,
  uniqueNodeId,
  type PipelineSelection,
} from '@dudko.dev/agent-web-ui/pipeline'
import {
  CodeIcon,
  ExpandIcon,
  FitIcon,
  MinusIcon,
  PauseIcon,
  PlayIcon,
  ShrinkIcon,
  TrashIcon,
  UploadIcon,
} from './icons.js'
import { usePipelineLabels, type PipelineLabels, type PipelineLabelsOverride } from './labels.js'
import { inspectorTitle, PipelineInspector, type PipelineOption } from './PipelineInspector.js'
import { OUTPUT_PORT, PipelineNodeCard, routePortId } from './PipelineNodeCard.js'
import {
  createInitialPipelineState,
  pipelineNodeView,
  type PipelineNodeView,
  type PipelineUiState,
  type PipelineVisitView,
} from '@dudko.dev/agent-web-ui/pipeline'

/** What the editor needs to run a pipeline and show the run: what `usePipeline` returns. */
export interface PipelineController extends PipelineUiState {
  run: (input: string) => Promise<unknown>
  stop: () => void
  isRunning: boolean
  /**
   * Hold the run before its next step (`usePipeline`'s). With `resume`, the run bar has Pause, and
   * at the pause a note field and Resume (`showRunSteering`).
   */
  pause?: () => void
  /** Let the held steps start, with a note for them. */
  resume?: (note?: string) => void
  /** Asked to hold before the next step. */
  paused?: boolean
  /** The nodes waiting at the pause. */
  held?: string[]
}

export interface PipelineEditorSlots {
  /** Before / after the toolbar's own buttons. */
  toolbarStart?: ReactNode
  toolbarEnd?: ReactNode
  /** Over the canvas (a legend, a watermark of your own). */
  canvas?: ReactNode
  /** Under the inspector's fields. */
  inspectorFooter?: ReactNode
  /** After the Run button. */
  runBarEnd?: ReactNode
  /** Under the results. */
  resultsFooter?: ReactNode
  /**
   * At the top of the final answer (what the run made: a preview of a site, its files). When
   * given, the final answer never says only "Nothing yet".
   */
  resultsFinal?: ReactNode
}

export interface PipelineNodeRenderContext {
  node: PipelineNode
  view: PipelineNodeView
  entry: boolean
  selected: boolean
  invalid: boolean
  /** The card the editor would draw. */
  card: ReactNode
}

export interface PipelineEditorProps {
  /** The definition. The editor never keeps its own copy: every edit goes out through `onChange`. */
  value: PipelineDefinition
  onChange: (next: PipelineDefinition) => void
  /** `usePipeline(...)`: adds Run / Stop, live statuses and the results. Without it: an editor only. */
  controller?: PipelineController
  /** What a node may name - the keys of the registries the host resolves. */
  models?: PipelineOption[]
  skills?: PipelineOption[]
  tools?: PipelineOption[]
  mcpServers?: PipelineOption[]
  /** Controlled selection (optional). */
  selection?: PipelineSelection
  onSelectionChange?: (selection: PipelineSelection) => void
  /** The request in the run bar (optional control). */
  input?: string
  /**
   * The run bar's request as a multi-line field that grows with its text (up to a cap, then it
   * scrolls): Enter is a new line, Ctrl+Enter / Cmd+Enter runs, and a hint says so. For requests
   * with line breaks - a list, an inbox, a transcript. Default false: one line, Enter runs.
   */
  multilineRequest?: boolean
  onInputChange?: (input: string) => void
  /** Checks the definition (default: the core's `validatePipeline`). */
  validate?: (definition: PipelineDefinition) => PipelineValidation
  showToolbar?: boolean
  showInspector?: boolean
  showRunBar?: boolean
  /**
   * Pause / Resume and the note for the steps that start next in the run bar, when the controller
   * can (`pause` and `resume`). Default true.
   */
  showRunSteering?: boolean
  showResults?: boolean
  showIssues?: boolean
  showImport?: boolean
  showExport?: boolean
  showCode?: boolean
  showZoom?: boolean
  showGrid?: boolean
  /** Grid step nodes snap to (default 20; 0 = no snapping). */
  snap?: number
  /** Look and run, but do not edit. */
  readOnly?: boolean
  /** Change it when another document is loaded: the canvas fits it. */
  fitKey?: string | number
  /**
   * The smallest zoom the canvas fits to by itself (when it opens, on `fitKey`, when its box
   * changes). Default: 0.7 in the narrow layout (a wide graph is shown from its entry, readable,
   * unless it fits whole at 0.35 or more: two or three nodes are shown whole), the canvas's minimum
   * otherwise. `0` fits the whole graph on every width; a number given here always holds.
   */
  autoFitMinZoom?: number
  /** The largest zoom the canvas fits to (default 1): a small graph drawn larger. */
  autoFitMaxZoom?: number
  /** The smallest zoom of the canvas (default 0.25): lower lets a wide graph fit a phone whole. */
  minZoom?: number
  /** Under this width the inspector is a bottom sheet and the toolbar is icons (default 760). */
  narrowWidth?: number
  /** Replace the node card. */
  renderNode?: (ctx: PipelineNodeRenderContext) => ReactNode
  /** Render a node's output or the final answer (Markdown, say). Default: plain text. */
  renderContent?: (text: string) => ReactNode
  slots?: PipelineEditorSlots
  labels?: PipelineLabelsOverride
  /** Force a colour scheme (default: the system's). */
  theme?: 'light' | 'dark'
  className?: string
  /**
   * A Full screen button in the toolbar: the editor fills the window (inside the page, not the
   * browser's full screen); Escape or the button brings it back. Default false.
   */
  allowFullscreen?: boolean
  /** Controlled full screen (optional): the state, and every change of it. */
  fullscreen?: boolean
  onFullscreenChange?: (fullscreen: boolean) => void
  /** A node to highlight on the canvas (a visit a host shows elsewhere); the results' own wins. */
  highlightNode?: string
  /** A file a visit wrote was clicked in the results: the host opens it. */
  onOpenFile?: PipelineResultsProps['onOpenFile']
  /** More of a visit's details, under the editor's own (a host's actions, its files then). */
  renderVisitExtra?: PipelineResultsProps['renderVisitExtra']
}

/** What an edge's condition reads as on the canvas ("" for an edge that always fires). */
export const conditionSummary = (
  when: PipelineCondition | undefined,
  labels: PipelineLabels,
): string => {
  switch (when?.kind) {
    case 'route':
      return when.label
    case 'contains':
      return `${labels.conditionKinds.contains} “${when.text}”`
    case 'matches':
      return `/${when.pattern}/${when.flags ?? ''}`
    case 'otherwise':
      return labels.conditionKinds.otherwise
    default:
      return ''
  }
}

// In the narrow layout, a graph that fits whole at this zoom or more is shown whole (two nodes on a
// 320 px phone need about 0.4); below it, from its entry at 0.7.
const NARROW_WHOLE_ZOOM = 0.35

const download = (name: string, text: string) => {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const copyText = async (text: string): Promise<boolean> => {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    try {
      const area = document.createElement('textarea')
      area.value = text
      area.style.position = 'fixed'
      area.style.opacity = '0'
      document.body.appendChild(area)
      area.select()
      const ok = document.execCommand('copy')
      area.remove()
      return ok
    } catch {
      return false
    }
  }
}

export interface PipelineCodeDialogProps {
  definition: PipelineDefinition
  open: boolean
  onClose: () => void
  /** The request in the snippet's example call. */
  input?: string
  labels?: PipelineLabelsOverride
}

/** "Copy as code": the definition as a snippet for the browser package or for the Node one. */
export const PipelineCodeDialog = ({
  definition,
  open,
  onClose,
  input,
  labels: over,
}: PipelineCodeDialogProps) => {
  const L = usePipelineLabels(over)
  const ref = useRef<HTMLDialogElement>(null)
  const [target, setTarget] = useState<PipelineCodeTarget>('browser')
  const [copied, setCopied] = useState(false)
  const titleId = useId()
  const code = useMemo(
    () => (open ? pipelineToCode(definition, { target, ...(input ? { input } : {}) }) : ''),
    [open, definition, target, input],
  )
  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal()
      else dialog.setAttribute('open', '')
    } else if (!open && dialog.open) {
      dialog.close()
    }
  }, [open])
  useEffect(() => setCopied(false), [code])
  return (
    <dialog
      ref={ref}
      className="awr-pcode"
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(e) => {
        // A click on the backdrop lands on the dialog element itself.
        if (e.target === e.currentTarget) onClose()
      }}
    >
      {open && (
        <div className="awr-pcode__body">
          <div className="awr-pcode__head">
            <h2 id={titleId} className="awr-pcode__title">
              {L.codeTitle}
            </h2>
            <button
              type="button"
              className="awr-pbtn awr-pbtn--icon"
              aria-label={L.close}
              onClick={onClose}
            >
              <XIcon size={16} />
            </button>
          </div>
          <div className="awr-pcode__bar">
            <div className="awr-pseg" role="tablist" aria-label={L.codeTitle}>
              {(['browser', 'node'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  role="tab"
                  aria-selected={target === t}
                  className={`awr-pseg__item${target === t ? ' is-active' : ''}`}
                  onClick={() => setTarget(t)}
                >
                  {t === 'browser' ? L.codeBrowser : L.codeNode}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="awr-pbtn awr-pbtn--primary"
              onClick={() => void copyText(code).then(setCopied)}
            >
              {copied ? <CheckIcon size={14} /> : <CodeIcon size={14} />}
              <span aria-live="polite">{copied ? L.copied : L.copy}</span>
            </button>
          </div>
          <pre className="awr-pcode__pre" tabIndex={0}>
            <code>{code}</code>
          </pre>
        </div>
      )}
    </dialog>
  )
}

export interface PipelineResultsProps {
  /** The run: `usePipeline(...)`, or any `PipelineUiState`. */
  state: PipelineUiState
  /** The run's status badge in the summary (default true; the editor's run bar has its own). */
  showStatus?: boolean
  /** For the names of the nodes. */
  definition: PipelineDefinition
  renderContent?: (text: string) => ReactNode
  footer?: ReactNode
  /** At the top of the final answer (what the run made); the empty "Nothing yet" gives way to it. */
  final?: ReactNode
  /** A file of a visit was clicked: show it. Without it the paths are plain text. */
  onOpenFile?: (path: string, visit: PipelineVisitView) => void
  /** More of a visit's details, at the end of its row (a host's actions). */
  renderVisitExtra?: (visit: PipelineVisitView) => ReactNode
  /** A visit's row was opened (its node to highlight) or closed (undefined). */
  onVisitFocus?: (visit: PipelineVisitView | undefined) => void
  labels?: PipelineLabelsOverride
}

const visitKey = (v: { nodeId: string; visit: number }) => `${v.nodeId}#${v.visit}`

/** One visit's details: what it got, its output, its route and why, tools, files, tokens, time. */
const VisitDetails = ({
  visit,
  state,
  nameOf,
  render,
  onOpenFile,
  extra,
  L,
}: {
  visit: PipelineVisitView
  state: PipelineUiState
  nameOf: (id: string) => string
  render: (text: string) => ReactNode
  onOpenFile?: PipelineResultsProps['onOpenFile']
  extra?: ReactNode
  L: PipelineLabels
}) => {
  const received: { nodeId: string; visit?: number }[] =
    visit.inputs ?? visit.from.map((nodeId) => ({ nodeId }))
  const textOf = (input: { nodeId: string; visit?: number }) =>
    input.visit === undefined
      ? undefined
      : state.visits.find((v) => v.nodeId === input.nodeId && v.visit === input.visit)?.text
  return (
    <div className="awr-pvisit__body">
      <section className="awr-pvisit__part" data-part="received">
        <h4 className="awr-pvisit__label">{L.visitReceived}</h4>
        {received.length === 0 ? (
          state.input !== undefined && (
            <details className="awr-pvisit__fold">
              <summary>{L.visitRequest}</summary>
              <div className="awr-presults__plain">{state.input}</div>
            </details>
          )
        ) : (
          <ul className="awr-pvisit__inputs">
            {received.map((input, i) => {
              const text = textOf(input)
              return (
                <li key={i}>
                  <details className="awr-pvisit__fold">
                    <summary>
                      {input.visit !== undefined
                        ? L.visitTitle(nameOf(input.nodeId), input.visit)
                        : `${nameOf(input.nodeId)} · ${L.visitHandedIn}`}
                    </summary>
                    {text !== undefined && <div className="awr-presults__text">{render(text)}</div>}
                  </details>
                </li>
              )
            })}
          </ul>
        )}
      </section>
      <section className="awr-pvisit__part" data-part="output">
        <h4 className="awr-pvisit__label">{L.visitOutput}</h4>
        {visit.error && <p className="awr-presults__error">{visit.error}</p>}
        {visit.text ? (
          <div className="awr-presults__text">{render(visit.text)}</div>
        ) : (
          !visit.error && <p className="awr-presults__empty">{L.visitNoOutput}</p>
        )}
      </section>
      {visit.route && (
        <section className="awr-pvisit__part" data-part="route">
          <h4 className="awr-pvisit__label">{L.routeTaken(visit.route)}</h4>
          {visit.reason && (
            <p className="awr-pvisit__reason">
              <span className="awr-pvisit__why">{L.visitWhy}: </span>
              {visit.reason}
            </p>
          )}
        </section>
      )}
      {visit.tools && visit.tools.length > 0 && (
        <section className="awr-pvisit__part" data-part="tools">
          <h4 className="awr-pvisit__label">{L.visitTools(visit.tools.length)}</h4>
          <ol className="awr-pvisit__tools">
            {visit.tools.map((tool, i) => (
              <li key={i}>
                <details className="awr-pvisit__fold awr-ptoolcall">
                  <summary>
                    <code className="awr-ptoolcall__name">{tool.name}</code>
                    {tool.ok === false && (
                      <span className="awr-ptoolcall__state awr-ptoolcall__state--failed">
                        {L.toolFailed}
                      </span>
                    )}
                    {tool.ok === undefined && (
                      <span className="awr-ptoolcall__state">{L.toolRunning}</span>
                    )}
                  </summary>
                  <p className="awr-pvisit__label">{L.toolInput}</p>
                  <pre className="awr-ptoolcall__pre">{tool.input}</pre>
                  {tool.output !== undefined && (
                    <>
                      <p className="awr-pvisit__label">{L.toolResult}</p>
                      <pre className="awr-ptoolcall__pre">{tool.output}</pre>
                    </>
                  )}
                </details>
              </li>
            ))}
          </ol>
        </section>
      )}
      {visit.files && visit.files.length > 0 && (
        <section className="awr-pvisit__part" data-part="files">
          <h4 className="awr-pvisit__label">{L.visitFiles(visit.files.length)}</h4>
          <ul className="awr-pvisit__files">
            {visit.files.map((f) => (
              <li key={f.path} data-change={f.change}>
                {onOpenFile && f.change === 'written' ? (
                  <button
                    type="button"
                    className="awr-pvisit__file"
                    onClick={() => onOpenFile(f.path, visit)}
                  >
                    {f.path}
                  </button>
                ) : (
                  <span className="awr-pvisit__file">{f.path}</span>
                )}
                <span className="awr-pvisit__change">
                  {f.change === 'written' ? L.fileWritten : L.fileDeleted}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <VisitUsage visit={visit} L={L} />
      {extra}
    </div>
  )
}

/** Tokens and time of a visit, in one line. */
const VisitUsage = ({ visit, L }: { visit: PipelineVisitView; L: PipelineLabels }) => {
  const parts: string[] = []
  if (visit.usage && visit.usage.totalTokens > 0) {
    parts.push(
      L.usage(formatTokens(visit.usage.inputTokens), formatTokens(visit.usage.outputTokens)),
    )
  }
  if (visit.startedAt !== undefined && visit.endedAt !== undefined)
    parts.push(L.took(formatDuration(Math.max(0, visit.endedAt - visit.startedAt))))
  if (parts.length === 0) return null
  return <p className="awr-pvisit__usage">{parts.join(' · ')}</p>
}

/** What a run produced: the final answer, and every node's visit, with what it got and did. */
export const PipelineResults = ({
  state,
  definition,
  renderContent,
  footer,
  final,
  onOpenFile,
  renderVisitExtra,
  onVisitFocus,
  labels: over,
  showStatus = true,
}: PipelineResultsProps) => {
  const L = usePipelineLabels(over)
  const nameOf = (id: string) => definition.nodes.find((n) => n.id === id)?.name || id
  const render = (text: string) =>
    renderContent ? renderContent(text) : <div className="awr-presults__plain">{text}</div>
  const [open, setOpen] = useState<string | undefined>()
  const capped = state.capped && state.status !== 'running'
  return (
    <div className={`awr-presults awr-presults--${state.status}`}>
      <div className="awr-presults__summary">
        {showStatus && (
          <span
            className={`awr-presults__status awr-presults__status--${capped ? 'limit' : state.status}`}
          >
            {capped && state.status === 'done' ? L.limitStatus : L.runStatus[state.status]}
          </span>
        )}
        {state.runs > 0 && <span>{L.runsCount(state.runs)}</span>}
        {state.usage.totalTokens > 0 && (
          <span>
            {L.usage(formatTokens(state.usage.inputTokens), formatTokens(state.usage.outputTokens))}
          </span>
        )}
      </div>
      {state.error && (
        <p className="awr-presults__error" role="alert">
          {state.failedNode ? `${nameOf(state.failedNode)}: ` : ''}
          {state.error}
        </p>
      )}
      {state.stoppedBy && (
        <p className="awr-presults__note">
          {L.stoppedBy[state.stoppedBy]}
          {state.capped && state.stoppedBy !== 'aborted'
            ? ` ${L.cappedAt(nameOf(state.capped.nodeId), L.skippedBy[state.capped.reason])}`
            : ''}
        </p>
      )}
      <div className="awr-presults__columns">
        <section className="awr-presults__final" aria-label={L.finalAnswer}>
          <h3 className="awr-presults__heading">{L.finalAnswer}</h3>
          {final}
          {state.text ? (
            <div className="awr-presults__text">{render(state.text)}</div>
          ) : (
            !final && <p className="awr-presults__empty">{L.noOutputYet}</p>
          )}
        </section>
        <section className="awr-presults__outputs" aria-label={L.nodeOutputs}>
          <h3 className="awr-presults__heading">{L.nodeOutputs}</h3>
          {state.visits.length === 0 ? (
            <p className="awr-presults__empty">{L.noOutputYet}</p>
          ) : (
            <ol className="awr-presults__visits">
              {state.visits.map((visit) => {
                const key = visitKey(visit)
                return (
                  <li key={key}>
                    <details
                      className={`awr-pvisit awr-pvisit--${visit.status}`}
                      data-node={visit.nodeId}
                      data-visit={visit.visit}
                      open={open === key}
                      onToggle={(e) => {
                        const isOpen = (e.currentTarget as HTMLDetailsElement).open
                        if (isOpen === (open === key)) return
                        setOpen(isOpen ? key : undefined)
                        onVisitFocus?.(isOpen ? visit : undefined)
                      }}
                    >
                      <summary className="awr-pvisit__summary">
                        <span className="awr-pvisit__name">
                          {L.visitTitle(nameOf(visit.nodeId), visit.visit)}
                        </span>
                        {visit.route && (
                          <span className="awr-pvisit__route">{L.routeTaken(visit.route)}</span>
                        )}
                        <span className="awr-pvisit__status">
                          {
                            L.nodeStatus[
                              visit.status === 'stopped'
                                ? 'idle'
                                : (visit.status as 'running' | 'done' | 'failed')
                            ]
                          }
                        </span>
                      </summary>
                      {visit.from.length > 0 && (
                        <p className="awr-pvisit__from">
                          {L.receivedFrom(visit.from.map(nameOf).join(', '))}
                        </p>
                      )}
                      {open === key && (
                        <VisitDetails
                          visit={visit}
                          state={state}
                          nameOf={nameOf}
                          render={render}
                          onOpenFile={onOpenFile}
                          extra={renderVisitExtra?.(visit)}
                          L={L}
                        />
                      )}
                    </details>
                  </li>
                )
              })}
            </ol>
          )}
        </section>
      </div>
      {footer}
    </div>
  )
}

export interface PipelineIssuesProps {
  validation: PipelineValidation
  /**
   * Notes shown after the errors and warnings, as information (`pipelineIssueView`: a loop the
   * limits bound). The editor moves the core's bounded-loop warning here.
   */
  notes?: PipelineNote[]
  /** An issue was picked: select what it is about. */
  onPick?: (issue: PipelineIssue) => void
  labels?: PipelineLabelsOverride
}

/** The definition's errors, warnings and notes as a list; each one leads to its node or edge. */
export const PipelineIssues = ({
  validation,
  notes = [],
  onPick,
  labels: over,
}: PipelineIssuesProps) => {
  const L = usePipelineLabels(over)
  const rows = [
    ...validation.errors.map((issue) => ({
      issue,
      kind: 'error' as const,
      label: L.issueError,
      text: issue.message,
    })),
    ...validation.warnings.map((issue) => ({
      issue,
      kind: 'warning' as const,
      label: L.issueWarning,
      text: issue.message,
    })),
    ...notes.map((note) => ({
      issue: note.issue,
      kind: 'info' as const,
      label: L.issueInfo,
      text: L.loopBounded(note.maxNodeVisits, note.maxRuns),
    })),
  ]
  if (rows.length === 0) return <p className="awr-pissues__none">{L.noIssues}</p>
  return (
    <ul className="awr-pissues">
      {rows.map(({ issue, kind, label, text }, index) => (
        <li key={index}>
          <button
            type="button"
            className={`awr-pissue awr-pissue--${kind}`}
            onClick={() => onPick?.(issue)}
          >
            <span className="awr-pissue__kind">{label}</span>
            <span className="awr-pissue__text">{text}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}

const IDLE = createInitialPipelineState()

/**
 * The pipeline editor: a canvas of nodes and connections, an inspector for what is selected, a
 * toolbar, and - with a `controller` - a run bar, live statuses and the results. Controlled:
 * `value` in, `onChange` out. Import `@dudko.dev/agent-web-react/pipeline.css` for its styles.
 */
export const PipelineEditor = (props: PipelineEditorProps) => {
  const {
    value,
    onChange,
    controller,
    showToolbar = true,
    showInspector = true,
    showRunBar = true,
    showRunSteering = true,
    multilineRequest = false,
    showResults = true,
    showIssues = true,
    showImport = true,
    showExport = true,
    showCode = true,
    showZoom = true,
    showGrid = true,
    snap = 20,
    readOnly = false,
    narrowWidth = 760,
    renderNode,
    renderContent,
    slots,
    theme,
    className,
    allowFullscreen = false,
  } = props
  const L = usePipelineLabels(props.labels)
  const state: PipelineUiState = controller ?? IDLE
  // A step held at a pause has been announced (the core visits it before its pause check) but has
  // not started: its card and its row in the results say it waits, not that it plans.
  const heldKey =
    controller?.isRunning && controller.paused ? (controller.held ?? []).join('\n') : ''
  const shown = useMemo<PipelineUiState>(() => {
    if (!heldKey) return state
    const held = heldKey.split('\n')
    const nodes = { ...state.nodes }
    for (const id of held) {
      const view = nodes[id]
      if (view?.status !== 'running') continue
      const { activity, ...rest } = view
      void activity
      nodes[id] = { ...rest, status: 'waiting' }
    }
    // Its visit has not begun either: not a row of the results until it does.
    const visits = state.visits.filter((v) => !(v.status === 'running' && held.includes(v.nodeId)))
    return { ...state, nodes, visits }
  }, [state, heldKey])
  const viewOf = useCallback((nodeId: string) => pipelineNodeView(shown, nodeId), [shown])
  const validate = props.validate ?? validatePipeline

  // What is drawn: every edge has an id and every node a place. Edits start from this, so the
  // first edit of a definition written by hand also writes those down.
  const def = useMemo(() => autoLayout(ensureEdgeIds(value)), [value])
  const validation = useMemo(() => validate(def), [validate, def])
  // A loop the limits bound is a note, not a warning.
  const issueView = useMemo(() => pipelineIssueView(def, validation), [def, validation])
  const invalid = useMemo(() => {
    const nodes = new Set<string>()
    const edges = new Set<string>()
    for (const issue of validation.errors) {
      const target = issueTarget(issue, def)
      if (target?.kind === 'edge') edges.add(target.id)
      else if (target?.kind === 'node') nodes.add(target.id)
    }
    return { nodes, edges }
  }, [validation, def])

  // ── Selection ──────────────────────────────────────────────────────────────
  const [ownSelection, setOwnSelection] = useState<PipelineSelection>(null)
  const rawSelection = props.selection !== undefined ? props.selection : ownSelection
  // Whatever was selected may be gone (deleted, another document loaded).
  const selection = useMemo<PipelineSelection>(() => {
    if (!rawSelection) return null
    const exists =
      rawSelection.kind === 'node'
        ? def.nodes.some((n) => n.id === rawSelection.id)
        : def.edges.some((e) => e.id === rawSelection.id)
    return exists ? rawSelection : null
  }, [rawSelection, def])
  const { onSelectionChange } = props
  const select = useCallback(
    (next: PipelineSelection) => {
      setOwnSelection(next)
      onSelectionChange?.(next)
    },
    [onSelectionChange],
  )

  // ── Layout: wide (inspector beside) or narrow (inspector as a bottom sheet) ─
  const rootRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<CanvasHandle>(null)
  const inspectorRef = useRef<HTMLDivElement>(null)
  // A first guess from the window, so that a phone does not draw the wide layout for a frame.
  const [narrow, setNarrow] = useState(
    () => typeof window !== 'undefined' && window.innerWidth < narrowWidth,
  )
  useEffect(() => {
    const el = rootRef.current
    if (!el) return
    const measure = () => setNarrow(el.getBoundingClientRect().width < narrowWidth)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [narrowWidth])
  const [sheetOpen, setSheetOpen] = useState(false)
  const [issuesOpen, setIssuesOpen] = useState(false)
  const [codeOpen, setCodeOpen] = useState(false)
  const [resultsOpen, setResultsOpen] = useState(true)
  // Full screen: the editor over the page (CSS), controlled or its own.
  const [ownFullscreen, setOwnFullscreen] = useState(false)
  const fullscreen = allowFullscreen && (props.fullscreen ?? ownFullscreen)
  const { onFullscreenChange } = props
  const setFullscreen = useCallback(
    (next: boolean) => {
      setOwnFullscreen(next)
      onFullscreenChange?.(next)
    },
    [onFullscreenChange],
  )
  useEffect(() => {
    if (!fullscreen) return
    const root = document.documentElement
    const before = root.style.overflow
    // The page under it does not scroll while the editor covers it.
    root.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => {
      // Escape leaves full screen - unless a dialog of the editor (Copy as code) is the one open.
      if (e.key !== 'Escape' || e.defaultPrevented) return
      if (rootRef.current?.querySelector('dialog[open]')) return
      setFullscreen(false)
    }
    document.addEventListener('keydown', onKey)
    return () => {
      root.style.overflow = before
      document.removeEventListener('keydown', onKey)
    }
  }, [fullscreen, setFullscreen])
  // The visit opened in the results: its node is highlighted and brought into view.
  const [focusedVisit, setFocusedVisit] = useState<PipelineVisitView | undefined>()
  const highlighted = focusedVisit?.nodeId ?? props.highlightNode
  useEffect(() => {
    if (highlighted) canvasRef.current?.reveal(highlighted)
  }, [highlighted])
  const [notice, setNotice] = useState<string | undefined>()
  const [ownInput, setOwnInput] = useState('')
  const input = props.input ?? ownInput
  const setInput = (text: string) => {
    setOwnInput(text)
    props.onInputChange?.(text)
  }
  const [loads, setLoads] = useState(0)

  const focusFields = useRef(false)
  const openInspector = useCallback(
    (target: PipelineSelection) => {
      select(target)
      setSheetOpen(true)
      focusFields.current = true
    },
    [select],
  )
  useEffect(() => {
    if (!focusFields.current) return
    focusFields.current = false
    inspectorRef.current?.querySelector<HTMLElement>('[data-awr-first-field]')?.focus()
  })

  const pendingFocus = useRef<string | undefined>(undefined)
  useEffect(() => {
    const id = pendingFocus.current
    if (!id || !def.nodes.some((n) => n.id === id)) return
    pendingFocus.current = undefined
    canvasRef.current?.focus({ kind: 'node', id })
  })

  // ── What the canvas draws ──────────────────────────────────────────────────
  const canvasNodes = useMemo<CanvasNode[]>(
    () =>
      def.nodes.map((node) => {
        const view = viewOf(node.id)
        const routes = node.routes ?? []
        return {
          id: node.id,
          x: node.position?.x ?? 0,
          y: node.position?.y ?? 0,
          label: node.name || node.id,
          description: [
            def.entry === node.id ? `${L.entry}.` : '',
            L.nodeDescription(L.nodeStatus[view.status], view.visits),
          ]
            .filter(Boolean)
            .join(' '),
          ...(routes.length > 0
            ? {
                ports: [
                  { id: OUTPUT_PORT, label: L.anyOutput },
                  ...routes.map((r) => ({ id: routePortId(r.label), label: r.label })),
                ],
              }
            : {}),
        }
      }),
    [def, viewOf, L],
  )
  const canvasEdges = useMemo<CanvasEdge[]>(
    () =>
      def.edges.map((edge) => {
        const id = edge.id as string
        const run = state.edges[id]
        const source = def.nodes.find((n) => n.id === edge.from)
        const label = conditionSummary(edge.when, L)
        const route = edge.when?.kind === 'route' ? edge.when.label : undefined
        const routed = route !== undefined && source?.routes?.some((r) => r.label === route)
        return {
          id,
          from: edge.from,
          to: edge.to,
          ...(routed ? { fromPort: routePortId(route as string) } : {}),
          ...(label ? { label } : {}),
          tone: invalid.edges.has(id)
            ? 'danger'
            : run?.live
              ? 'active'
              : run && run.count > 0
                ? 'done'
                : run
                  ? 'muted'
                  : 'default',
        }
      }),
    [def, state.edges, invalid, L],
  )
  const modelLabel = useCallback(
    (node: PipelineNode) =>
      node.model ? props.models?.find((m) => m.id === node.model)?.label : undefined,
    [props.models],
  )

  // ── Edits ──────────────────────────────────────────────────────────────────
  const handleAdd = () => {
    const id = uniqueNodeId(def, 'agent')
    const canvas = canvasRef.current
    const size = canvas?.getSize()
    let position = { x: 0, y: 0 }
    if (canvas && size && size.width > 0) {
      const middle = screenToWorld({ x: size.width / 2, y: size.height / 2 }, canvas.getViewport())
      position = snapPoint({ x: middle.x - 120, y: middle.y - 48 }, snap)
    }
    // Never exactly on top of another node.
    while (def.nodes.some((n) => n.position?.x === position.x && n.position?.y === position.y)) {
      position = { x: position.x + 40, y: position.y + 40 }
    }
    onChange(addNode(def, { id, name: L.newNodeName(def.nodes.length + 1), position }))
    select({ kind: 'node', id })
    pendingFocus.current = id
  }
  const handleDelete = (target: PipelineSelection = selection) => {
    if (!target || readOnly) return
    onChange(target.kind === 'node' ? removeNode(def, target.id) : removeEdge(def, target.id))
    select(null)
  }
  const handleConnect = ({ from, to, fromPort }: CanvasConnection) => {
    const route = fromPort?.startsWith('route:') ? fromPort.slice('route:'.length) : undefined
    const next = addEdge(def, {
      from,
      to,
      ...(route !== undefined ? { when: { kind: 'route', label: route } } : {}),
    })
    if (next === def) return
    onChange(next)
    const added = next.edges[next.edges.length - 1]
    select({ kind: 'edge', id: added.id as string })
  }
  const fileRef = useRef<HTMLInputElement>(null)
  const handleImport = async (file: File | undefined) => {
    if (!file) return
    try {
      onChange(parsePipelineJson(await file.text()))
      setNotice(undefined)
      select(null)
      setLoads((n) => n + 1)
    } catch (err) {
      setNotice(L.importFailed(errMessage(err)))
    }
  }
  const handleExport = () =>
    download(`${slugifyId(def.name ?? '') || 'pipeline'}.json`, `${JSON.stringify(def, null, 2)}\n`)
  const pickIssue = (issue: PipelineIssue) => {
    const target = issueTarget(issue, def)
    setIssuesOpen(false)
    if (!target) {
      select(null)
      setSheetOpen(true)
      return
    }
    select(target)
    canvasRef.current?.focus(target)
  }

  // ── Run ────────────────────────────────────────────────────────────────────
  const running = controller?.isRunning ?? false
  const canRun = Boolean(controller) && validation.ok && input.trim().length > 0
  // A multi-line request grows with its text (CSS caps it; then it scrolls).
  const requestRef = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const el = requestRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight + 2}px`
  }, [input, multilineRequest])

  // Pause / Resume: the controller can, and the host has not turned them off.
  const steerable =
    showRunSteering &&
    typeof controller?.pause === 'function' &&
    typeof controller?.resume === 'function'
  const paused = steerable && running && Boolean(controller?.paused)
  const [note, setNote] = useState('')
  const noteRef = useRef<HTMLInputElement>(null)
  const pauseRef = useRef<HTMLButtonElement>(null)
  // Pause and Resume replace each other: the focus moves with them, never to the page.
  const moveFocus = useRef(false)
  useEffect(() => {
    if (!moveFocus.current) return
    moveFocus.current = false
    ;(paused ? noteRef.current : pauseRef.current)?.focus()
  }, [paused])
  const pause = () => {
    moveFocus.current = true
    controller?.pause?.()
  }
  const resume = () => {
    moveFocus.current = true
    const text = note.trim()
    controller?.resume?.(text || undefined)
    setNote('')
  }
  // The run bar's status badge comes with the steering (it says Pausing / Paused before …); without
  // it the results' summary carries the status, as it always did.
  const runStatus = steerable
    ? pipelineRunBarStatus(
        { ...state, paused, held: controller.held ?? [] },
        L,
        (id) => def.nodes.find((n) => n.id === id)?.name || id,
      )
    : undefined

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!controller) return
    if (paused) {
      resume()
      return
    }
    if (running) {
      controller.stop()
      return
    }
    if (!canRun) return
    setResultsOpen(true)
    void controller.run(input.trim())
  }

  // Say what the run does, for someone who cannot watch the nodes light up.
  const said = useRef<Record<string, string>>({})
  const [announcement, setAnnouncement] = useState('')
  useEffect(() => {
    const now: Record<string, string> = {}
    let message = ''
    for (const [id, node] of Object.entries(state.nodes)) {
      now[id] = `${node.status}:${node.visits}`
      if (said.current[id] !== now[id] && node.status !== 'idle' && node.status !== 'waiting') {
        const name = def.nodes.find((n) => n.id === id)?.name || id
        message = L.announceNode(name, L.nodeStatus[node.status])
        // And bring the node that started into view, where the graph is larger than the canvas.
        if (node.status === 'running') canvasRef.current?.reveal(id)
      }
    }
    said.current = now
    if (message) setAnnouncement(message)
  }, [state.nodes, def.nodes, L])

  const title = inspectorTitle(def, selection, L)
  const errorCount = validation.errors.length
  const warningCount = issueView.warnings.length
  const noteCount = issueView.notes.length
  const hasRun = state.status !== 'idle'
  const resultsId = useId()
  const issuesId = useId()
  const inspectorId = useId()

  const tool = (
    key: string,
    label: string,
    icon: ReactNode,
    onClick: () => void,
    options: { disabled?: boolean; text?: boolean; primary?: boolean; hideNarrow?: boolean } = {},
  ) => (
    <button
      key={key}
      type="button"
      className={`awr-pbtn awr-ptool${options.primary ? ' awr-pbtn--primary' : ''}${options.hideNarrow ? ' awr-ptool--wide-only' : ''}`}
      aria-label={label}
      title={label}
      data-tool={key}
      disabled={options.disabled}
      onClick={onClick}
    >
      {icon}
      {options.text !== false && <span className="awr-ptool__text">{label}</span>}
    </button>
  )

  return (
    <div
      ref={rootRef}
      className={[
        'awr-pipeline',
        narrow ? 'awr-pipeline--narrow' : '',
        fullscreen ? 'awr-pipeline--fullscreen' : '',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      data-fullscreen={fullscreen ? '' : undefined}
      data-awr-theme={theme}
      data-status={state.status}
    >
      {showToolbar && (
        <div className="awr-pipeline__toolbar" role="toolbar" aria-label={L.toolbar}>
          {slots?.toolbarStart}
          {!readOnly && (
            <div className="awr-ptools">
              {tool('add', L.addNode, <PlusIcon size={16} />, handleAdd, { primary: true })}
              {tool('delete', L.deleteSelected, <TrashIcon size={16} />, () => handleDelete(), {
                disabled: !selection,
              })}
            </div>
          )}
          {showZoom && (
            <div className="awr-ptools">
              {tool(
                'zoom-out',
                L.zoomOut,
                <MinusIcon size={16} />,
                () => canvasRef.current?.zoomOut(),
                { text: false, hideNarrow: true },
              )}
              {tool(
                'zoom-in',
                L.zoomIn,
                <PlusIcon size={16} />,
                () => canvasRef.current?.zoomIn(),
                { text: false, hideNarrow: true },
              )}
              {tool('fit', L.fit, <FitIcon size={16} />, () => canvasRef.current?.fit())}
            </div>
          )}
          {(showImport || showExport || showCode) && (
            <div className="awr-ptools">
              {showImport &&
                !readOnly &&
                tool('import', L.importJson, <UploadIcon size={16} />, () =>
                  fileRef.current?.click(),
                )}
              {showExport && tool('export', L.exportJson, <DownloadIcon size={16} />, handleExport)}
              {showCode &&
                tool('code', L.copyCode, <CodeIcon size={16} />, () => setCodeOpen(true))}
            </div>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(e) => {
              void handleImport(e.target.files?.[0])
              e.target.value = ''
            }}
          />
          <span className="awr-pipeline__spacer" />
          {slots?.toolbarEnd}
          {allowFullscreen && (
            <div className="awr-ptools">
              {tool(
                'fullscreen',
                fullscreen ? L.exitFullscreen : L.fullscreen,
                fullscreen ? <ShrinkIcon size={16} /> : <ExpandIcon size={16} />,
                () => setFullscreen(!fullscreen),
                { text: false },
              )}
            </div>
          )}
          {showIssues && (
            <div className="awr-pipeline__issues">
              <button
                type="button"
                className={`awr-pbtn awr-pissues-chip${errorCount ? ' awr-pissues-chip--error' : warningCount ? ' awr-pissues-chip--warning' : ' awr-pissues-chip--ok'}`}
                aria-expanded={issuesOpen}
                aria-controls={issuesId}
                data-tool="issues"
                onClick={() => setIssuesOpen((open) => !open)}
              >
                {errorCount || warningCount ? <AlertIcon size={15} /> : <CheckIcon size={15} />}
                <span className="awr-pipeline__sr">{L.issues}: </span>
                <span className="awr-pissues-chip__text">
                  {errorCount || warningCount
                    ? [
                        errorCount ? L.errors(errorCount) : '',
                        warningCount ? L.warnings(warningCount) : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')
                    : noteCount
                      ? `${L.noIssues} · ${L.notes(noteCount)}`
                      : L.noIssues}
                </span>
                <span className="awr-pissues-chip__count" aria-hidden="true">
                  {errorCount + warningCount || ''}
                </span>
              </button>
              {issuesOpen && (
                <div id={issuesId} className="awr-pipeline__issues-panel">
                  <PipelineIssues
                    validation={{ ...validation, warnings: issueView.warnings }}
                    notes={issueView.notes}
                    onPick={pickIssue}
                    labels={props.labels}
                  />
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {notice && (
        <div className="awr-pipeline__notice" role="alert">
          <span>{notice}</span>
          <button
            type="button"
            className="awr-pbtn awr-pbtn--icon"
            aria-label={L.close}
            onClick={() => setNotice(undefined)}
          >
            <XIcon size={14} />
          </button>
        </div>
      )}

      <div className="awr-pipeline__stage">
        <Canvas
          ref={canvasRef}
          className="awr-pipeline__canvas"
          nodes={canvasNodes}
          edges={canvasEdges}
          selection={selection}
          onSelectionChange={select}
          onNodeMove={(id, position) => onChange(moveNode(def, id, position))}
          onConnect={handleConnect}
          onDelete={handleDelete}
          onOpen={openInspector}
          snap={snap}
          showGrid={showGrid}
          showControls={false}
          readOnly={readOnly}
          fitKey={`${props.fitKey ?? ''}:${loads}`}
          // A phone shows a wide graph from its entry, readable, and a small one whole; Fit
          // shows all of it.
          autoFitMinZoom={props.autoFitMinZoom ?? (narrow ? 0.7 : undefined)}
          {...(props.autoFitMinZoom === undefined && narrow
            ? { autoFitWholeZoom: NARROW_WHOLE_ZOOM }
            : {})}
          {...(props.minZoom !== undefined ? { minZoom: props.minZoom } : {})}
          {...(props.autoFitMaxZoom !== undefined ? { autoFitMaxZoom: props.autoFitMaxZoom } : {})}
          labels={L.canvas}
          renderNode={(canvasNode, nodeState) => {
            const node = def.nodes.find((n) => n.id === canvasNode.id) as PipelineNode
            const view = viewOf(node.id)
            const entry = def.entry === node.id
            const bad = invalid.nodes.has(node.id)
            const card = (
              <PipelineNodeCard
                node={node}
                view={view}
                entry={entry}
                invalid={bad}
                highlighted={highlighted === node.id}
                modelLabel={modelLabel(node)}
                labels={props.labels}
              />
            )
            return renderNode
              ? renderNode({ node, view, entry, selected: nodeState.selected, invalid: bad, card })
              : card
          }}
        >
          {def.nodes.length === 0 && <p className="awr-pipeline__empty">{L.emptyCanvas}</p>}
          {slots?.canvas}
        </Canvas>

        {showInspector && (
          <aside
            ref={inspectorRef}
            id={inspectorId}
            className={`awr-pipeline__inspector${sheetOpen ? ' is-open' : ''}`}
            aria-label={L.inspector}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && narrow && sheetOpen) setSheetOpen(false)
            }}
          >
            <div className="awr-pipeline__inspector-head">
              <button
                type="button"
                className="awr-pipeline__inspector-title"
                aria-expanded={narrow ? sheetOpen : undefined}
                aria-label={narrow ? (sheetOpen ? L.collapse : L.expand) : undefined}
                disabled={!narrow}
                onClick={() => setSheetOpen((open) => !open)}
              >
                <span className="awr-pipeline__inspector-kind">{title.kind}</span>
                <span className="awr-pipeline__inspector-name">{title.name}</span>
                <ChevronIcon size={16} className="awr-pipeline__inspector-chevron" />
              </button>
              {selection && (
                <button
                  type="button"
                  className="awr-pbtn awr-pbtn--icon"
                  aria-label={L.close}
                  onClick={() => {
                    select(null)
                    setSheetOpen(false)
                  }}
                >
                  <XIcon size={16} />
                </button>
              )}
            </div>
            <div className="awr-pipeline__inspector-body">
              <PipelineInspector
                value={def}
                onChange={onChange}
                selection={selection}
                onSelectionChange={select}
                models={props.models}
                skills={props.skills}
                tools={props.tools}
                mcpServers={props.mcpServers}
                readOnly={readOnly}
                footer={slots?.inspectorFooter}
                labels={props.labels}
              />
            </div>
          </aside>
        )}
      </div>

      {controller && (showRunBar || showResults) && (
        <div className="awr-pipeline__dock">
          {showRunBar && (
            <form
              className="awr-pipeline__run"
              onSubmit={submit}
              role="group"
              aria-label={L.runBar}
            >
              {runStatus && (
                <span
                  className={`awr-pipeline__status awr-pipeline__status--${runStatus.tone}`}
                  data-tone={runStatus.tone}
                >
                  {runStatus.text}
                </span>
              )}
              {paused ? (
                <input
                  ref={noteRef}
                  className="awr-pinput awr-pipeline__run-input awr-pipeline__run-note"
                  value={note}
                  placeholder={L.runNotePlaceholder}
                  aria-label={L.runNote}
                  enterKeyHint="send"
                  onChange={(e) => setNote(e.target.value)}
                />
              ) : multilineRequest ? (
                <div className="awr-pipeline__run-field">
                  <textarea
                    ref={requestRef}
                    className="awr-pinput awr-pipeline__run-input awr-pipeline__run-input--multi"
                    value={input}
                    rows={1}
                    placeholder={L.runPlaceholder}
                    aria-label={L.runInput}
                    aria-describedby={`${resultsId}-hint`}
                    disabled={running}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                        e.preventDefault()
                        e.currentTarget.form?.requestSubmit()
                      }
                    }}
                  />
                  <small id={`${resultsId}-hint`} className="awr-pipeline__run-hint">
                    {L.runHint}
                  </small>
                </div>
              ) : (
                <input
                  className="awr-pinput awr-pipeline__run-input"
                  value={input}
                  placeholder={L.runPlaceholder}
                  aria-label={L.runInput}
                  disabled={running}
                  enterKeyHint="go"
                  onChange={(e) => setInput(e.target.value)}
                />
              )}
              <div className="awr-pipeline__run-actions">
                {/* Keyed: Stop is never the DOM node that becomes Run. A run that ends inside the
                    click (React draws it before the browser's default action) would otherwise turn
                    the clicked button into a submit button, and the click would start a new run. */}
                {running ? (
                  <button
                    key="stop"
                    type="button"
                    className="awr-pbtn awr-pbtn--stop awr-pipeline__run-btn"
                    onClick={() => controller?.stop()}
                  >
                    <StopIcon size={15} />
                    {L.stop}
                  </button>
                ) : (
                  <button
                    key="run"
                    type="submit"
                    className="awr-pbtn awr-pbtn--primary awr-pipeline__run-btn"
                    disabled={!canRun}
                    title={validation.ok ? undefined : L.fixErrorsFirst}
                  >
                    <PlayIcon size={15} />
                    {L.run}
                  </button>
                )}
                {steerable &&
                  running &&
                  (paused ? (
                    <button
                      key="resume"
                      type="button"
                      className="awr-pbtn awr-pbtn--primary awr-pipeline__run-btn"
                      onClick={resume}
                    >
                      <PlayIcon size={15} />
                      {L.resume}
                    </button>
                  ) : (
                    <button
                      key="pause"
                      ref={pauseRef}
                      type="button"
                      className="awr-pbtn awr-pipeline__run-btn"
                      onClick={pause}
                    >
                      <PauseIcon size={15} />
                      {L.pause}
                    </button>
                  ))}
                {showResults && hasRun && (
                  <button
                    type="button"
                    className="awr-pbtn awr-pipeline__results-toggle"
                    aria-expanded={resultsOpen}
                    aria-controls={resultsId}
                    aria-label={resultsOpen ? L.hideResults : L.showResults}
                    onClick={() => setResultsOpen((open) => !open)}
                  >
                    <span className="awr-ptool__text">{L.results}</span>
                    <ChevronIcon
                      size={16}
                      className={resultsOpen ? 'awr-pipeline__chevron--up' : undefined}
                    />
                  </button>
                )}
                {slots?.runBarEnd}
              </div>
            </form>
          )}
          {showResults && hasRun && resultsOpen && (
            <div id={resultsId} className="awr-pipeline__results">
              <PipelineResults
                state={shown}
                definition={def}
                showStatus={!(showRunBar && runStatus)}
                renderContent={renderContent}
                footer={slots?.resultsFooter}
                final={slots?.resultsFinal}
                onOpenFile={props.onOpenFile}
                renderVisitExtra={props.renderVisitExtra}
                onVisitFocus={setFocusedVisit}
                labels={props.labels}
              />
            </div>
          )}
        </div>
      )}

      {showCode && (
        <PipelineCodeDialog
          definition={def}
          open={codeOpen}
          onClose={() => setCodeOpen(false)}
          input={input.trim() || undefined}
          labels={props.labels}
        />
      )}
      <span className="awr-pipeline__sr" role="status" aria-live="polite">
        {announcement}
      </span>
    </div>
  )
}
