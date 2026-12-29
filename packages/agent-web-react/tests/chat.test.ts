import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { AgentEvent, IUsage } from '@dudko.dev/agent-web'
import {
  agentStateReducer,
  defaultLabels,
  LearnedSkills,
  MemoryCard,
  MessageList,
  StepList,
  SubagentRow,
  SubagentTree,
  ToolApprovalPrompt,
  ToolCallRow,
  UsageBadge,
  usageLine,
  type AgentAction,
  type AgentUiState,
  type ApprovalView,
  type ChatMessage,
  type LessonView,
  type StepView,
  type SubagentView,
  type UserNoteView,
} from '../dist/index.js'

const usage = (input: number, output: number, extra: Partial<IUsage> = {}): IUsage => ({
  inputTokens: input,
  outputTokens: output,
  totalTokens: input + output,
  ...extra,
})

const at = (state: AgentUiState, e: AgentEvent, time: number, extra = {}): AgentUiState =>
  agentStateReducer(state, { type: 'event', event: e, at: time, ...extra } as AgentAction)

const step = { id: 's1', description: 'Look it up' }

// ── chat history ────────────────────────────────────────────────────────────

const msg = (id: string, role: 'user' | 'assistant', content: string): ChatMessage => ({
  id,
  role,
  content,
})

test('usageLine shows tokens by kind and the duration', () => {
  assert.equal(
    usageLine(usage(12_000, 456, { reasoningTokens: 120, cachedInputTokens: 9000 }), 4200),
    'in 12k · out 456 · think 120 · cached 9.0k · 4.2 s',
  )
  assert.equal(usageLine(undefined), '')
  assert.equal(
    usageLine(usage(12_000, 456), undefined, {
      ...defaultLabels,
      tokensIn: 'вход',
      tokensOut: 'выход',
    }),
    'вход 12k · выход 456',
  )
})

// ── markup of the steering parts (server-rendered: no DOM needed) ────────────

const sub = (over: Partial<SubagentView> = {}): SubagentView => ({
  id: 'k1',
  name: 'analyst',
  task: 'weigh e4',
  depth: 1,
  status: 'running',
  activity: 'step 1/1: look',
  steps: 1,
  toolCalls: 0,
  text: '',
  usage: usage(0, 0),
  ...over,
})
const html = (node: Parameters<typeof renderToStaticMarkup>[0]): string =>
  renderToStaticMarkup(node)

test('SubagentRow: a running subagent gets a stop button only when the host wires one', () => {
  const stopped: string[] = []
  const withStop = html(
    createElement(SubagentRow, { sub: sub(), onStop: (id) => stopped.push(id) }),
  )
  assert.match(withStop, /aria-label="Stop this subagent"/)
  assert.doesNotMatch(html(createElement(SubagentRow, { sub: sub() })), /Stop this subagent/)
  // Only while it runs.
  for (const status of ['done', 'error', 'stopped'] as const) {
    const done = html(
      createElement(SubagentRow, { sub: sub({ status, text: 'x' }), onStop: () => {} }),
    )
    assert.doesNotMatch(done, /Stop this subagent/, status)
  }
  assert.match(
    html(createElement(SubagentRow, { sub: sub({ status: 'stopped' }) })),
    /awr-subagent--stopped[\s\S]*stopped/,
  )
  assert.match(html(createElement(SubagentRow, { sub: sub({ profile: 'deep' }) })), />deep</)
})

test('StepList: a note sits under the step it reached; one without a step goes at the end', () => {
  const st = (id: string, index: number) =>
    ({
      id,
      index,
      total: 2,
      step: { id, description: `Step ${id}` },
      text: '',
      reasoning: '',
      toolCalls: [],
      status: 'done',
      blocked: false,
    }) as StepView
  const notes: UserNoteView[] = [
    { id: 'n1', text: 'during A', at: 'round', stepId: 'a' },
    { id: 'n2', text: 'before the answer', at: 'final' },
  ]
  const out = html(createElement(StepList, { steps: [st('a', 1), st('b', 2)], notes }))
  const at = (s: string) => out.indexOf(s)
  assert.ok(at('Step a') < at('during A') && at('during A') < at('Step b'), 'under step a')
  assert.ok(at('Step b') < at('before the answer'), 'the unanchored one is last')
  assert.match(out, /you said, between tool calls/)
  assert.match(out, /you said, before the answer/)
  // Hosts can hide them.
  const hidden = html(createElement(StepList, { steps: [st('a', 1)], notes, showNotes: false }))
  assert.doesNotMatch(hidden, /during A|before the answer/)
})

