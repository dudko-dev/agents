// One state of states.json in the React package's <AgentChat>, picked by the query string:
// ?state=conversation&theme=dark&preset=graphite. The controller is a stand-in: its state is the
// ui package's reducer folded over the state's events, its methods do nothing.
import { createRoot } from 'react-dom/client'
import { AgentChat, agentStateReducer, createInitialAgentState, pendingApprovalsOf } from '#chat'
import { markdownContent } from '#chat/markdown'
import '#chat/styles.css'
import { VirtualFileSystem } from '#core'
import data from '../states.json'
import { labels as en } from '#ui/locales/en'

const q = new URLSearchParams(location.search)
const name = q.get('state') ?? 'empty'
const spec = (data.states as Record<string, any>)[name]
const theme = q.get('theme') === 'dark' ? 'dark' : 'light'
const preset = q.get('preset') ?? undefined

let state: any = createInitialAgentState()
state = agentStateReducer(state, { type: 'status', status: 'ready' })
let at = Date.now() - 60000
for (const event of spec.events) {
  state = agentStateReducer(state, { type: 'event', event, at: (at += 1000) })
}
if (spec.status) state = agentStateReducer(state, { type: 'status', status: spec.status })

const nothing = () => undefined
const controller: any = {
  ...state,
  isRunning: state.status === 'running',
  isReady: state.status === 'ready',
  pendingApprovals: pendingApprovalsOf(state),
  pendingQuestions: spec.question ? [{ ...spec.question, expiresAt: Date.now() + 299000 }] : [],
  approvalMode: 'ask-writes',
  thinking: 'auto',
  thinkingLevels: ['auto', 'off', 'low', 'medium', 'high'],
  run: async () => undefined,
  send: () => true,
  stop: nothing,
  reset: nothing,
  reload: nothing,
  approve: nothing,
  deny: nothing,
  answerQuestion: () => true,
  setApprovalMode: nothing,
  setThinking: nothing,
  stopSubagent: () => true,
  sendUndelivered: nothing,
  discardUndelivered: nothing,
  compact: async () => undefined,
  loadChat: nothing,
}

const history = {
  chats: data.chats,
  currentId: 'chat-1',
  loading: false,
  select: async () => true,
  newChat: nothing,
  remove: async () => undefined,
}

const files = new VirtualFileSystem({ memory: true })
const body = document.body
body.style.background = theme === 'dark' ? '#0b0d12' : '#f4f5f7'

const start = async () => {
  for (const f of data.files) await files.write(f.path, f.text)
  createRoot(document.getElementById('root') as HTMLElement).render(
    <AgentChat
      controller={controller}
      title="Agent"
      theme={theme}
      preset={preset as never}
      motion="none"
      labels={en as never}
      history={(spec.historyOpen || spec.withHistory !== false ? history : false) as never}
      defaultHistoryOpen={Boolean(spec.historyOpen)}
      files={files as never}
      defaultFilesOpen={Boolean(spec.filesOpen)}
      showContext={spec.context ?? false}
      showThinking={Boolean(spec.chips)}
      activityOpen={Boolean(spec.activityOpen)}
      renderContent={markdownContent}
      composer={{ speech: false, ...(spec.chips ? { model: data.model as never } : {}) }}
      style={{ height: '100%', borderRadius: 0, border: 0 }}
    />,
  )
  ;(window as never as { parityReady: boolean }).parityReady = true
}
void start()
