// `@dudko.dev/agent-web-vue`: the in-browser agent's controller (`@dudko.dev/agent-web-ui/controller`)
// as Vue 3 state. Headless: no components - the whole chat for Vue is `<dd-agent-chat>`
// (`@dudko.dev/agent-web-element`).
export { useAgent, type UseAgentOptions, type UseAgentReturn } from './use-agent.js'
export { AGENT_KEY, injectAgent, provideAgent } from './context.js'
export type {
  AgentController,
  AgentControllerActions,
  AgentControllerMethods,
  AgentControllerOptions,
  AgentControllerSnapshot,
  AgentRunInfo,
  AgentRunOutcome,
  AppToolCall,
  ForgetSessionOptions,
  ApproveOptions,
  ChatActivity,
  ChatExchange,
  HiddenChatFollower,
  RunGoalOptions,
  RunRefusal,
} from '@dudko.dev/agent-web-ui/controller'
export type { ChatView } from '@dudko.dev/agent-web-ui'