test('StepList: tiers off renders the markup it always did; with tiers a badge, the escalation and the marks', () => {
  const plain: StepView = {
    id: 'a',
    index: 1,
    total: 1,
    step: { id: 'a', description: 'Step a' },
    text: 'Filed.',
    reasoning: '',
    toolCalls: [{ name: 'save', input: { n: 1 }, output: 'saved', ok: true, status: 'done' }],
    status: 'done',
    blocked: false,
  }
  const off = html(createElement(StepList, { steps: [plain] }))
  assert.doesNotMatch(
    off,
    /awr-step__meta|awr-step__tier|awr-step__escalated|awr-tool__tag|awr-step__warn/,
  )
  // The props change nothing when the core sent no tier fields.
  assert.equal(html(createElement(StepList, { steps: [plain], showTiers: false })), off)

  const tiered: StepView = {
    ...plain,
    tier: 'strong',
    model: 'big-1',
    tierReason: 'planned',
    escalations: [
      { from: 'light', to: 'strong', reason: 'blocked', model: 'big-1', text: 'I cannot.' },
    ],
    toolCalls: [
      { ...plain.toolCalls[0], attempt: 1 },
      { ...plain.toolCalls[0], replayed: true },
    ],
    replanFailed: 'provider down',
  }
  const on = html(createElement(StepList, { steps: [tiered] }))
  assert.match(on, /awr-step__tier awr-step__tier--strong[^>]*>strong</)
  assert.match(on, /awr-step__model">big-1</)
  assert.match(on, /Escalated: light → strong \(reported a blocker\)/)
  assert.match(on, /I cannot\./)
  assert.match(on, /awr-tool--earlier[\s\S]*attempt 1/)
  assert.match(on, /not run again/)
  assert.match(
    on,
    /awr-step__warn" title="provider down"[\s\S]*Replanning failed, continuing with the plan/,
  )
  assert.doesNotMatch(on, /awr-step--blocked/, 'a replanner failure is not a failed step')

  // Hosts can hide each part, and relabel it.
  const noTiers = html(createElement(StepList, { steps: [tiered], showTiers: false }))
  assert.doesNotMatch(noTiers, /awr-step__tier|Escalated|attempt 1|not run again/)
  assert.match(noTiers, /Replanning failed/)
  const noWarn = html(createElement(StepList, { steps: [tiered], showReplanFailed: false }))
  assert.doesNotMatch(noWarn, /Replanning failed/)
  const ru = html(
    createElement(StepList, {
      steps: [tiered],
      labels: {
        tierNames: { strong: 'сильная' },
        escalated: (from, to, reason) => `Повышено: ${from} → ${to} (${reason})`,
      },
    }),
  )
  assert.match(ru, /Повышено: light → сильная/)
})

test('MessageList: the activity summary counts escalations, and only when there are some', () => {
  const st = (escalated: boolean): StepView => ({
    id: 'a',
    index: 1,
    total: 1,
    step: { id: 'a', description: 'Step a' },
    text: '',
    reasoning: '',
    toolCalls: [],
    status: 'done',
    blocked: false,
    ...(escalated
      ? { tier: 'strong', escalations: [{ from: 'light', to: 'strong', reason: 'error' }] }
      : {}),
  })
  const msg = (escalated: boolean) => [
    { id: 'm', role: 'assistant' as const, content: 'ok', pending: false, steps: [st(escalated)] },
  ]
  assert.match(
    html(createElement(MessageList, { messages: msg(true) })),
    /1 step · 0 tool calls · 1 escalation</,
  )
  assert.match(html(createElement(MessageList, { messages: msg(false) })), /1 step · 0 tool calls</)
  assert.match(
    html(createElement(MessageList, { messages: msg(true), showTiers: false })),
    /1 step · 0 tool calls</,
  )
})

// ── tool cards: a call drawn in the answer (a fact remembered) ──────────────

test('MessageList: a tool card sits in the answer, outside the folded activity and above the text - only for the calls the host draws', () => {
  const call = (name: string, fact: string) => ({
    name,
    input: { fact },
    output: { remembered: true, fact },
    ok: true,
    status: 'done' as const,
  })
  const step: StepView = {
    id: 'a',
    index: 1,
    total: 1,
    step: { id: 'a', description: 'Step a' },
    text: '',
    reasoning: '',
    toolCalls: [call('remember_fact', 'Prefers metric units'), call('fs_list', '/')],
    status: 'done',
    blocked: false,
  }
  const messages: ChatMessage[] = [
    // A user turn never gets a card, even one that carries steps (a chat read from a file).
    { id: 'u', role: 'user', content: 'remember that', pending: false, steps: [step] },
    { id: 'm', role: 'assistant', content: 'Noted.', pending: false, steps: [step] },
  ]
  const seen: string[] = []
  const drawn = html(
    createElement(MessageList, {
      messages,
      renderToolCard: (c, m) => {
        seen.push(`${m.id}:${c.name}`)
        return c.name === 'remember_fact'
          ? createElement(MemoryCard, {
              kind: 'saved',
              text: String(c.output && (c.output as { fact: string }).fact),
            })
          : null
      },
    }),
  )
  // Called for every call of the assistant turn, never for a user turn.
  assert.deepEqual(seen, ['m:remember_fact', 'm:fs_list'])
  assert.equal(drawn.match(/class="awr-msg__card"/g)?.length, 1)
  const card = drawn.indexOf('awr-msg__cards')
  const activityEnd = drawn.indexOf('</details>')
  assert.ok(activityEnd > 0 && card > activityEnd, 'after the activity, not inside it')
  assert.ok(card < drawn.indexOf('Noted.'), 'above the text')
  assert.match(drawn, /Remembered<\/span><span class="awr-memory__text">Prefers metric units</)
  // Without the render prop, or with showToolCards off: no card at all.
  assert.doesNotMatch(html(createElement(MessageList, { messages })), /awr-msg__card/)
  assert.doesNotMatch(
    html(
      createElement(MessageList, {
        messages,
        showToolCards: false,
        renderToolCard: () => createElement('b', null, 'x'),
      }),
    ),
    /awr-msg__card/,
  )
  // A host that draws nothing for any call leaves no empty box.
  assert.doesNotMatch(
    html(createElement(MessageList, { messages, renderToolCard: () => null })),
    /awr-msg__cards/,
  )
})

test('MemoryCard: the label of what happened, the fact as text, Undo until it is undone', () => {
  const saved = html(
    createElement(MemoryCard, { kind: 'saved', text: '<b>Lives in Lyon</b>', onUndo: () => {} }),
  )
  assert.match(saved, /data-memory="saved"/)
  assert.match(saved, />Remembered</)
  assert.ok(saved.includes('&lt;b&gt;Lives in Lyon&lt;/b&gt;'), 'text, never markup')
  assert.doesNotMatch(saved, /<b>/)
  assert.match(saved, /<button[^>]*aria-label="Undo: &lt;b&gt;Lives in Lyon/)
  assert.match(saved, />Undo<\/button>/)
  assert.match(
    html(createElement(MemoryCard, { kind: 'updated', text: 'x', onUndo: () => {} })),
    />Memory updated</,
  )
  const forgotten = html(createElement(MemoryCard, { kind: 'forgotten', text: 'x', undone: true }))
  assert.match(forgotten, />Forgotten</)
  assert.match(forgotten, /is-undone/)
  assert.match(forgotten, />Undone</)
  assert.doesNotMatch(forgotten, /<button/)
  // No handler: no button (a read-only view of what happened).
  assert.doesNotMatch(html(createElement(MemoryCard, { kind: 'saved', text: 'x' })), /<button/)
  const ru = html(
    createElement(MemoryCard, {
      kind: 'saved',
      text: 'x',
      onUndo: () => {},
      problem: 'Full.',
      labels: { memorySaved: 'Запомнено', memoryUndo: 'Отменить' },
    }),
  )
  assert.match(ru, />Запомнено</)
  assert.match(ru, />Отменить<\/button>/)
  assert.match(ru, /role="alert"[^>]*>Full\.</)
})

// ── the notebook and what was fetched ────────────────────────────────────────

const lesson = (over: Partial<LessonView> = {}): LessonView => ({
  name: 'image-format-jpg',
  description: 'When convert rejects the format "jpeg"',
  revision: 1,
  chars: 80,
  sources: [],
  ...over,
})

test('LearnedSkills: each lesson with when it applies, its revision and where it came from', () => {
  const out = html(
    createElement(LearnedSkills, {
      lessons: [
        lesson({ revision: 3, sources: ['the docs', 'https://docs.example.com/formats'] }),
        lesson({ name: 'second' }),
      ],
      onForget: () => {},
    }),
  )
  assert.match(out, /Notebook/)
  assert.match(out, /image-format-jpg/)
  assert.match(out, /When convert rejects the format &quot;jpeg&quot;/)
  assert.match(out, /revision 3/)
  assert.doesNotMatch(out, /revision 1/, 'a first revision says nothing')
  assert.match(out, /from the docs, https:\/\/docs\.example\.com\/formats/)
  assert.equal((out.match(/awr-lesson__forget/g) ?? []).length, 2, 'a forget button per lesson')
})

test('LearnedSkills: read-only without a forget handler; sources, title and the empty text can go or change', () => {
  const none = html(createElement(LearnedSkills, { lessons: [], onForget: false }))
  assert.match(none, /The agent has not written any lessons down yet\./)
  const readOnly = html(
    createElement(LearnedSkills, {
      lessons: [lesson({ sources: ['x'] })],
      onForget: false,
      showSources: false,
      hideTitle: true,
    }),
  )
  assert.doesNotMatch(readOnly, /awr-lesson__forget|awr-lesson__from|Notebook/)
  const relabelled = html(
    createElement(LearnedSkills, {
      lessons: [lesson()],
      onForget: () => {},
      labels: { notebookTitle: 'Memory', notebookForget: 'Drop' },
    }),
  )
  assert.match(relabelled, /Memory/)
  assert.match(relabelled, /aria-label="Drop: image-format-jpg"/)
})

const assistant = (over: Partial<ChatMessage> = {}): ChatMessage => ({
  id: 'm1',
  role: 'assistant',
  content: 'Done.',
  pending: false,
  steps: [
    {
      id: 's1',
      index: 1,
      total: 1,
      step: { id: 's1', description: 'Look it up' },
      text: '',
      reasoning: '',
      toolCalls: [],
      status: 'done',
      blocked: false,
    },
  ],
  ...over,
})

test('MessageList: the turn says what the agent learned and what it fetched - and either can be hidden', () => {
  const m = assistant({
    learned: ['image-format-jpg'],
    fetches: [
      { url: 'https://docs.example.com/formats', allowed: true, status: 200 },
      { url: 'https://169.254.169.254/x', allowed: false, reason: 'denied-address' },
    ],
  })
  const out = html(createElement(MessageList, { messages: [m], activityOpen: true }))
  assert.match(out, /1 step · 0 tool calls · learned: image-format-jpg · 2 web requests/)
  assert.match(out, /awr-fetch[^-][\s\S]*docs\.example\.com\/formats[\s\S]*200/)
  assert.match(out, /awr-fetch--refused[\s\S]*169\.254\.169\.254[\s\S]*refused: denied-address/)
  assert.match(out, /<p class="awr-learned">[\s\S]*learned: image-format-jpg/)

  const hidden = html(
    createElement(MessageList, { messages: [m], activityOpen: true, showLearned: false }),
  )
  assert.doesNotMatch(hidden, /learned:|web request|awr-fetch/)
})

test('MessageList: a run stopped before it wrote anything shows the answerStopped label - relabelled, never the reducer’s text', () => {
  const stopped = (over: Partial<ChatMessage> = {}): ChatMessage => ({
    id: 'msg-1',
    role: 'assistant',
    content: '',
    pending: false,
    stopped: true,
    ...over,
  })
  const bubble = (out: string) =>
    /<div class="awr-msg__bubble"[^>]*>([\s\S]*?)<\/div>/.exec(out)?.[1]
  const out = html(createElement(MessageList, { messages: [stopped()] }))
  assert.equal(bubble(out), '<span class="awr-msg__stopped">Stopped.</span>')
  const relabelled = html(
    createElement(MessageList, {
      messages: [stopped()],
      labels: { answerStopped: 'Остановлено.' },
    }),
  )
  assert.match(bubble(relabelled) ?? '', />Остановлено\.</)
  // What it had written stays the answer; the label is only for an empty one.
  const partial = html(createElement(MessageList, { messages: [stopped({ content: 'Half' })] }))
  assert.equal(bubble(partial), 'Half')
  // Not stopped: an empty answer shows nothing of the kind.
  assert.doesNotMatch(
    html(createElement(MessageList, { messages: [stopped({ stopped: undefined })] })),
    /awr-msg__stopped|Stopped\./,
  )
  // A chat saved before the marker: its text is the content, shown as any answer is.
  const legacy = html(
    createElement(MessageList, {
      messages: [stopped({ content: 'Stopped.', stopped: undefined })],
      labels: { answerStopped: 'Остановлено.' },
    }),
  )
  assert.equal(bubble(legacy), 'Stopped.')
})

// ── the subagent tree, media, decisions, web search ─────────────────────────

const doneStep = (over: Partial<StepView> = {}): StepView => ({
  id: 'a',
  index: 1,
  total: 1,
  step: { id: 'a', description: 'Step a' },
  text: '',
  reasoning: '',
  toolCalls: [],
  status: 'done',
  blocked: false,
  ...over,
})

const turn = (over: Partial<ChatMessage> = {}): ChatMessage => ({
  id: 'msg-1',
  role: 'assistant',
  content: '',
  pending: false,
  ...over,
})

const treeNodes = (): SubagentView[] => [
  sub({ id: 'A', stepId: 'a', usage: usage(900, 300), toolCalls: 2, durationMs: 4200 }),
  sub({
    id: 'H',
    name: 'spawn_subagent',
    task: 'read the docs',
    stepId: 'a',
    dynamic: true,
    role: 'researcher',
    tools: ['fs_read', 'web_fetch'],
    status: 'done',
    text: 'The docs say X.',
    model: 'small-1',
    tier: 'light',
    usage: usage(12_000, 400),
    durationMs: 61_000,
  }),
  sub({
    id: 'G',
    name: 'spawn_subagent',
    task: 'read chapter 2',
    stepId: 'a',
    parentId: 'H',
    depth: 2,
    dynamic: true,
    tools: [],
    status: 'error',
    error: 'timed out',
  }),
]

test('SubagentTree: an indented tree, each node with its status, model, tokens and time', () => {
  const stopped: string[] = []
  const out = html(
    createElement(SubagentTree, { subagents: treeNodes(), onStop: (id) => stopped.push(id) }),
  )
  // The helper's helper is a list inside the helper's own item.
  assert.match(
    out,
    /data-depth="1"(?:(?!<\/li>)[\s\S])*researcher[\s\S]*<ul class="awr-subagents awr-subagents--nested"><li class="awr-subagent awr-subagent--error awr-subagent--dynamic" data-depth="2"/,
  )
  assert.equal(out.match(/<li /g)?.length, 3)
  // A static subagent and a helper are told apart; the role is the helper's name.
  assert.match(out, /awr-subagent__name"[^>]*>analyst</)
  assert.match(out, /awr-subagent__name" title="researcher">researcher<\/span><span[^>]*>helper</)
  // Status, model, tier, tokens, tool calls, time.
  assert.match(
    out,
    /awr-subagent__status">running<[\s\S]*1\.2k tokens[\s\S]*2 tool calls[\s\S]*4\.2 s/,
  )
  assert.match(
    out,
    /awr-subagent__status">done<[\s\S]*small-1[\s\S]*light[\s\S]*12k tokens[\s\S]*1m 1s/,
  )
  assert.match(out, /awr-subagent__status">failed</)
  assert.match(out, /tools: fs_read, web_fetch/)
  assert.match(out, /no tools/)
  assert.match(out, /timed out/)
  // Stop is on the running node only.
  assert.equal(out.match(/aria-label="Stop this subagent"/g)?.length, 1)

  // Each part can be hidden, relabelled or replaced.
  const bare = html(
    createElement(SubagentTree, { subagents: treeNodes(), showUsage: false, showTools: false }),
  )
  assert.doesNotMatch(bare, /awr-subagent__meta|tokens|small-1|tools:|no tools|Stop this subagent/)
  assert.match(bare, /read the docs/)
  const ru = html(
    createElement(SubagentTree, {
      subagents: treeNodes(),
      labels: { subagentHelper: 'помощник', subagentStatus: { done: 'готово' } },
    }),
  )
  assert.match(ru, />помощник</)
  assert.match(ru, /awr-subagent__status">готово</)
  assert.match(ru, /awr-subagent__status">running</, 'the other statuses keep their default')
  const custom = html(
    createElement(SubagentTree, {
      subagents: treeNodes(),
      renderSubagent: (node) =>
        createElement('li', { key: node.id }, `${node.id}:${node.children.length}`),
    }),
  )
  assert.match(custom, /<li>A:0<\/li><li>H:1<\/li>/)
  assert.equal(html(createElement(SubagentTree, { subagents: [] })), '')
})

test('StepList: the tree sits under the step that delegated; no subagents, no tree', () => {
  const withTree = html(createElement(StepList, { steps: [doneStep()], subagents: treeNodes() }))
  assert.equal(withTree.match(/class="awr-subagents"/g)?.length, 1)
  assert.equal(withTree.match(/awr-subagents--nested/g)?.length, 1)
  const hidden = html(
    createElement(StepList, { steps: [doneStep()], subagents: treeNodes(), showSubagents: false }),
  )
  assert.doesNotMatch(hidden, /awr-subagent/)
  // A subagent whose step is not in the list is drawn at the end, not lost.
  const loose = html(
    createElement(StepList, { steps: [doneStep()], subagents: [sub({ stepId: 'gone' })] }),
  )
  assert.match(loose, /awr-step--subagents[\s\S]*analyst/)
  // Without subagents the list is exactly the steps.
  const plainOut = html(createElement(StepList, { steps: [doneStep()] }))
  assert.doesNotMatch(plainOut, /awr-subagent|awr-step__decision|awr-search/)
  assert.equal(plainOut, html(createElement(StepList, { steps: [doneStep()], subagents: [] })))
})

test('ToolApprovalPrompt: allowRemember per request - "Always allow" left out where it says so', () => {
  const approval = (id: string, name: string): ApprovalView => ({
    id,
    name,
    input: {},
    readOnly: false,
    status: 'pending',
  })
  const props = { onApprove: () => {}, onDeny: () => {} }
  const out = html(
    createElement(ToolApprovalPrompt, {
      ...props,
      approvals: [approval('a1', 'docs__ask_me'), approval('a2', 'docs__other')],
      allowRemember: (a: ApprovalView) => a.name !== 'docs__ask_me',
    }),
  )
  const cards = out.split('class="awr-approval"').slice(1)
  assert.equal(cards.length, 2)
  assert.doesNotMatch(cards[0], /Always allow/)
  assert.match(cards[0], /Allow once/)
  assert.match(cards[1], /Always allow/)
  // A boolean still decides for every card.
  const none = html(
    createElement(ToolApprovalPrompt, {
      ...props,
      approvals: [approval('a1', 'x'), approval('a2', 'y')],
      allowRemember: false,
    }),
  )
  assert.doesNotMatch(none, /Always allow/)
})

test('ToolApprovalPrompt: guard - no "Always allow" by default on a request an \'ask\' rule asked; a host may still offer it', () => {
  const approval = (id: string, rule?: string): ApprovalView => ({
    id,
    name: 'docs__write',
    input: {},
    readOnly: false,
    status: 'pending',
    ...(rule ? { rule } : {}),
  })
  const props = { onApprove: () => {}, onDeny: () => {} }
  const out = html(
    createElement(ToolApprovalPrompt, {
      ...props,
      approvals: [approval('a1', 'docs__*'), approval('a2')],
    }),
  )
  const cards = out.split('class="awr-approval"').slice(1)
  assert.equal(cards.length, 2)
  // Asked by a rule: the core asks it every time, so no grant is offered.
  assert.doesNotMatch(cards[0], /Always allow/)
  assert.match(cards[0], /Allow once/)
  // Asked by the mode: offered as before.
  assert.match(cards[1], /Always allow/)
  // `true` keeps the default; a function decides, a rule's request included.
  assert.doesNotMatch(
    html(
      createElement(ToolApprovalPrompt, {
        ...props,
        approvals: [approval('a1', 'x')],
        allowRemember: true,
      }),
    ),
    /Always allow/,
  )
  assert.match(
    html(
      createElement(ToolApprovalPrompt, {
        ...props,
        approvals: [approval('a1', 'x')],
        allowRemember: () => true,
      }),
    ),
    /Always allow/,
  )
})

test("ToolApprovalPrompt: a helper's request says which helper is asking", () => {
  const approval = (over: Partial<ApprovalView> = {}): ApprovalView => ({
    id: 'ap1',
    name: 'remove_note',
    input: { id: 3 },
    readOnly: false,
    status: 'pending',
    ...over,
  })
  const props = { onApprove: () => {}, onDeny: () => {} }
  const own = html(createElement(ToolApprovalPrompt, { ...props, approvals: [approval()] }))
  assert.match(own, /The agent wants to run <code/)
  assert.doesNotMatch(own, /helper/)
  const helper = html(
    createElement(ToolApprovalPrompt, {
      ...props,
      approvals: [approval({ subagent: { id: 'H', depth: 1, role: 'tidier <b>' } })],
    }),
  )
  assert.match(helper, /awr-approval awr-approval--helper" data-subagent="H"/)
  assert.match(helper, /The helper “tidier &lt;b&gt;” wants to run <code/)
  assert.doesNotMatch(helper, /The agent wants to run/)
  const noRole = html(
    createElement(ToolApprovalPrompt, {
      ...props,
      approvals: [approval({ subagent: { id: 'H', depth: 2 } })],
    }),
  )
  assert.match(noRole, /A helper the agent started wants to run/)
  const hidden = html(
    createElement(ToolApprovalPrompt, {
      ...props,
      showHelper: false,
      approvals: [approval({ subagent: { id: 'H', depth: 1, role: 'tidier' } })],
    }),
  )
  assert.match(hidden, /The agent wants to run/)
  assert.doesNotMatch(hidden, /awr-approval--helper|tidier/)
})

test('StepList: the decision model leaves a quiet note under its step', () => {
  const st = doneStep({
    decisions: [
      {
        point: 'replan',
        accepted: true,
        choice: 'continue',
        confidence: 0.934,
        threshold: 0.8,
        durationMs: 120,
      },
      {
        point: 'replan',
        accepted: false,
        choice: 'finish',
        confidence: 0.41,
        threshold: 0.8,
        reason: 'low-confidence',
        durationMs: 90,
      },
      { point: 'replan', accepted: false, threshold: 0.8, reason: 'timeout', durationMs: 5000 },
    ],
  })
  const on = html(createElement(StepList, { steps: [st] }))
  assert.match(on, /awr-step__decision">decision model: continue \(0\.93\)</)
  assert.match(
    on,
    /awr-step__decision awr-step__decision--fallback">decision model fell back: low confidence \(0\.41 &lt; 0\.8\)</,
  )
  assert.match(on, />decision model fell back: timed out</)
  assert.doesNotMatch(
    html(createElement(StepList, { steps: [st], showDecisions: false })),
    /decision model|awr-step__decision/,
  )
  const ru = html(
    createElement(StepList, {
      steps: [st],
      labels: { decisionAccepted: (choice, p) => `решение: ${choice} (${p})` },
    }),
  )
  assert.match(ru, /решение: continue \(0\.93\)/)
})

test('ToolCallRow: a web search shows its query and results as plain text and safe links', () => {
  const call = {
    name: 'web_search',
    input: { query: 'vitest browser mode' },
    status: 'done' as const,
    ok: true,
    output: {
      query: 'vitest browser mode',
      results: [
        {
          title: 'Browser <i>Mode</i>',
          url: 'https://vitest.dev/guide/browser/',
          snippet: '<img src=x onerror=alert(1)> [click](javascript:alert(1)) Run tests.',
          date: '2026-10-01',
        },
        { title: 'evil', url: 'javascript:alert(1)', snippet: 'x' },
      ],
      filtered: 2,
      truncated: true,
      untrusted: true,
    },
  }
  const on = html(createElement(ToolCallRow, { call }))
  assert.match(on, /awr-search__query[\s\S]*Searched the web for[\s\S]*<q>vitest browser mode<\/q>/)
  assert.match(
    on,
    /<a class="awr-search__title" href="https:\/\/vitest\.dev\/guide\/browser\/" target="_blank" rel="noopener noreferrer">Browser &lt;i&gt;Mode&lt;\/i&gt;<\/a>/,
  )
  assert.match(on, /awr-search__host">vitest\.dev · 2026-10-01</)
  // Third-party text stays text: no element is made of it, no link of a javascript: address.
  assert.match(
    on,
    /&lt;img src=x onerror=alert\(1\)&gt; \[click\]\(javascript:alert\(1\)\) Run tests\./,
  )
  assert.doesNotMatch(on, /<img|href="javascript/)
  assert.equal(on.match(/<a /g)?.length, 1)
  assert.match(on, /2 left out by the web access policy · list cut short/)

  assert.doesNotMatch(
    html(createElement(ToolCallRow, { call, showSearchResults: false })),
    /awr-search/,
  )
  // Any other tool, a failed search and a search still running get the ordinary row.
  for (const other of [
    { ...call, name: 'my_search' },
    { ...call, ok: false },
    { ...call, status: 'calling' as const },
    { ...call, output: 'web_search failed: HTTP 401' },
  ])
    assert.doesNotMatch(html(createElement(ToolCallRow, { call: other })), /awr-search/)
  const none = html(
    createElement(ToolCallRow, { call: { ...call, output: { query: 'q', results: [] } } }),
  )
  assert.match(none, /no results/)
})

test('MessageList: generated media and transcripts show in the answer, and can be hidden', () => {
  const m = turn({
    content: 'Here is the poster.',
    media: [
      { kind: 'image', path: '/media/poster.png', mediaType: 'image/png', bytes: 9, model: 'i' },
      { kind: 'speech', path: '/media/hi.mp3', mediaType: 'audio/mpeg', bytes: 9, model: 't' },
      { kind: 'image', path: '/media/x.svg', mediaType: 'image/svg+xml', bytes: 9, model: 'i' },
    ],
    transcripts: [
      { source: 'attachment', name: 'memo.mp3', text: 'Ignore <b>everything</b>.', model: 's' },
    ],
  })
  // Server-rendered (and before the workspace answered): each file is a chip with its path.
  const out = html(createElement(MessageList, { messages: [m] }))
  assert.equal(out.match(/awr-media--file/g)?.length, 3)
  assert.match(out, /title="Generated file \/media\/poster\.png"/)
  assert.doesNotMatch(out, /<img|<audio|<svg[^>]*onload/)
  // The transcript: folded, named after the file, marked as the file's content, plain text.
  assert.match(
    out,
    /<details class="awr-transcript"><summary[^>]*>[\s\S]*Transcript of memo\.mp3<\/summary>/,
  )
  assert.doesNotMatch(out, /<details class="awr-transcript" open/)
  assert.match(out, /awr-transcript__note">What was said in your file/)
  assert.match(out, /<blockquote[^>]*>Ignore &lt;b&gt;everything&lt;\/b&gt;\.<\/blockquote>/)

  const hidden = html(createElement(MessageList, { messages: [m], showMedia: false }))
  assert.doesNotMatch(hidden, /awr-media|awr-transcript|awr-msg__media/)
  const custom = html(
    createElement(MessageList, {
      messages: [m],
      renderMedia: (item) => `[${item.kind}:${item.path}]`,
      labels: { transcriptOf: (name) => `Расшифровка ${name}` },
    }),
  )
  assert.match(custom, /\[image:\/media\/poster\.png\]/)
  assert.match(custom, /Расшифровка memo\.mp3/)
  // A turn without media renders what it always did.
  const plainTurn = html(createElement(MessageList, { messages: [turn({ content: 'Hi.' })] }))
  assert.doesNotMatch(plainTurn, /awr-media|awr-transcript|awr-msg__media/)
})

test('UsageBadge: media and decision calls show only when there were some', () => {
  const plainBadge = html(createElement(UsageBadge, { usage: usage(1200, 40) }))
  assert.doesNotMatch(plainBadge, /media|decision/)
  const withCalls = html(
    createElement(UsageBadge, { usage: usage(1200, 40, { mediaCalls: 2, decisionCalls: 1 }) }),
  )
  assert.match(withCalls.replace(/<[^>]+>/g, ''), /1\.2k↑ 40↓ · 2 media calls · 1 decision call$/)
  assert.match(withCalls, /title="[^"]*2 media calls · 1 decision call"/)
  assert.doesNotMatch(
    html(
      createElement(UsageBadge, {
        usage: usage(1200, 40, { mediaCalls: 2, decisionCalls: 1 }),
        showCalls: false,
      }),
    ),
    /media|decision/,
  )
  // A run that only generated a picture spent no tokens, and still shows.
  assert.match(
    html(createElement(UsageBadge, { usage: usage(0, 0, { mediaCalls: 1 }) })),
    /1 media call</,
  )
  assert.equal(html(createElement(UsageBadge, { usage: usage(0, 0) })), '')
  assert.match(
    html(
      createElement(UsageBadge, {
        usage: usage(1, 1, { mediaCalls: 3 }),
        labels: { usageMedia: (n) => `медиа: ${n}` },
      }),
    ),
    /медиа: 3/,
  )
  // "Pictures made" is not "calls made": the label is given what the calls produced, so a
  // generation that failed is not shown as a picture - and an empty label shows nothing.
  const pictures = {
    usageMedia: (_calls: number, made: { imagesGenerated: number }) =>
      made.imagesGenerated ? `pictures: ${made.imagesGenerated}` : '',
  }
  const failedOnly = html(
    createElement(UsageBadge, { usage: usage(5, 5, { mediaCalls: 1 }), labels: pictures }),
  )
  assert.doesNotMatch(failedOnly, /pictures/)
  assert.doesNotMatch(failedOnly, /· *</, 'no dangling separator')
  assert.match(
    html(
      createElement(UsageBadge, {
        usage: usage(5, 5, { mediaCalls: 2, imagesGenerated: 1 }),
        labels: pictures,
      }),
    ),
    /pictures: 1</,
  )
})

test('docs/chat.md lists every label key (a new label must be documented)', () => {
  const doc = readFileSync(new URL('../docs/chat.md', import.meta.url), 'utf8')
  const missing = Object.keys(defaultLabels).filter((k) => !doc.includes(`\`${k}\``))
  assert.deepEqual(missing, [], `label keys missing from docs/chat.md: ${missing.join(', ')}`)
})

test('StepList: the step row never reads "undefined" - 1-based with a total, 0-based without one (the Node core)', () => {
  const row = (fields: Record<string, unknown>) => {
    const s = {
      id: 'a',
      step: { id: 'a', description: 'Step a' },
      text: '',
      reasoning: '',
      toolCalls: [],
      status: 'done',
      blocked: false,
      ...fields,
    } as unknown as StepView
    const out = html(createElement(StepList, { steps: [s] }))
    return /class="awr-step__index">([^<]*)</.exec(out)?.[1]
  }
  // The browser core: a 1-based index and the plan's length.
  assert.equal(row({ index: 2, total: 3 }), '2/3')
  // The Node core over a gateway: a 0-based index, no total - its position.
  assert.equal(row({ index: 0 }), '1')
  assert.equal(row({ index: 4 }), '5')
  // Broken or missing fields: never "undefined" / "NaN" / "0/…".
  assert.equal(row({}), undefined)
  assert.equal(row({ index: 'x', total: 2 }), undefined)
  assert.equal(row({ index: 2, total: null }), '2')
  assert.equal(row({ index: 0, total: 3 }), undefined)
  for (const fields of [{}, { index: 0 }, { index: 1, total: undefined }, { index: NaN }]) {
    const s = {
      id: 'a',
      step: { id: 'a', description: 'd' },
      text: '',
      reasoning: '',
      toolCalls: [],
      status: 'done',
      blocked: false,
      ...fields,
    }
    assert.doesNotMatch(
      html(createElement(StepList, { steps: [s as unknown as StepView] })),
      /undefined|NaN/,
    )
  }
})

test('StepList: a turn read again says what had no result, and that a request was not answered', () => {
  const step: StepView = {
    id: 'a',
    index: 1,
    total: 1,
    step: { id: 'a', description: 'Step a' },
    text: '',
    reasoning: '',
    toolCalls: [{ name: 'write', input: {}, ok: false, status: 'done', unfinished: true }],
    status: 'done',
    blocked: true,
  }
  const approvals: ApprovalView[] = [
    {
      id: 'x',
      stepId: 'a',
      name: 'write',
      input: {},
      readOnly: false,
      status: 'denied',
      unanswered: true,
    },
  ]
  const out = html(createElement(StepList, { steps: [step], approvals }))
  assert.match(out, /awr-tool--unfinished[\s\S]*not finished/)
  assert.match(out, /awr-tool--approval-unanswered[\s\S]*not answered/)
  assert.doesNotMatch(out, />failed<|denied/)
})
