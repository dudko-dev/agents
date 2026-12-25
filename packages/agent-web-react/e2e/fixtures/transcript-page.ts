import { createElement, useCallback, useReducer, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { flushSync } from 'react-dom'
import {
  agentStateReducer,
  createInitialAgentState,
  MessageList,
  type AgentAction,
  type ChatMessage,
  type MessageListProps,
  type ToolCallView,
} from '../../dist/index.js'
import styles from '../../dist/styles.css'
import { addStyles, mountPoint } from './mount.ts'

/**
 * A TEST-ONLY page: `<MessageList>` over the real reducer, with three finished turns and one being
 * answered, and COUNTS - how often each render prop was asked for which message, and how often a
 * finished call's input was serialised. The demo cannot say what was drawn again.
 *
 * Not part of the demo, not part of any published package and never deployed: `page-server.ts`
 * bundles this file when the browser test starts and serves it on loopback for that test alone.
 */

export interface TranscriptHost {
  /** What the render props close over: another one is another function, where one is inline. */
  rev: number
  /** `renderContent`: written in place, kept with `useCallback` over `rev`, or none. */
  content: 'inline' | 'kept' | 'none'
  /** `renderToolCall`, `renderAttachment` and `renderMessage`, written in place. */
  toolCall?: boolean
  attachment?: boolean
  message?: boolean
  /** `renderToolCard`, reading what no prop of it says (`card`). */
  toolCard?: boolean
  showUsage?: boolean
  /** The `usageTitle` label. */
  usageTitle?: string
  htmlPreview?: boolean
  readAloud?: boolean
}

export interface TranscriptPageApi {
  show: (host: TranscriptHost) => void
  /** Another host state, rendered at once. */
  set: (patch: Partial<TranscriptHost>) => void
  /** `n` pieces of the running answer, each rendered at once. */
  stream: (n: number) => void
  /** What `renderToolCard` reads besides the call. */
  card: (text: string) => void
  /** What was counted since the last `take`. */
  take: () => { asked: string[]; serialised: number }
  /** The words the engine was given to read, and the handlers' clicks. */
  log: () => string[]
}

let asked: string[] = []
let serialised = 0
let logged: string[] = []
let cardText = 'card'

const input = (path: string) => ({
  path,
  content: 'line\n'.repeat(2000),
  toJSON() {
    serialised += 1
    return { path: this.path, content: this.content }
  },
})

const finished = (i: number): ChatMessage[] => [
  {
    id: `u${i}`,
    role: 'user',
    content: `question ${i}`,
    pending: false,
    ...(i === 0
      ? {
          attachments: [{ name: 'f.txt', mediaType: 'text/plain', size: 1 }],
        }
      : {}),
  },
  {
    id: `a${i}`,
    role: 'assistant',
    content: `answer ${i}`,
    pending: false,
    usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2, reasoningTokens: 0 },
    writtenFiles: [{ path: `/out/${i}.md`, mediaType: 'text/markdown', bytes: 1, writes: 1 }],
    steps: [
      {
        id: `s${i}`,
        index: 1,
        total: 1,
        step: { id: `s${i}`, description: 'write' },
        text: '',
        reasoning: '',
        status: 'done',
        blocked: false,
        toolCalls: [
          { name: 'write_file', input: input(`/out/${i}.md`), status: 'done', ok: true },
        ] as ToolCallView[],
      },
    ],
  },
]

const speak = (text: string) => {
  logged.push(`read ${text}`)
  let end = () => {}
  const done = new Promise<void>((resolve) => (end = resolve))
  return { done, pause: () => {}, resume: () => {}, stop: () => end() }
}

let dispatch: (a: AgentAction[]) => void = () => {}
let setHost: (patch: Partial<TranscriptHost>) => void = () => {}

const App = ({ first }: { first: TranscriptHost }) => {
  const [host, patch] = useReducer(
    (h: TranscriptHost, p: Partial<TranscriptHost>) => ({ ...h, ...p }),
    first,
  )
  const [state, act] = useReducer(
    (s: ReturnType<typeof createInitialAgentState>, a: AgentAction[]) =>
      a.reduce(agentStateReducer, s),
    undefined,
    () =>
      [
        { type: 'load', messages: [0, 1, 2].flatMap(finished) },
        { type: 'status', status: 'running' },
        { type: 'event', event: { type: 'run.start', goal: 'go', runId: 'live' }, at: 1 },
      ].reduce((s, a) => agentStateReducer(s, a as AgentAction), createInitialAgentState()),
  )
  dispatch = act
  setHost = patch
  const { rev } = host

  const content = (m: ChatMessage): ReactNode => {
    asked.push(`content ${m.id}`)
    return `${rev}: ${m.content}`
  }
  const kept = useCallback(content, [rev])
  const props: Partial<MessageListProps> = {
    ...(host.content === 'none' ? {} : { renderContent: host.content === 'kept' ? kept : content }),
    onShowFiles: () => void logged.push(`files ${rev}`),
    ...(host.toolCall
      ? {
          renderToolCall: (call: ToolCallView) => {
            asked.push(`toolCall ${(call.input as { path: string }).path}`)
            return createElement('li', { className: 'own-call' }, `${rev}: ${call.name}`)
          },
        }
      : {}),
    ...(host.attachment
      ? {
          renderAttachment: (_a, m) => {
            asked.push(`attachment ${m.id}`)
            return `${rev}: attached`
          },
        }
      : {}),
    ...(host.message
      ? {
          renderMessage: (m, fallback) => {
            asked.push(`message ${m.id}`)
            return createElement('section', { 'data-rev': rev }, fallback)
          },
        }
      : {}),
    ...(host.toolCard
      ? {
          renderToolCard: (call: ToolCallView) =>
            createElement(
              'b',
              { className: 'own-card' },
              `${cardText} ${(call.input as { path: string }).path}`,
            ),
        }
      : {}),
    ...(host.showUsage === false ? { showUsage: false } : {}),
    ...(host.usageTitle ? { labels: { usageTitle: host.usageTitle } } : {}),
    ...(host.htmlPreview ? { htmlPreview: { scripts: true } } : {}),
    ...(host.readAloud
      ? { readAloud: { speak, textOf: (m: ChatMessage) => `${rev}: ${m.content}` } }
      : {}),
  }
  return createElement(MessageList, { messages: state.messages, ...props })
}

addStyles(styles)
let root: Root | undefined

const api: TranscriptPageApi = {
  show: (host) => {
    root?.unmount()
    root = createRoot(mountPoint('transcript'))
    flushSync(() => root!.render(createElement(App, { first: host })))
    asked = []
    serialised = 0
    logged = []
  },
  set: (patch) => flushSync(() => setHost(patch)),
  stream: (n) => {
    for (let i = 0; i < n; i++) {
      flushSync(() =>
        dispatch([
          { type: 'event', event: { type: 'final.text-delta', delta: 'more ' }, at: 2 + i },
        ]),
      )
    }
  },
  card: (text) => {
    cardText = text
  },
  take: () => {
    const out = { asked, serialised }
    asked = []
    serialised = 0
    return out
  },
  log: () => logged,
}

;(window as unknown as { transcript: TranscriptPageApi }).transcript = api
document.getElementById('status')!.textContent = 'ready'
