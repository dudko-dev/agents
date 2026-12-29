import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { PipelineDefinition } from '@dudko.dev/agent-web'
import type { AgentLabelsOverride, GraphView } from '@dudko.dev/agent-web-ui'
import {
  autoLayout,
  defaultPipelineLabels,
  graphForStudio,
  graphSheetLayout,
  graphVersionCanvas,
  type PipelineLabels,
  type PipelineLabelsOverride,
} from '@dudko.dev/agent-web-ui/pipeline'
import { definitionToDocument } from '@dudko.dev/agent-web-ui/pipeline-format'
import { useDialogLayer } from '../components/dialog-layers.js'
import { DownloadIcon, ExternalIcon, XIcon } from '../components/icons.js'
import { useLabels } from '../labels.js'
import { GraphVisits } from './GraphVisits.js'
import { usePipelineLabels } from './labels.js'
import { PipelineEditor, type PipelineController } from './PipelineEditor.js'

export interface GraphSheetProps {
  /** The run's graph (`ChatMessage.graph`, or the live run's `graph`). */
  graph: GraphView
  onClose: () => void
  /**
   * "Open in Studio": the host hands the shown version over (the app writes it to the shared
   * storage of its origin and opens Pipeline Studio) - as `graphForStudio` makes it: the workers
   * nodes ran on are not model ids. Without it there is no such button.
   */
  onOpenInStudio?: (definition: PipelineDefinition, version: number) => void
  /** "Download JSON" (default true): the shown version as a pipeline document. */
  showDownload?: boolean
  /**
   * The versions under the canvas (default true). They are drawn when there is something to
   * choose or to see there: a second version, or an edit that was refused or waits.
   */
  showTimeline?: boolean
  /** Replace the timeline. */
  renderTimeline?: (ctx: GraphTimelineContext) => ReactNode
  labels?: AgentLabelsOverride
  /** Force a colour scheme (default: the system's). */
  theme?: 'light' | 'dark'
  className?: string
  /**
   * A node (and a visit of it) to open at once: its visits beside the canvas - the chat's
   * activity line opens a visit this way.
   */
  focus?: { nodeId: string; visit?: number }
  /** A node's answer and what it was handed (Markdown in the app); plain text without it. */
  renderContent?: (text: string) => ReactNode
}

export interface GraphTimelineContext {
  graph: GraphView
  /** The version shown (its number). */
  selected: number
  select: (version: number) => void
}

/** The live run as the editor's controller: the statuses, no Run / Stop (the chat runs it). */
export const staticPipelineController = (graph: GraphView): PipelineController => ({
  ...graph.run,
  run: async () => undefined,
  stop: () => undefined,
  isRunning: graph.run.status === 'running',
})

// The sheet's own layout of a graph without positions: columns closer than the editor's (a viewer
// moves nothing), so a chain of a few nodes fits a wide canvas readable.
const SHEET_LAYOUT = { columnGap: 290, rowGap: 140 }
// A small graph in a big canvas is drawn larger than its natural size, up to this.
const SHEET_FIT_MAX_ZOOM = 1.5
// Under this width the summary goes under the canvas, folded (the editor's narrow width).
const SHEET_NARROW = 760

const useNarrow = (width: number): boolean => {
  const query = `(max-width: ${width - 1}px)`
  const [narrow, setNarrow] = useState(
    () => typeof window !== 'undefined' && !!window.matchMedia?.(query).matches,
  )
  useEffect(() => {
    const list = typeof window !== 'undefined' ? window.matchMedia?.(query) : undefined
    if (!list) return
    const on = () => setNarrow(list.matches)
    on()
    list.addEventListener('change', on)
    return () => list.removeEventListener('change', on)
  }, [query])
  return narrow
}

/**
 * The chat's words on the node cards, where the host has not set the pipeline's own
 * (a `PipelineLabelsProvider` above the chat wins).
 */
