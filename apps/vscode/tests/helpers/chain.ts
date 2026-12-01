// The whole chat chain in Node, for the consent tests: the ui package's remote controller (what
// the chat runs) → the bridge's two ends → the local gateway → the runner → the core → the tools.
// The model is scripted (`scripted-model.ts`).
import {
  createRemoteAgentController,
  type AgentController,
} from '@dudko.dev/agent-web-ui/controller'
import { createAgentRunner, type AgentRunnerOptions } from '../../src/agent-runner.ts'
import { createBridgeFetch, createHostBridge } from '../../src/bridge.ts'
import { createLocalGateway } from '../../src/gateway.ts'
import { BRIDGE_BASE_URL, hostMessageOf, webviewMessageOf } from '../../src/protocol.ts'
import type { AgentSettings } from '../../src/providers.ts'
import { planJson, type ScriptedCall } from './scripted-model.ts'

export const settings = (): AgentSettings => ({
  model: { provider: 'anthropic', id: 'claude-test', baseUrl: '' },
  planner: { provider: '', id: '', baseUrl: '' },
  synthesizer: { provider: '', id: '', baseUrl: '' },
  maxIterations: 2,
})

export const until = async (cond: () => boolean, what: string, ms = 5000) => {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 2))
  }
}

/** One step: the executor makes `calls` in order, one a round, then answers. */
export const script =
  (calls: { name: string; input: Record<string, unknown> }[], tools: string[]) =>
  (call: ScriptedCall) => {
    if (call.stage === 'planner') {
      return { text: planJson([{ id: 's1', description: 'Do it', tools }]) }
    }
    if (call.stage === 'replanner') return { text: JSON.stringify({ mode: 'finish', reason: '.' }) }
    if (call.stage === 'synthesizer') return { text: 'done' }
    const next = calls[call.toolResults.length]
    return next ? { toolCalls: [next] } : { text: 'finished' }
  }

export const chain = (options: AgentRunnerOptions) => {
  const runner = createAgentRunner(options)
  const gateway = createLocalGateway({ runTurn: runner.runTurn })
  let webview: ReturnType<typeof createBridgeFetch>
  const host = createHostBridge(gateway.handle, (m) => {
    const c = hostMessageOf(structuredClone(m))
    if (c) queueMicrotask(() => webview.receive(c))
  })
  webview = createBridgeFetch((m) => {
    const c = webviewMessageOf(structuredClone(m))
    if (c && (c.type === 'fetch' || c.type === 'abort')) queueMicrotask(() => host.receive(c))
  })
  const chat: AgentController = createRemoteAgentController({
    baseUrl: BRIDGE_BASE_URL,
    fetch: webview.fetch,
  })
  return {
    chat,
    runner,
    close: async () => {
      chat.dispose()
      gateway.close()
      host.dispose()
      await runner.dispose()
    },
  }
}

export const pending = (chat: AgentController) =>
  chat.getSnapshot().pendingApprovals.filter((a) => a.status === 'pending')

/** The results of a tool, from the last call that saw any. */
export const toolOutputs = (calls: ScriptedCall[], name: string) =>
  [...calls]
    .reverse()
    .find((c) => c.toolResults.some((r) => r.name === name))
    ?.toolResults.filter((r) => r.name === name) ?? []
