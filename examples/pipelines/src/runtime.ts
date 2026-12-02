// What the Worker builds from its environment, once per env object: the executor's settings, the
// logger, the agent setup (swarm-cloudflare's: the model, its key, MCP servers) with this
// executor's native tools, and the resolvers a definition's names are checked against.
import { validatePipeline, type PipelineDefinition } from '@dudko.dev/agent'
import type { PipelineNode } from '@dudko.dev/agent/pipeline-engine'
import type { PipelineDocument } from '@dudko.dev/agent-web-ui/pipeline-format'
import {
  agentSetupFromEnv,
  needsCatalog,
  pipelineNodeConfig,
  safeLogger,
  stringsOf,
  type IAgentSetup,
} from 'swarm-cloudflare/worker'
import { createLogger, type ILogger } from 'swarm-shared'
import type { IEngineIssue } from './api.ts'
import { withNodeAgentSettings } from './agent-settings.ts'
import { executorConfig, type IExecutorConfig } from './config.ts'
import { NATIVE_TOOL_NAMES, nativeTools } from './tools.ts'

const cached = <T>(make: (env: object) => T) => {
  const seen = new WeakMap<object, T>()
  return (env: object): T => {
    let v = seen.get(env)
    if (v === undefined) {
      v = make(env)
      seen.set(env, v)
    }
    return v
  }
}

export const configOf = cached((env): IExecutorConfig => executorConfig(env))

export const logOf = cached((env): ILogger => {
  let level: IExecutorConfig['logLevel'] = 'info'
  try {
    level = configOf(env).logLevel
  } catch {
    // misconfigured: the API says so; the log still works
  }
  return safeLogger(createLogger(level, { service: 'agent-pipelines' }))
})

export const setupOf = cached((env): IAgentSetup =>
  agentSetupFromEnv(stringsOf(env), { tools: nativeTools() }),
)

const mcpServerNames = (env: object): string[] => {
  try {
    return Object.keys(setupOf(env).config.mcpServers ?? {})
  } catch {
    return []
  }
}

export const resolversOf = (env: object) => {
  const servers = mcpServerNames(env)
  const tools = new Set(NATIVE_TOOL_NAMES)
  return {
    toolNames: [...NATIVE_TOOL_NAMES],
    mcpServerNames: servers,
    tools: (name: string) => {
      if (tools.has(name)) return true
      const at = name.indexOf('__')
      return at > 0 && servers.includes(name.slice(0, at))
    },
    mcpServers: servers,
    skills: [] as string[],
    // A model id on the executor's provider: any (the provider answers for it).
    models: () => true,
    // No secrets store at this stage: every secret reference is unresolved.
    secrets: [] as string[],
  }
}

export const engineIssues = (definition: unknown): IEngineIssue[] =>
  validatePipeline(definition as PipelineDefinition).errors

// A node that mounts whole MCP servers AND names single tools of other servers would need the
// servers' catalog (swarm-cloudflare probes for it); this example refuses it instead.
export const runProblem = (doc: PipelineDocument): string | undefined => {
  for (const n of doc.nodes) {
    if (needsCatalog(n as PipelineNode) && n.mcpServers?.length) {
      return `node "${n.id}": name whole MCP servers or single tools of servers, not both`
    }
  }
  return undefined
}

export const nodeConfigOf = (env: object) => {
  const setup = setupOf(env)
  return (node: PipelineNode) =>
    withNodeAgentSettings(pipelineNodeConfig(setup.config, node, setup.modelOf), node.settings)
}