const useCardLabels = (L: ReturnType<typeof useLabels>): PipelineLabelsOverride => {
  const host = usePipelineLabels()
  return useMemo(() => {
    const over: PipelineLabelsOverride = {}
    const own = <K extends keyof PipelineLabels>(key: K) => host[key] === defaultPipelineLabels[key]
    if (own('entry')) over.entry = L.graphEntry
    if (own('defaultModel')) over.defaultModel = L.graphDefaultModel
    if (own('activityPlanning')) over.activityPlanning = L.graphPlanning
    if (own('activityReplanning')) over.activityReplanning = L.graphReplanning
    if (own('activityAnswering')) over.activityAnswering = L.graphAnswering
    if (own('activityTool')) over.activityTool = L.graphUsingTool
    if (own('skippedBy')) over.skippedBy = L.graphSkippedBy
    if (own('nodeStatus'))
      over.nodeStatus = {
        idle: L.graphNotRun,
        running: L.graphRunStatus.running,
        done: L.graphRunStatus.done,
        failed: L.graphRunStatus.failed,
        skipped: L.graphNotRun,
      }
    return over
  }, [host, L])
}

const fileName = (name: string): string =>
  `${name.replace(/[^\w.-]+/g, '-').replace(/^-|-$/g, '') || 'graph'}.json`

/**
 * The graph of agents a run in the Orchestrator mode laid out, in a sheet over the chat: the
 * pipeline editor read-only (the node cards with their live status, the edges that fired, the
 * inspector with each visit), a timeline of the graph's versions - the planner's, then each edit -
 * where picking one draws it with what changed (added nodes marked, removed ones as ghosts), the
 * edits that were refused or wait for the person, and "Open in Studio" / "Download JSON". On a
 * phone it fills the screen and the inspector is a bottom sheet (the editor's narrow layout).
 */
