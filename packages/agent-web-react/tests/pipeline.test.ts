import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  addNode,
  conditionSummary,
  createInitialPipelineState,
  defaultPipelineLabels,
  inspectorTitle,
  PipelineEditor,
  PipelineInspector,
  PipelineIssues,
  PipelineLabelsProvider,
  pipelineIssueView,
  PipelineNodeCard,
  PipelineResults,
  pipelineStateReducer,
  updateEdge,
  type PipelineController,
  type PipelineDefinition,
  type PipelineUiState,
} from '../dist/pipeline.js'

const html = renderToStaticMarkup

const review: PipelineDefinition = {
  version: 1,
  name: 'Review loop',
  entry: 'writer',
  nodes: [
    { id: 'writer', name: 'Writer', model: 'smart', position: { x: 0, y: 0 } },
    {
      id: 'reviewer',
      name: 'Reviewer',
      skills: ['tone'],
      tools: ['files'],
      mcpServers: ['docs'],
      routes: [{ label: 'approved', description: 'ready' }, { label: 'revise' }],
      position: { x: 320, y: 0 },
    },
    { id: 'publisher', position: { x: 640, y: 0 } },
  ],
  edges: [
    { id: 'e0', from: 'writer', to: 'reviewer' },
    { id: 'e1', from: 'reviewer', to: 'publisher', when: { kind: 'route', label: 'approved' } },
    { id: 'e2', from: 'reviewer', to: 'writer', when: { kind: 'otherwise' } },
  ],
  limits: { maxNodeVisits: 3 },
}

test('conditionSummary: what an edge reads as on the canvas', () => {
  const L = defaultPipelineLabels
  assert.equal(conditionSummary(undefined, L), '')
  assert.equal(conditionSummary({ kind: 'always' }, L), '')
  assert.equal(conditionSummary({ kind: 'route', label: 'approved' }, L), 'approved')
  assert.equal(conditionSummary({ kind: 'contains', text: 'DONE' }, L), 'contains “DONE”')
  assert.equal(conditionSummary({ kind: 'matches', pattern: '^ok', flags: 'i' }, L), '/^ok/i')
  assert.equal(conditionSummary({ kind: 'otherwise' }, L), 'otherwise')
})

test('docs/pipeline.md lists every label key (a new label must be documented)', () => {
  const doc = readFileSync(new URL('../docs/pipeline.md', import.meta.url), 'utf8')
  const keys = [...Object.keys(defaultPipelineLabels), ...Object.keys(defaultPipelineLabels.canvas)]
  const missing = keys.filter((k) => !doc.includes(`\`${k}\``))
  assert.deepEqual(missing, [], `label keys missing from docs/pipeline.md: ${missing.join(', ')}`)
})

// ── Components, rendered to markup ───────────────────────────────────────────

const idle = createInitialPipelineState()
const controller = (state: PipelineUiState): PipelineController => ({
  ...state,
  run: async () => undefined,
  stop: () => {},
  isRunning: state.status === 'running',
})
const fold = (state: PipelineUiState, ...events: Parameters<typeof pipelineStateReducer>[1][]) =>
  events.reduce(pipelineStateReducer, state)

