import { createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { AgentEvent } from '@dudko.dev/agent-web'
import {
  agentStateReducer,
  createInitialAgentState,
  MessageList,
  type AgentUiState,
} from '../../dist/index.js'
import { GraphSheet } from '../../dist/pipeline.js'
import styles from '../../dist/styles.css'
import pipelineStyles from '../../dist/pipeline.css'
import { addStyles, mountPoint } from './mount.ts'

/**
 * A TEST-ONLY page: a finished turn of a run in the Orchestrator mode - its answer with the
 * "Graph of agents" button, and the `GraphSheet` it opens (the read-only editor, the versions'
 * timeline, a refused edit). The state is the reducer's, folded from a recorded sequence of the
 * core's events; the demo has no scripted Orchestrator run to show it. Not part of the demo or any
 * package, never deployed: `page-server.ts` bundles it while its test runs.
 */

addStyles(styles)
addStyles(pipelineStyles)

const node = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  instructions: `${name}.`,
  settings: { orchestrator: { kind: 'agent' } },
  ...extra,
})
const edge = (i: number, from: string, to: string, label?: string) => ({
  id: `e${i}`,
  from,
  to,
  when: label ? { kind: 'route' as const, label } : { kind: 'always' as const },
})
const LIMITS = { maxNodeVisits: 3, maxRuns: 48, onLimit: 'stop' as const }
const V1 = {
  version: 1 as const,
  name: 'orchestrator',
  entry: 'research',
  nodes: [
    node('research', 'Finds the sources'),
    node('outline', 'Plans the article'),
    node('draft', 'Writes the draft'),
    node('publish', 'Publishes'),
  ],
  edges: [edge(1, 'research', 'outline'), edge(2, 'outline', 'draft'), edge(3, 'draft', 'publish')],
  limits: LIMITS,
}
const V2 = {
  ...V1,
  nodes: [
    ...V1.nodes,
    node('draft-review', 'Reviews the work of "draft"', {
      routes: [{ label: 'approve' }, { label: 'revise' }],
      settings: { orchestrator: { kind: 'review' } },
    }),
  ],
  edges: [
    edge(1, 'research', 'outline'),
    edge(2, 'outline', 'draft'),
    edge(3, 'draft-review', 'publish', 'approve'),
    edge(4, 'draft', 'draft-review'),
    edge(5, 'draft-review', 'draft', 'revise'),
  ],
}
// A third version, after the review sent the draft back: a fact check before publishing.
const V3 = {
  ...V2,
  nodes: [...V2.nodes, node('fact-check', 'Checks the facts')],
  edges: [
    ...V2.edges.filter((e) => e.id !== 'e3'),
    edge(3, 'draft-review', 'fact-check', 'approve'),
    edge(6, 'fact-check', 'publish'),
  ],
}
const graphOf = (def: typeof V1) => ({
  thought: 'Research, outline, draft, publish.',
  entry: def.entry,
  nodes: def.nodes.map((n) => ({ id: n.id, role: n.name, instructions: n.instructions })),
  edges: def.edges.map((e) => ({ from: e.from, to: e.to })),
})

const finished = (nodeId: string, visit: number, text: string, route?: string) =>
  ({
    type: 'pipeline.node.finished',
    nodeId,
    visit,
    text,
    ...(route ? { route } : {}),
    usage: { inputTokens: 1200, outputTokens: 340, totalTokens: 1540 },
  }) as AgentEvent
const started = (nodeId: string, visit: number, from: string[]) =>
  ({ type: 'pipeline.node.started', nodeId, visit, from }) as AgentEvent
const edgeEv = (from: string, to: string, edgeId: string, visit: number, fired: boolean) =>
  ({ type: 'pipeline.edge', from, to, edgeId, visit, fired }) as AgentEvent

