// The core-conformance harness of the BROWSER core (@dudko.dev/agent-web), run under Node: a
// scenario on stdin, one run, its events and result on stdout (the contract:
// src/core-scenario.ts). The conversation before the run goes in through the core's own memory
// (an in-memory ContextStore), as a page's would.
//
//   node --experimental-strip-types conformance/core/harness-web.ts < scenario.json
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import {
  createAgent,
  defineTool,
  MemoryStore,
  type AgentToolSet,
  type BrowserAgentConfig,
} from '@dudko.dev/agent-web'
import {
  connectMcpHttp,
  createEnterpriseOAuthProvider,
  MemoryOAuthStorage,
} from '@dudko.dev/agent-web/mcp'
import { jsonSchema } from 'ai'
import type { ICoreResult } from '../../src/core-scenario.ts'
import { fetchIdToken, harness, mcpServersEnv, modelEnv } from './harness-io.ts'

const SESSION = 'core-conformance'

const version = (): string => {
  const main = createRequire(import.meta.url).resolve('@dudko.dev/agent-web')
  return (
    JSON.parse(readFileSync(join(dirname(main), '..', 'package.json'), 'utf8')) as {
      version: string
    }
  ).version
}

await harness({ core: 'web', version: version() }, async (scenario, emit) => {
  const { baseURL, model } = modelEnv()
  const tools: AgentToolSet = {}
  for (const t of scenario.tools ?? []) {
    tools[t.name] = defineTool({
      description: t.description,
      inputSchema: jsonSchema(t.inputSchema as Parameters<typeof jsonSchema>[0]),
      execute: async () => {
        if (t.error !== undefined) throw new Error(t.error)
        return t.result
      },
      ...(t.readOnly ? { readOnly: true } : {}),
    })
  }
  // The scenario's MCP servers, through the core's own connector (`./mcp`).
  const servers = mcpServersEnv()
  const mcp = Object.keys(servers).length
    ? await connectMcpHttp(
        Object.fromEntries(
          Object.entries(servers).map(([name, s]) => [
            name,
            {
              url: s.url,
              ...(s.protocol === 'modern' ? { protocol: 'modern' as const } : {}),
              ...(s.transport === 'sse' ? { transport: 'sse' as const } : {}),
              ...(s.skills ? { skills: true } : {}),
              ...(s.enterprise
                ? {
                    authProvider: createEnterpriseOAuthProvider({
                      serverUrl: s.url,
                      clientId: s.enterprise.as.clientId,
                      clientSecret: s.enterprise.as.clientSecret,
                      expectedIssuer: s.enterprise.as.issuer,
                      idp: s.enterprise.idp,
                      getIdToken: () => fetchIdToken(s.enterprise!.idTokenEndpoint),
                      storage: new MemoryOAuthStorage(),
                    }),
                  }
                : {}),
            },
          ]),
        ),
      )
    : undefined
  for (const r of mcp?.results ?? []) {
    if (!r.connected) throw new Error(`MCP server ${r.name}: ${r.error}`)
  }
  Object.assign(tools, mcp?.tools ?? {})
  const memory = new MemoryStore()
  for (const turn of scenario.history ?? []) await memory.append(SESSION, turn)
  const answers = scenario.approval?.answers ?? {}
  const config = {
    model: { providerType: 'openai-compatible', baseURL, model, apiKey: 'not-a-real-key' },
    // The model is a plain OpenAI-compatible endpoint: native tool calls, as the Node core's.
    toolMode: 'native',
    clientName: 'core-conformance',
    logLevel: 'silent',
    memory,
    sessionId: SESSION,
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
  } as unknown as BrowserAgentConfig
  const agent = await createAgent(config)
  const result = await agent
    .run(scenario.goal, { onEvent: emit, sessionId: SESSION })
    .finally(() => mcp?.close())
  const out: ICoreResult = {
    text: result.final,
    steps: result.trace.length,
    stopped: result.stopped,
    usage: {
      inputTokens: result.usage.inputTokens,
      outputTokens: result.usage.outputTokens,
      totalTokens: result.usage.totalTokens,
    },
    raw: result,
  }
  return out
})