test('PipelineEditor draws the graph: cards, routes as ports, conditions on edges, the toolbar', () => {
  const out = html(createElement(PipelineEditor, { value: review, onChange: () => {} }))
  assert.match(out, /class="awr-pipeline"/)
  assert.match(out, /role="toolbar" aria-label="Pipeline tools"/)
  for (const tool of ['add', 'delete', 'zoom-out', 'zoom-in', 'fit', 'import', 'export', 'code']) {
    assert.match(out, new RegExp(`data-tool="${tool}"`), `the ${tool} button`)
  }
  assert.match(out, /aria-label="Pipeline canvas"/)
  assert.match(out, /awr-pnode__name">Writer</)
  assert.match(out, /awr-pnode__entry">entry</)
  assert.match(out, /awr-pnode__model">smart</)
  assert.match(out, /awr-pnode__model awr-pnode__model--default">default model</)
  assert.match(out, /title="1 skill"/)
  assert.match(out, /title="1 tool group"/)
  assert.match(out, /title="1 MCP server"/)
  // The reviewer's routes are labelled output ports; the publisher (no routes) has the default one.
  assert.match(out, /data-awr-port="route:approved"/)
  assert.match(out, /data-awr-port="route:revise"/)
  assert.match(out, /aria-label="Connect Reviewer \(approved\) to another node"/)
  // Conditions are written on the edges and said by a screen reader.
  assert.match(
    out,
    /aria-label="Connection from Reviewer to Publisher: approved"|aria-label="Connection from Reviewer to publisher: approved"/,
  )
  assert.match(out, /aria-label="Connection from Reviewer to Writer: otherwise"/)
  assert.match(out, /entry\. idle\. Connects to: Reviewer\./)
  // Nothing selected: the inspector shows the pipeline. No controller: no run bar.
  assert.match(out, /awr-pipeline__inspector-kind">Pipeline</)
  assert.match(out, /value="Review loop"/)
  assert.match(out, /No issues · 1 note/, 'the loop is reported - bounded, as a note')
  assert.doesNotMatch(out, /awr-pipeline__run/)
})

test('PipelineEditor: every part can be hidden, relabelled or replaced', () => {
  const hidden = html(
    createElement(PipelineEditor, {
      value: review,
      onChange: () => {},
      controller: controller(idle),
      showToolbar: false,
      showInspector: false,
      showRunBar: false,
      showResults: false,
    }),
  )
  assert.doesNotMatch(
    hidden,
    /role="toolbar"|awr-pipeline__inspector|awr-pipeline__run|awr-presults/,
  )
  const partial = html(
    createElement(PipelineEditor, {
      value: review,
      onChange: () => {},
      showImport: false,
      showExport: false,
      showCode: false,
      showZoom: false,
      showIssues: false,
      readOnly: true,
    }),
  )
  assert.doesNotMatch(partial, /data-tool="(import|export|code|fit|zoom-in|issues|add|delete)"/)
  assert.doesNotMatch(partial, /Delete node|Add route/, 'read-only: nothing that edits')

  const relabelled = html(
    createElement(
      PipelineLabelsProvider,
      { labels: { addNode: 'Добавить узел', entry: 'вход' } },
      createElement(PipelineEditor, {
        value: review,
        onChange: () => {},
        labels: { fit: 'Вписать', canvas: { canvas: 'Схема' } },
        slots: { toolbarEnd: createElement('i', { id: 'mine' }, 'slot') },
        renderNode: ({ node, card, entry }) =>
          node.id === 'publisher'
            ? createElement('b', { className: 'custom' }, `${node.id}:${entry}`)
            : card,
      }),
    ),
  )
  assert.match(relabelled, /aria-label="Добавить узел"/, 'from the provider')
  assert.match(relabelled, /awr-pnode__entry">вход</)
  assert.match(relabelled, /aria-label="Вписать"/, 'from the prop, on top of the provider')
  assert.match(relabelled, /aria-label="Схема"/)
  assert.match(relabelled, /<i id="mine">slot<\/i>/)
  assert.match(relabelled, /<b class="custom">publisher:false<\/b>/)
  assert.match(relabelled, /awr-pnode__name">Writer</, 'the others keep the card')
})

test('PipelineEditor shows a run: statuses on the cards, fired edges, the results', () => {
  const running = fold(
    idle,
    { type: 'run.start', input: 'A note' },
    { type: 'event', event: { type: 'pipeline.started', pipeline: 'Review loop' } },
    {
      type: 'event',
      event: { type: 'pipeline.node.started', nodeId: 'writer', visit: 1, from: [] },
    },
    {
      type: 'event',
      event: {
        type: 'pipeline.node.finished',
        nodeId: 'writer',
        visit: 1,
        text: 'A draft.',
        usage: { inputTokens: 1200, outputTokens: 300, totalTokens: 1500 },
      },
    },
    {
      type: 'event',
      event: {
        type: 'pipeline.edge',
        from: 'writer',
        to: 'reviewer',
        edgeId: 'e0',
        visit: 1,
        fired: true,
      },
    },
    {
      type: 'event',
      event: { type: 'pipeline.node.started', nodeId: 'reviewer', visit: 1, from: ['writer'] },
    },
    {
      type: 'event',
      event: {
        type: 'step.tool-call',
        step: { id: 's', description: 'Check' },
        name: 'fs_read',
        input: {},
        nodeId: 'reviewer',
        visit: 1,
      },
    },
  )
  const out = html(
    createElement(PipelineEditor, {
      value: review,
      onChange: () => {},
      controller: controller(running),
      selection: { kind: 'node', id: 'reviewer' },
    }),
  )
  assert.match(out, /data-status="running"/)
  assert.match(out, /awr-pnode awr-pnode--done" data-status="done"/)
  assert.match(out, /awr-pnode awr-pnode--running" data-status="running"/)
  assert.match(out, /awr-pnode__note">tool: fs_read</, 'what the running node is doing')
  assert.match(out, /awr-canvas__edge awr-canvas__edge--active/, 'the edge that fired')
  assert.match(out, /running\. Connects to/, 'said to a screen reader too')
  // No steering on this controller: the results' summary carries the status, the bar has none.
  assert.match(out, /awr-presults__status--running">Running…</)
  assert.doesNotMatch(out, /awr-pipeline__status/)
  assert.match(out, /in 1\.2k · out 300/)
  assert.match(out, /<button type="button"[^>]*awr-pbtn--stop[^>]*>.*Stop<\/button>/s)
  // No pause or resume on this controller: no Pause.
  assert.doesNotMatch(out, />Pause<\/button>/)

  // Paused before the reviewer (the core announced its visit before its pause check): the bar has
  // the badge, the note field and Resume; the held card waits instead of planning.
  const steer = { pause: () => {}, resume: () => {} }
  const paused = html(
    createElement(PipelineEditor, {
      value: review,
      onChange: () => {},
      controller: { ...controller(running), ...steer, paused: true, held: ['reviewer'] },
    }),
  )
  assert.match(paused, /awr-pipeline__status--paused" data-tone="paused">Paused before Reviewer</)
  assert.match(paused, /aria-label="Message to the run"/)
  assert.match(paused, />Resume<\/button>/)
  assert.match(paused, /awr-pnode awr-pnode--waiting" data-status="waiting"/)
  assert.doesNotMatch(
    paused,
    /awr-pnode__note">tool: fs_read</,
    'the held card says nothing of work',
  )
  assert.doesNotMatch(paused, /data-node="reviewer"/, 'nor is its visit a row of the results yet')
  assert.match(paused, /data-node="writer"/)
  // Running, not paused: Pause next to Stop.
  const steerable = html(
    createElement(PipelineEditor, {
      value: review,
      onChange: () => {},
      controller: { ...controller(running), ...steer, paused: false, held: [] },
    }),
  )
  assert.match(steerable, />Pause<\/button>/)
  // With the steering the run bar carries the status badge, and the summary does not repeat it.
  assert.match(steerable, /awr-pipeline__status--running" data-tone="running">Running…</)
  assert.doesNotMatch(steerable, /awr-presults__status--running/)
  // The host turned the steering off (the Studio steers in its own panel).
  const off = html(
    createElement(PipelineEditor, {
      value: review,
      onChange: () => {},
      showRunSteering: false,
      controller: { ...controller(running), ...steer, paused: false, held: [] },
    }),
  )
  assert.doesNotMatch(off, />Pause<\/button>/)
  assert.match(off, /awr-presults__status--running">Running…</)
  // The inspector shows the selected node.
  assert.match(out, /awr-pipeline__inspector-kind">Node</)
  assert.match(out, /value="reviewer"/)
  assert.match(out, /aria-label="Remove route approved"/)

  const done = fold(
    running,
    {
      type: 'event',
      event: {
        type: 'pipeline.node.finished',
        nodeId: 'reviewer',
        visit: 1,
        text: 'Fine.',
        route: 'approved',
      },
    },
    { type: 'event', event: { type: 'pipeline.finished', stoppedBy: 'maxNodeVisits', runs: 2 } },
    {
      type: 'run.result',
      result: {
        text: '**Fine.**',
        outputs: {},
        trace: [],
        usage: { inputTokens: 2000, outputTokens: 500, totalTokens: 2500 },
        stoppedBy: 'maxNodeVisits',
        runs: 2,
      },
    },
  )
  const results = html(
    createElement(PipelineResults, {
      state: done,
      definition: review,
      renderContent: (text) => createElement('em', null, text.toUpperCase()),
    }),
  )
  assert.match(results, /awr-presults__status--done">Finished</)
  assert.match(results, /2 node runs/)
  assert.match(results, /A node reached its visit limit/)
  assert.match(results, /<em>\*\*FINE\.\*\*<\/em>/, 'the host renders the text')
  assert.match(results, /awr-pvisit__name">Writer</)
  assert.match(results, /awr-pvisit__route">route: approved</)
  assert.match(results, /from Writer/)
})

test('the inspector edits whatever is selected: a node, a connection, the pipeline', () => {
  const lists = {
    models: [{ id: 'smart', label: 'Smart model' }],
    skills: [{ id: 'tone' }, { id: 'brevity' }],
    tools: [{ id: 'files', label: 'Workspace files' }],
    mcpServers: [],
  }
  const node = html(
    createElement(PipelineInspector, {
      value: review,
      onChange: () => {},
      selection: { kind: 'node', id: 'reviewer' },
      ...lists,
    }),
  )
  assert.match(node, /<option value="smart">Smart model<\/option>/)
  assert.match(
    node,
    /awr-pchip awr-pchip--on"[^>]*><input type="checkbox"[^>]*checked=""[^>]*\/><span>tone</,
  )
  assert.match(node, /<span>brevity</)
  assert.match(node, /<span>Workspace files</)
  assert.match(
    node,
    /docs \(not available\)/,
    'a name the host does not offer can still be unticked',
  )
  assert.match(node, /Make it the entry/)
  assert.match(node, /<option value="any">Run on any of them<\/option>/)

  const entry = html(
    createElement(PipelineInspector, {
      value: review,
      onChange: () => {},
      selection: { kind: 'node', id: 'writer' },
    }),
  )
  assert.match(entry, /This node receives the request\./)
  assert.match(entry, /None available\./)

  const edge = html(
    createElement(PipelineInspector, {
      value: review,
      onChange: () => {},
      selection: { kind: 'edge', id: 'e1' },
    }),
  )
  assert.match(edge, /Reviewer → publisher/)
  assert.match(edge, /<option value="route" selected="">route<\/option>/)
  assert.match(edge, /<option value="approved" selected="">approved<\/option>/)
  assert.match(edge, /When the source node picks this route\./)
  for (const kind of ['always', 'contains', 'matches', 'route', 'otherwise']) {
    assert.match(edge, new RegExp(`<option value="${kind}"`))
  }
  const contains = html(
    createElement(PipelineInspector, {
      value: updateEdge(review, 'e0', {
        when: { kind: 'contains', text: 'DONE', caseSensitive: true },
      }),
      onChange: () => {},
      selection: { kind: 'edge', id: 'e0' },
    }),
  )
  assert.match(contains, /value="DONE"/)
  assert.match(contains, /<input type="checkbox"[^>]*checked=""[^>]*\/><span>Match case</)
  const matches = html(
    createElement(PipelineInspector, {
      value: updateEdge(review, 'e0', { when: { kind: 'matches', pattern: '^ok', flags: 'i' } }),
      onChange: () => {},
      selection: { kind: 'edge', id: 'e0' },
    }),
  )
  assert.match(matches, /value="\^ok"/)
  assert.match(matches, /value="i"/)

  const pipeline = html(
    createElement(PipelineInspector, { value: review, onChange: () => {}, selection: null }),
  )
  assert.match(pipeline, /value="Review loop"/)
  assert.match(pipeline, /<option value="writer" selected="">Writer<\/option>/)
  assert.match(pipeline, /placeholder="default 25"/)
  assert.match(pipeline, /3 nodes, 3 connections/)
  assert.deepEqual(inspectorTitle(review, { kind: 'edge', id: 'e2' }, defaultPipelineLabels), {
    kind: 'Connection',
    name: 'Reviewer → Writer',
  })
  assert.equal(
    inspectorTitle(review, { kind: 'node', id: 'gone' }, defaultPipelineLabels).kind,
    'Pipeline',
  )
})

test('PipelineNodeCard: each status, a failure, a skip, repeated visits', () => {
  const card = (view: Partial<PipelineUiState['nodes'][string]>) =>
    html(
      createElement(PipelineNodeCard, {
        node: review.nodes[0],
        view: { status: 'idle', visits: 0, from: [], outputs: [], ...view },
      }),
    )
  for (const status of ['idle', 'waiting', 'running', 'done', 'failed', 'skipped'] as const) {
    assert.match(card({ status }), new RegExp(`awr-pnode--${status}" data-status="${status}"`))
    assert.match(card({ status }), new RegExp(`title="${status}"`))
  }
  assert.match(card({ status: 'failed', error: 'quota' }), /awr-pnode__note">quota</)
  assert.match(
    card({ status: 'skipped', skipped: 'maxNodeVisits' }),
    /awr-pnode__note">visit limit reached</,
  )
  assert.match(card({ status: 'done', visits: 3 }), /awr-pnode__visits">×3</)
  assert.doesNotMatch(card({ status: 'done', visits: 1 }), /awr-pnode__visits/)
  assert.match(card({ status: 'running' }), /planning…/)
  assert.match(
    card({
      status: 'running',
      activity: { phase: 'execute', step: 'Draft it', stepIndex: 2, stepTotal: 3, toolCalls: 0 },
    }),
    /2\/3 Draft it/,
  )
  // An older Node core's step.start (a server not yet updated, or a log it wrote): a 0-based index
  // and no total. Its position alone - never "0/1".
  const legacy = card({
    status: 'running',
    activity: { phase: 'execute', step: 'Draft it', stepIndex: 0, toolCalls: 0 },
  })
  assert.match(legacy, />1 Draft it</)
  assert.doesNotMatch(legacy, /0\/1|\/1 Draft/)
  // No index at all: the step alone, never "1/1".
  const bare = card({
    status: 'running',
    activity: { phase: 'execute', step: 'Draft it', toolCalls: 0 },
  })
  assert.doesNotMatch(bare, /1\/1|undefined|NaN/)
  assert.match(bare, />Draft it</)
})

test('a loop the limits bound: a note in the chip and the list, not a warning', () => {
  const def = { ...review, limits: { maxNodeVisits: 2, maxRuns: 9 } }
  const markup = html(createElement(PipelineEditor, { value: def, onChange: () => {} }))
  assert.match(markup, /No issues · 1 note/)
  assert.doesNotMatch(markup, /warning/i)
  assert.doesNotMatch(markup, /awr-pissues-chip--warning/)
  const cycle = { code: 'cycle', message: 'the pipeline has a loop', nodeId: 'writer' }
  const view = pipelineIssueView(def, { ok: true, errors: [], warnings: [cycle] })
  const list = html(
    createElement(PipelineIssues, {
      validation: { ok: true, errors: [], warnings: view.warnings },
      notes: view.notes,
    }),
  )
  assert.match(list, /awr-pissue--info/)
  assert.match(list, />Info</)
  assert.match(list, /Has loops — bounded by 2 visits per node and 9 node runs in total/)
  assert.doesNotMatch(list, /awr-pissue--warning/)
})
