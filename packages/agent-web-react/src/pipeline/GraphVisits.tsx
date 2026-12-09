import { useEffect, useRef, type ReactNode } from 'react'
import type { PipelineDefinition } from '@dudko.dev/agent-web'
import { formatDuration, formatTokens, type AgentLabels } from '@dudko.dev/agent-web-ui'
import type { PipelineUiState, PipelineVisitView } from '@dudko.dev/agent-web-ui/pipeline'
import { XIcon } from '../components/icons.js'

export interface GraphVisitsProps {
  /** The node whose visits are shown. */
  nodeId: string
  definition: PipelineDefinition
  run: PipelineUiState
  /** The visit to open (the last one when absent). */
  visit?: number
  renderContent?: (text: string) => ReactNode
  onClose: () => void
  L: AgentLabels
}

const statusOf = (v: PipelineVisitView): 'running' | 'done' | 'failed' | 'stopped' => v.status

/**
 * One node of a graph's run, visit by visit: its task, what each visit was handed (the outputs of
 * the nodes before it - a reviewer's notes on a revise among them), what its agent did (its steps
 * and tool calls), its answer, the route it took and why, its tokens and time, and - when it
 * failed - the error in full. A node the run never reached says so.
 */
export const GraphVisits = ({
  nodeId,
  definition,
  run,
  visit,
  renderContent,
  onClose,
  L,
}: GraphVisitsProps) => {
  const nameOf = (id: string) => definition.nodes.find((n) => n.id === id)?.name || id
  const node = definition.nodes.find((n) => n.id === nodeId)
  const visits = run.visits.filter((v) => v.nodeId === nodeId)
  const open = visit ?? visits[visits.length - 1]?.visit
  const render = (text: string) =>
    renderContent ? renderContent(text) : <div className="awr-graph__plain">{text}</div>
  const textOf = (input: { nodeId: string; visit?: number }) =>
    input.visit === undefined
      ? undefined
      : run.visits.find((v) => v.nodeId === input.nodeId && v.visit === input.visit)?.text
  const headRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    headRef.current?.focus({ preventScroll: false })
  }, [nodeId])
  const notRun = visits.length === 0 && run.status !== 'running' && run.status !== 'idle'
  return (
    <section className="awr-graph__visits" aria-labelledby={`awr-graph-visits-${nodeId}`}>
      <div className="awr-graph__visits-head">
        <h3 id={`awr-graph-visits-${nodeId}`} ref={headRef} tabIndex={-1}>
          {nameOf(nodeId)}
        </h3>
        <button
          type="button"
          className="awr-iconbtn awr-graph__visits-close"
          aria-label={L.close}
          title={L.close}
          onClick={onClose}
        >
          <XIcon size={16} />
        </button>
      </div>
      {node?.instructions && (
        <details className="awr-graph__fold">
          <summary>{L.graphVisitTask}</summary>
          <div className="awr-graph__plain">{node.instructions}</div>
        </details>
      )}
      {notRun && <p className="awr-graph__notrun">{L.graphNotRun}</p>}
      <ol className="awr-graph__visit-list">
        {visits.map((v) => {
          const status = statusOf(v)
          const inputs: { nodeId: string; visit?: number }[] =
            v.inputs ?? v.from.map((id) => ({ nodeId: id }))
          const tokens = v.usage?.totalTokens ?? 0
          const time =
            v.startedAt !== undefined && v.endedAt !== undefined
              ? formatDuration(Math.max(0, v.endedAt - v.startedAt))
              : undefined
          return (
            <li key={v.visit}>
              <details
                className={`awr-graph__visit awr-graph__visit--${status}`}
                data-visit={v.visit}
                open={v.visit === open}
              >
                <summary>
                  <span className="awr-graph__visit-name">
                    {L.graphVisitOf(nameOf(nodeId), v.visit)}
                  </span>
                  <span className={`awr-graph__state awr-graph__state--${status}`}>
                    {L.graphRunStatus[status]}
                  </span>
                  {v.route && (
                    <span className="awr-graph__route">{L.graphVisitRoute(v.route)}</span>
                  )}
                </summary>
                {v.error && (
                  <div className="awr-graph__part" data-part="error">
                    <h4>{L.graphVisitFailed}</h4>
                    <p className="awr-graph__error" role="note">
                      {v.error}
                    </p>
                  </div>
                )}
                {inputs.length > 0 && (
                  <div className="awr-graph__part" data-part="received">
                    <h4>{L.graphVisitGot}</h4>
                    {inputs.map((input, i) => {
                      const text = textOf(input)
                      return (
                        <details key={i} className="awr-graph__fold">
                          <summary>
                            {input.visit !== undefined
                              ? L.graphVisitOf(nameOf(input.nodeId), input.visit)
                              : nameOf(input.nodeId)}
                          </summary>
                          {text !== undefined && (
                            <div className="awr-graph__text">{render(text)}</div>
                          )}
                        </details>
                      )
                    })}
                  </div>
                )}
                {((v.steps?.length ?? 0) > 0 || (v.tools?.length ?? 0) > 0) && (
                  <div className="awr-graph__part" data-part="did">
                    <h4>
                      {L.graphVisitDid}
                      {v.tools?.length ? ` · ${L.toolCalls(v.tools.length)}` : ''}
                    </h4>
                    {(v.steps ?? []).map((s, i) => (
                      <details key={`s${i}`} className="awr-graph__fold">
                        <summary>{s.description}</summary>
                        {s.summary && <div className="awr-graph__plain">{s.summary}</div>}
                      </details>
                    ))}
                    {(v.tools ?? []).map((t, i) => (
                      <details
                        key={`t${i}`}
                        className={`awr-graph__fold awr-graph__tool${t.ok === false ? ' is-failed' : ''}`}
                      >
                        <summary>
                          <code>{t.name}</code>
                        </summary>
                        <pre>{t.input}</pre>
                        {t.output !== undefined && <pre>→ {t.output}</pre>}
                      </details>
                    ))}
                  </div>
                )}
                {v.text ? (
                  <div className="awr-graph__part" data-part="answer">
                    <h4>{L.graphVisitAnswer}</h4>
                    <div className="awr-graph__text">{render(v.text)}</div>
                  </div>
                ) : null}
                {v.route && v.reason && (
                  <div className="awr-graph__part" data-part="route">
                    <h4>{L.graphVisitRoute(v.route)}</h4>
                    <p>
                      <span className="awr-graph__why">{L.graphVisitWhy}: </span>
                      {v.reason}
                    </p>
                  </div>
                )}
                {(tokens > 0 || time) && (
                  <p className="awr-graph__usage">
                    {[tokens > 0 ? L.subagentTokens(formatTokens(tokens)) : '', time ?? '']
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                )}
              </details>
            </li>
          )
        })}
      </ol>
    </section>
  )
}
