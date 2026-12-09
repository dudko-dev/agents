// The core-conformance harness of the NODE core (@dudko.dev/agent): a scenario on stdin, one run,
// its events and result on stdout (the contract: src/core-scenario.ts).
//
//   node --experimental-strip-types conformance/core/harness-node.ts < scenario.json
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import {
  createAgent,
  createEnterpriseOAuthProvider,
  markReadOnly,
  type IAgentConfig,
} from '@dudko.dev/agent'
import { jsonSchema, tool, type ToolSet } from 'ai'
import type { ICoreResult } from '../../src/core-scenario.ts'
import { fetchIdToken, harness, mcpServersEnv, modelEnv, type IMcpServerEnv } from './harness-io.ts'

// The core's enterprise-managed provider (ID-JAG) for a server the runner put behind one; its
// token kept in memory for the run.
const enterpriseProvider = (
  url: string,
  ent: NonNullable<IMcpServerEnv['enterprise']>,
): ReturnType<typeof createEnterpriseOAuthProvider> => {
  const kept = new Map<string, string>()
  return createEnterpriseOAuthProvider({
    serverUrl: url,
    clientId: ent.as.clientId,
    clientSecret: ent.as.clientSecret,
    expectedIssuer: ent.as.issuer,
    idp: ent.idp,
    getIdToken: () => fetchIdToken(ent.idTokenEndpoint),
    store: {
      get: async (k) => kept.get(k),
      set: async (k, v) => {
        kept.set(k, v)
      },
      delete: async (k) => {
        kept.delete(k)
      },
    },
  })
}

const version = (): string => {
  const main = createRequire(import.meta.url).resolve('@dudko.dev/agent')
  return (
    JSON.parse(readFileSync(join(dirname(main), '..', 'package.json'), 'utf8')) as {
      version: string
    }
  ).version
}

await harness({ core: 'node', version: version() }, async (scenario, emit) => {
  const { baseURL, model } = modelEnv()
  const tools: ToolSet = {}
  for (const t of scenario.tools ?? []) {
    const made = tool({
      description: t.description,
      inputSchema: jsonSchema(t.inputSchema as Parameters<typeof jsonSchema>[0]),
      execute: async () => {
        if (t.error !== undefined) throw new Error(t.error)
        return t.result
      },
    })
    tools[t.name] = t.readOnly ? markReadOnly(made) : made
  }
  const answers = scenario.approval?.answers ?? {}
  const config = {
    clientName: 'core-conformance',
    providerType: 'openai-compatible',
    baseURL,
    apiKey: 'not-a-real-key',
    model,
    // The scenario's MCP servers (none: an agent without any).
    mcpServers: Object.fromEntries(
      Object.entries(mcpServersEnv()).map(([name, s]) => [
        name,
        {
          url: s.url,
          ...(s.protocol === 'modern' ? { protocol: 'modern' } : {}),
          ...(s.transport === 'sse' ? { transport: 'sse' } : {}),
          ...(s.skills ? { skills: true } : {}),
          ...(s.enterprise ? { authProvider: enterpriseProvider(s.url, s.enterprise) } : {}),
        },
      ]),
    ),
    logLevel: 'none',
    ...scenario.agent,
    tools,
    ...(scenario.approval
      ? {
          toolApproval: {
            ...(scenario.approval.mode ? { mode: scenario.approval.mode } : {}),
            ...(scenario.approval.rules ? { rules: scenario.approval.rules } : {}),
            onRequest: (req: { toolName: string }) =>
              answers[req.toolName] ?? { approved: false, reason: 'no answer in the scenario' },
          },
        }
      : {}),
    ...(scenario.askUser
      ? { askUser: { onQuestion: () => scenario.askUser!.answer as { choice: string[] } } }
      : {}),
  } as unknown as IAgentConfig
  const agent = await createAgent(config)
  try {
    const result = await agent.run({
      input: scenario.goal,
      ...(scenario.history ? { history: scenario.history } : {}),
      onEvent: emit,
    })
    const out: ICoreResult = {
      text: result.text,
      steps: result.trace.length,
      stopped: false,
      usage: {
        inputTokens: result.usage.inputTokens,
        outputTokens: result.usage.outputTokens,
        totalTokens: result.usage.totalTokens,
      },
      raw: result,
    }
    return out
  } finally {
    await agent.close().catch(() => {})
  }
})