const EVENTS: AgentEvent[] = [
  { type: 'run.start', goal: 'Write a short article about tide pools.' } as AgentEvent,
  {
    type: 'orchestrator.graph',
    version: 1,
    graph: graphOf(V1),
    definition: V1,
    thought: 'Research, outline, draft, publish.',
    maxEdits: 8,
  } as AgentEvent,
  { type: 'pipeline.started', pipeline: 'orchestrator' } as AgentEvent,
  started('research', 1, []),
  finished('research', 1, 'Five sources on tide pools, with the key facts.'),
  edgeEv('research', 'outline', 'e1', 1, true),
  started('outline', 1, ['research']),
  finished('outline', 1, 'Intro, three sections, a closing.'),
  edgeEv('outline', 'draft', 'e2', 1, true),
  started('draft', 1, ['outline']),
  finished('draft', 1, 'A first draft of 800 words.'),
  {
    type: 'orchestrator.edit',
    version: 1,
    mode: 'edit',
    ops: [{ op: 'update_node', id: 'research' }],
    reason: 'Have the sources checked again.',
    trigger: 'message',
    status: 'refused',
    issues: ['node "research" has run and is frozen - to change what it does, add a new node'],
  } as AgentEvent,
  {
    type: 'orchestrator.edit',
    version: 2,
    mode: 'edit',
    ops: [{ op: 'add_review', id: 'draft' }],
    reason: 'You asked for a review before it is published.',
    trigger: 'message',
    status: 'applied',
    graph: graphOf(V2),
    definition: V2,
    diff: ['+ node draft-review', '+ edge draft-review→publish (route: approve)'],
  } as AgentEvent,
  { type: 'pipeline.revised', version: 2, definition: V2 } as AgentEvent,
  started('draft-review', 1, ['draft']),
  finished('draft-review', 1, 'Two facts need a source.', 'revise'),
  edgeEv('draft-review', 'draft', 'e5', 1, true),
  started('draft', 2, ['draft-review']),
  finished('draft', 2, 'The draft with the sources added.'),
  started('draft-review', 2, ['draft']),
  finished('draft-review', 2, 'Good to go.', 'approve'),
  edgeEv('draft-review', 'publish', 'e3', 2, true),
  started('publish', 1, ['draft-review']),
  finished('publish', 1, 'The article, ready.'),
  { type: 'pipeline.finished', runs: 7 } as AgentEvent,
  {
    type: 'final',
    text: 'Here is the article about tide pools, reviewed and ready.',
  } as AgentEvent,
]

const THIRD: AgentEvent[] = [
  {
    type: 'orchestrator.edit',
    version: 3,
    mode: 'edit',
    ops: [{ op: 'add_node', id: 'fact-check' }],
    reason: 'The review found two facts without a source.',
    trigger: 'review',
    status: 'applied',
    graph: graphOf(V3),
    definition: V3,
    diff: ['+ node fact-check', '+ edge fact-check→publish'],
  } as AgentEvent,
  { type: 'pipeline.revised', version: 3, definition: V3 } as AgentEvent,
]

const fold = (versions: 2 | 3): AgentUiState =>
  (versions === 3
    ? // Made as the draft was sent back.
      EVENTS.flatMap((e) => (e.type === 'pipeline.edge' && e.edgeId === 'e5' ? [e, ...THIRD] : [e]))
    : EVENTS
  ).reduce(
    (s, event, i) => agentStateReducer(s, { type: 'event', event, at: 1_000 + i * 900 }),
    createInitialAgentState(),
  )

export interface GraphPageApi {
  show: (options: { theme: 'light' | 'dark'; open: boolean; versions?: 2 | 3 }) => void
}

let root: Root | undefined

const Page = ({
  theme,
  open,
  versions,
}: {
  theme: 'light' | 'dark'
  open: boolean
  versions: 2 | 3
}) => {
  const state = fold(versions)
  const [shown, setShown] = useState<string | undefined>(open ? 'answer' : undefined)
  const message = state.messages.find((m) => m.role === 'assistant')
  return createElement(
    'div',
    { className: 'awr-chat', 'data-awr-theme': theme, style: { minHeight: '100vh' } },
    createElement(MessageList, {
      messages: state.messages,
      onOpenGraph: () => setShown('answer'),
    }),
    shown && message?.graph
      ? createElement(GraphSheet, {
          graph: message.graph,
          theme,
          onClose: () => setShown(undefined),
          onOpenInStudio: () => undefined,
        })
      : null,
  )
}

;(window as unknown as { graphPage: GraphPageApi }).graphPage = {
  show: ({ theme, open, versions = 2 }) => {
    root?.unmount()
    document.body.style.margin = '0'
    document.querySelector('main')?.setAttribute('hidden', '')
    document.body.style.background = theme === 'dark' ? '#0f1115' : '#fff'
    root = createRoot(mountPoint('graph'))
    root.render(createElement(Page, { theme, open, versions }))
  },
}
document.getElementById('status')!.textContent = 'ready'