export const GraphSheet = ({
  graph,
  onClose,
  onOpenInStudio,
  showDownload = true,
  showTimeline = true,
  renderTimeline,
  labels,
  theme,
  className,
  focus,
  renderContent,
}: GraphSheetProps) => {
  const L = useLabels(labels)
  const cardLabels = useCardLabels(L)
  // The node whose visits are shown (a click on its card, or `focus`), and the visit to open.
  const [shown, setShown] = useState<{ nodeId: string; visit?: number } | undefined>(focus)
  useEffect(() => {
    if (focus) setShown(focus)
  }, [focus?.nodeId, focus?.visit])
  const latest = graph.versions[graph.versions.length - 1]?.version ?? 1
  const [picked, setPicked] = useState<number | undefined>(undefined)
  // Following the run: the newest version until the person picks one.
  const selected = picked ?? latest
  const index = Math.max(
    0,
    graph.versions.findIndex((v) => v.version === selected),
  )
  const version = graph.versions[index]
  const before = index > 0 ? graph.versions[index - 1] : undefined
  const canvas = useMemo(
    () =>
      version
        ? graphVersionCanvas(before?.definition, version.definition)
        : { definition: undefined },
    [before, version],
  )
  const controller = useMemo(() => staticPipelineController(graph), [graph])
  const narrow = useNarrow(SHEET_NARROW)
  // The canvas's box: a wide one draws the graph in as many bands as make it largest. A phone
  // keeps one band, opened readable at its first node (the editor's narrow fit).
  const boxRef = useRef<HTMLDivElement>(null)
  const hasCanvas = Boolean(canvas.definition)
  const [box, setBox] = useState<{ width: number; height: number } | undefined>(undefined)
  useEffect(() => {
    const el = boxRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      setBox((was) =>
        was && Math.abs(was.width - width) < 40 && Math.abs(was.height - height) < 40
          ? was
          : { width, height },
      )
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [hasCanvas])
  const drawn = useMemo(() => {
    if (!canvas.definition) return undefined
    if (narrow || !box) return autoLayout(canvas.definition, SHEET_LAYOUT)
    return graphSheetLayout(canvas.definition, {
      ...box,
      ...SHEET_LAYOUT,
      maxZoom: SHEET_FIT_MAX_ZOOM,
    })
  }, [canvas.definition, narrow, box])
  const layoutKey = drawn?.nodes.map((n) => `${n.position?.x},${n.position?.y}`).join(';')
  const isTop = useDialogLayer()
  const closeRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    closeRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTop()) {
        e.preventDefault()
        onClose()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [isTop, onClose])
  // The version shown is in view on the strip (a phone holds two or three): scrolled sideways, the
  // strip only.
  const timelineRef = useRef<HTMLOListElement>(null)
  useEffect(() => {
    const strip = timelineRef.current
    const chip = strip?.querySelector('.awr-graph__chip.is-on')?.parentElement
    if (!strip || !chip) return
    const at = chip.getBoundingClientRect()
    const box = strip.getBoundingClientRect()
    // (The strip's own padding stays beside it.)
    const past = at.right - (box.right - 12)
    const before = box.left + 12 - at.left
    if (before > 0) strip.scrollLeft -= before
    else if (past > 0) strip.scrollLeft += past
  }, [selected, narrow, graph.versions.length])
  if (!version || !canvas.definition || !drawn) return null
  const diff = canvas.diff
  const markOf = (id: string): string =>
    diff?.removedNodes.includes(id)
      ? ' is-removed'
      : diff?.addedNodes.includes(id)
        ? ' is-added'
        : diff?.changedNodes.includes(id)
          ? ' is-changed'
          : ''
  const download = () => {
    const doc = definitionToDocument(graphForStudio(version.definition) as never, {
      name: `graph-v${version.version}`,
    })
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' }),
    )
    const a = document.createElement('a')
    a.href = url
    a.download = fileName(`graph-v${version.version}`)
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 0)
  }
  const runStatus = graph.run.status === 'idle' ? undefined : graph.run.status
  // A node the run never reached, once the run is over: a failure before it, or a stop.
  const ended = graph.run.status !== 'running' && graph.run.status !== 'idle'
  const notRun = (id: string): boolean =>
    ended && !graph.run.visits.some((v) => v.nodeId === id) && !diff?.removedNodes.includes(id)
  // One version and no edit on the side: nothing to choose, and no strip of one card.
  const hasChoice = graph.versions.length > 1 || graph.edits.length > 0
  const timeline = renderTimeline ? (
    renderTimeline({ graph, selected, select: setPicked })
  ) : hasChoice ? (
    <ol ref={timelineRef} className="awr-graph__timeline" aria-label={L.graphOpen}>
      {graph.versions.map((v) => (
        <li key={v.version}>
          <button
            type="button"
            className={`awr-graph__chip${v.version === selected ? ' is-on' : ''}`}
            aria-pressed={v.version === selected}
            onClick={() => setPicked(v.version)}
            title={[v.reason, ...(v.diff ?? [])].filter(Boolean).join('\n')}
          >
            <strong>{L.graphVersion(v.version)}</strong>
            <span>
              {v.by === 'planner' ? L.graphByPlanner : L.graphByEditor}
              {v.trigger ? ` · ${L.graphTriggers[v.trigger]}` : ''}
            </span>
          </button>
        </li>
      ))}
      {graph.edits.map((e, i) => (
        <li key={`edit-${i}`}>
          <span
            className={`awr-graph__chip awr-graph__chip--${e.status}`}
            title={[e.reason, ...(e.issues ?? []), ...(e.widens ?? []), ...(e.diff ?? [])].join(
              '\n',
            )}
          >
            <strong>{e.status === 'refused' ? L.graphEditRefused : L.graphEditPending}</strong>
            <span>{L.graphTriggers[e.trigger]}</span>
          </span>
        </li>
      ))}
    </ol>
  ) : null
  const limits = version.definition.limits
  const editsUsed = graph.versions.filter((v) => v.by === 'editor').length
  const visitsUsed = graph.run.visits.length
  const note = version.reason ?? version.graph.thought
  const rows: [string, string][] = [
    [L.graphNodes, String(version.definition.nodes.length)],
    [L.graphConnections, String(version.definition.edges.length)],
    ...(limits?.maxNodeVisits !== undefined
      ? [[L.graphVisitsPerNode, String(limits.maxNodeVisits)] as [string, string]]
      : []),
    ...(limits?.maxRuns !== undefined
      ? [[L.graphTotalRuns, String(limits.maxRuns)] as [string, string]]
      : []),
    [
      L.graphMaxEdits,
      graph.maxEdits !== undefined ? `${editsUsed} / ${graph.maxEdits}` : String(editsUsed),
    ],
    [
      L.graphVisitsUsed,
      limits?.maxRuns !== undefined ? `${visitsUsed} / ${limits.maxRuns}` : String(visitsUsed),
    ],
  ]
  const summaryBody = (
    <>
      <dl className="awr-graph__facts">
        {rows.map(([term, value]) => (
          <div key={term} className="awr-graph__fact">
            <dt>{term}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {note ? (
        <div className="awr-graph__note">
          <h3>{L.graphNote}</h3>
          <p>{note}</p>
        </div>
      ) : null}
      <p className="awr-graph__hint">{L.graphPickNode}</p>
    </>
  )
  // A viewer's facts, not fields: beside the canvas; on a phone under it, folded. A node picked
  // shows its visits there instead.
  const visitsPanel =
    shown && version.definition.nodes.some((n) => n.id === shown.nodeId) ? (
      <GraphVisits
        key={`${shown.nodeId}#${shown.visit ?? ''}`}
        nodeId={shown.nodeId}
        {...(shown.visit !== undefined ? { visit: shown.visit } : {})}
        definition={version.definition}
        run={graph.run}
        {...(renderContent ? { renderContent } : {})}
        onClose={() => setShown(undefined)}
        L={L}
      />
    ) : undefined
  const summary = visitsPanel ? (
    <div className="awr-graph__side">{visitsPanel}</div>
  ) : narrow ? (
    <details className="awr-graph__summary">
      <summary>{L.graphSummary}</summary>
      {summaryBody}
    </details>
  ) : (
    <aside className="awr-graph__summary" aria-label={L.graphSummary}>
      <h3 className="awr-graph__summary-title">{L.graphSummary}</h3>
      {summaryBody}
    </aside>
  )
  return (
    <div
      className={['awr-graph', className].filter(Boolean).join(' ')}
      role="dialog"
      aria-modal="true"
      aria-label={L.graphOpen}
      {...(theme ? { 'data-awr-theme': theme } : {})}
    >
      <div className="awr-graph__panel">
        <header className="awr-graph__head">
          <div className="awr-graph__heading">
            <h2 className="awr-graph__title">
              {L.graphOpen}
              {graph.versions.length > 1 ? ` · ${L.graphVersion(version.version)}` : ''}
            </h2>
            {/* The run's state: never "planned" after it ended. */}
            {runStatus !== undefined && (
              <span className={`awr-graph__state awr-graph__state--${runStatus}`} role="status">
                {L.graphRunStatus[runStatus]}
              </span>
            )}
          </div>
          <span className="awr-graph__actions">
            {onOpenInStudio && (
              <button
                type="button"
                className="awr-graph__btn"
                onClick={() => onOpenInStudio(graphForStudio(version.definition), version.version)}
              >
                <ExternalIcon size={14} /> <span>{L.graphOpenStudio}</span>
              </button>
            )}
            {showDownload && (
              <button type="button" className="awr-graph__btn" onClick={download}>
                <DownloadIcon size={14} /> <span>{L.graphDownload}</span>
              </button>
            )}
            <button
              ref={closeRef}
              type="button"
              className="awr-iconbtn awr-graph__close"
              aria-label={L.close}
              title={L.close}
              onClick={onClose}
            >
              <XIcon size={18} />
            </button>
          </span>
        </header>
        <div className="awr-graph__body">
          <div className="awr-graph__canvas" ref={boxRef}>
            <PipelineEditor
              value={drawn}
              onChange={() => undefined}
              controller={controller}
              labels={cardLabels}
              readOnly
              showToolbar={false}
              showRunBar={false}
              showIssues={false}
              showResults={false}
              showInspector={false}
              fitKey={`${version.version}:${layoutKey}`}
              autoFitMaxZoom={SHEET_FIT_MAX_ZOOM}
              narrowWidth={SHEET_NARROW}
              {...(theme ? { theme } : {})}
              selection={shown ? { kind: 'node', id: shown.nodeId } : null}
              onSelectionChange={(next) =>
                setShown(next?.kind === 'node' ? { nodeId: next.id } : undefined)
              }
              renderNode={({ node, card }) => (
                <div
                  className={`awr-graph__node${markOf(node.id)}${notRun(node.id) ? ' is-notrun' : ''}`}
                  data-node={node.id}
                >
                  {card}
                  {notRun(node.id) && (
                    <span className="awr-graph__notrun-tag">{L.graphNotRun}</span>
                  )}
                </div>
              )}
            />
          </div>
          {summary}
        </div>
        {showTimeline && timeline}
      </div>
    </div>
  )
}
