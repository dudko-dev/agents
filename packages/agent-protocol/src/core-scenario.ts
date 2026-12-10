// CORE-level conformance: one run of an agent core (planner / executor / replanner / synthesizer,
// tools, approvals, questions, compaction, limits) on a scripted model, its events and its
// result checked - for every port of the core (Node, the browser core, Go, Rust, Dart). The
// shapes below are the contract between conformance/core-runner.ts and a HARNESS: a small program
// per core that reads a scenario on stdin, runs it, and prints what happened.
//
// THE HARNESS CONTRACT (README, "Core conformance"):
//   in:   the scenario JSON (ICoreScenario) on stdin; the model's OpenAI-compatible base URL in
//         AGENT_CONFORMANCE_MODEL_URL and its id in AGENT_CONFORMANCE_MODEL.
//   out:  one JSON object per line on stdout -
//           {"harness": {"core": "<name>", "version": "<x>"}}   first (optional)
//           {"event": <AgentEvent>}                              every event, in order
//           {"result": <ICoreResult>}                            last: the run's result
//         or, when the run throws, {"error": {"message": "..."}} last. An Error inside an event is
//         printed as {"name", "message"}. Anything else on stdout is a failure; stderr is free.
//   exit: 0 (a run that failed is an {"error"} line, not an exit code).
import type { IModelScript } from './scripted-model.ts'

export interface ICoreTool {
  name: string
  description: string
  // Known to change nothing (the approval modes let it through).
  readOnly?: boolean
  // JSON Schema of the input.
  inputSchema: Record<string, unknown>
  // What the stub returns for every call...
  result?: unknown
  // ...or the error it throws.
  error?: string
}

export interface ICoreMcpServer {
  // The revisions it speaks: 'legacy' (default, the 2025 revisions) or 'modern' (2026-07-28).
  protocol?: 'legacy' | 'modern'
  // The `instructions` of its initialize / server/discover result.
  instructions?: string
  // 'sse': reached over the deprecated HTTP+SSE transport (2024-11-05; the 2025 revisions only),
  // at its stream's URL. Absent: Streamable HTTP.
  transport?: 'sse'
  // With `transport: 'sse'`: the test server's `sseFaults` from the start - `dropOnCall: '<tool>'`
  // cuts the stream when that tool's first call arrives (the call taken and never run), so the
  // core must reconnect by itself (a new session) and fail the call in flight.
  sseFaults?: { dropOnCall?: string }
  // 'enterprise': behind enterprise-managed authorization (ID-JAG) - the runner starts the test
  // enterprise IdP and an authorization server that takes only the jwt-bearer grant with the
  // server, and the harness connects through its core's enterprise provider (`enterprise` in
  // MCP_SERVERS_ENV: the client's credentials at both, and where a fresh ID token is fetched).
  auth?: 'enterprise'
  // true: the server also serves skills (the Skills extension, 2026-07-28 only: give `protocol:
  // 'modern'`), and the harness connects with `skills: true` (`skills` in MCP_SERVERS_ENV).
  skills?: boolean
}

// One server as MCP_SERVERS_ENV hands it to a harness.
export interface ICoreMcpServerEnv {
  url: string
  protocol: string
  transport?: string
  // Load the server's skills (`skills: true` on the connection).
  skills?: boolean
  enterprise?: {
    // GET it for `{ "id_token": "..." }`: the single sign-on a harness cannot perform.
    idTokenEndpoint: string
    idp: { tokenEndpoint: string; issuer: string; clientId: string; clientSecret: string }
    as: { issuer: string; clientId: string; clientSecret: string }
  }
}

export interface ICoreScenario {
  protocolVersion: string
  name: string
  description: string
  // The agent's configuration, by the names the cores share (planning, synthesize,
  // maxIterations, maxStepsPerTask, maxRevisions, compaction, limits, ...): passed through.
  agent: Record<string, unknown>
  tools?: ICoreTool[]
  // Tool consent: the mode and rules as the cores name them, and the person's answer per tool.
  approval?: {
    mode?: string
    rules?: Record<string, string>
    answers?: Record<string, { approved: boolean; reason?: string }>
  }
  // The ask_user tool on, and what the person answers.
  askUser?: { answer: unknown }
  // MCP servers the runner starts for the run (`packages/test-servers`' server: the tools `echo`,
  // `secret`, `boom`, by the revision given and with the instructions given); a harness reads
  // their URLs from MCP_SERVERS_ENV and connects them its core's own way. The tools are mounted
  // as `<server>__<tool>`.
  mcp?: { servers: Record<string, ICoreMcpServer> }
  // The conversation before the run.
  history?: { role: 'user' | 'assistant'; content: string }[]
  goal: string
  model: IModelScript
  expect: ICoreExpect & {
    // What a core does on top of (or unlike) the common expectation - a known difference, by the
    // harness's `core` name. Checked only for that core.
    cores?: Record<string, ICoreExpect & { note: string }>
  }
}

export interface ICoreExpect {
  // In this order among the run's events (others may come between them).
  events?: unknown[]
  // None of these may be among them.
  absent?: unknown[]
  // Matches the result line.
  result?: unknown
  // The stages the model was asked, in order, at least these (a subsequence).
  stages?: string[]
}

// What every harness prints as the run's result - the same shape for every core.
export interface ICoreResult {
  // The answer.
  text: string
  // Steps executed (the trace's length).
  steps: number
  stopped: boolean
  usage: { inputTokens: number; outputTokens: number; totalTokens: number }
  // The core's own result, as it is (for a person reading a failure; never compared).
  raw?: unknown
}

export const MODEL_URL_ENV = 'AGENT_CONFORMANCE_MODEL_URL'
export const MODEL_ID_ENV = 'AGENT_CONFORMANCE_MODEL'
// The scenario's MCP servers as JSON: `{ "<name>": { "url", "protocol" } }`.
export const MCP_SERVERS_ENV = 'AGENT_CONFORMANCE_MCP_SERVERS'
