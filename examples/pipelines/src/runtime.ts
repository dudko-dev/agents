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
import {
  nodeMcpHeaders,
  secretStoreOf,
  strayingSecrets,
  withMcpHeaders,
  type ISecretStore,
} from './secrets.ts'
import { executorConfig, type IExecutorConfig } from './config.ts'
import { NATIVE_TOOL_NAMES, nativeTools } from './tools.ts'
import { humanSpecOf, isHumanNode } from './human.ts'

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

/** The executor's MCP servers' URLs by name (a server without one is left out). */
const mcpServerUrls = (env: object): Record<string, string> => {
  try {
    return Object.fromEntries(
      Object.entries(setupOf(env).config.mcpServers ?? {}).flatMap(([name, c]) =>
        c && typeof c === 'object' && 'url' in c && typeof c.url === 'string'
          ? [[name, c.url]]
          : [],
      ),
    )
  } catch {
    return {}
  }
}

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
    // The secrets store's names (`PIPELINE_SECRET_<NAME>`): a reference to any other is unresolved.
    secrets: secretStoreOf(env).names,
  }
}

export const engineIssues = (definition: unknown): IEngineIssue[] =>
  validatePipeline(definition as PipelineDefinition).errors

// A node that mounts whole MCP servers AND names single tools of other servers would need the
// servers' catalog (swarm-cloudflare probes for it); this example refuses it instead. A node's
// secret headers (`settings.mcpHeaders`, secrets.ts) must resolve before a run starts.
export const runProblemFor =
  (store: ISecretStore, servers: Readonly<Record<string, string>>) =>
  (doc: PipelineDocument): string | undefined => {
    // A human step (`settings.human`, human.ts) is checked whole before a run reaches it.
    for (const n of doc.nodes) {
      if (!isHumanNode(n)) continue
      const h = humanSpecOf(n)
      if ('problem' in h) return h.problem
    }
    for (const n of doc.nodes) {
      if (needsCatalog(n as PipelineNode) && n.mcpServers?.length) {
        return `node "${n.id}": name whole MCP servers or single tools of servers, not both`
      }
    }
    for (const n of doc.nodes) {
      const stray = strayingSecrets(n.settings)
      if (stray.length)
        return `node "${n.id}": a secret is used only in settings.mcpHeaders here (${stray.join(', ')})`
      const { problems } = nodeMcpHeaders(n, store, servers)
      if (problems.length) return problems.join('; ')
    }
    return undefined
  }

export const runProblemOf = (env: object) => runProblemFor(secretStoreOf(env), mcpServerUrls(env))

export const nodeConfigOf = (env: object) => {
  const setup = setupOf(env)
  const store = secretStoreOf(env)
  const servers = mcpServerUrls(env)
  return (node: PipelineNode) => {
    // Checked at the run's start; a secret removed since fails the visit, by name.
    const { headers, problems } = nodeMcpHeaders(node, store, servers)
    if (problems.length) throw new Error(problems.join('; '))
    return withMcpHeaders(
      withNodeAgentSettings(pipelineNodeConfig(setup.config, node, setup.modelOf), node.settings),
      headers,
    )
  }
}
