// The CONFORMANCE PROFILE: the agent a gateway under test runs while the conformance runner
// drives it. Language-neutral in what it asks (README, "The conformance profile"): a plain tool
// loop on the model the runner serves, two tools, one of them behind an approval, and the
// person's questions - every approval and question PARKS the turn until the client answers.
// This file is the Node core's configuration of it, used by the reference backend.
import type { IAgentConfig, IJournalEntry, IPersistence, IRunSnapshot } from '@dudko.dev/agent'
import { jsonSchema, tool } from 'ai'

// What `lookup` answers: read-only, allowed without asking.
export const lookupResult = (query: string): { result: string } => ({ result: `found: ${query}` })

// What `write_note` answers once a person approved the call.
export const writeNoteResult = (text: string): { saved: true; chars: number } => ({
  saved: true,
  chars: text.length,
})

export const PROFILE_TOOLS = ['lookup', 'write_note', 'ask_user'] as const

// The AI SDK warns on every structured call to an OpenAI-compatible endpoint (it sends JSON mode,
// not a schema): noise in a conformance run.
;(globalThis as { AI_SDK_LOG_WARNINGS?: boolean }).AI_SDK_LOG_WARNINGS = false

// Snapshots and the call journal in memory: what parking needs (a parked turn resumes the SAME
// run with the answers).
export const memoryPersistence = (): IPersistence => {
  const runs = new Map<string, IRunSnapshot>()
  const journal = new Map<string, IJournalEntry[]>()
  const keep = (s: IRunSnapshot): void => {
    runs.set(s.runId, structuredClone(s))
  }
  return {
    onRunStart: keep,
    onStepComplete: keep,
    onRunComplete: keep,
    onRunResume: keep,
    onRunPark: keep,
    loadRun: (runId) => {
      const s = runs.get(runId)
      return s ? structuredClone(s) : null
    },
    journal: {
      append: (runId, entry) => {
        const list = journal.get(runId) ?? []
        list.push(structuredClone(entry))
        journal.set(runId, list)
      },
      load: (runId) => structuredClone(journal.get(runId) ?? []),
    },
  }
}

// The Node core's agent for the profile, on the model at `baseURL` (an OpenAI-compatible
// endpoint: the runner's scripted model).
export const conformanceAgentConfig = (baseURL: string): IAgentConfig => ({
  clientName: 'agent-protocol-conformance',
  providerType: 'openai-compatible',
  baseURL,
  apiKey: 'not-a-real-key',
  model: 'conformance',
  mcpServers: {},
  // A plain tool loop: no planner call, the answer is the step's own words.
  planning: false,
  synthesize: false,
  maxIterations: 6,
  maxStepsPerTask: 6,
  logLevel: 'none',
  tools: {
    lookup: tool({
      description: 'Look something up. Read-only.',
      inputSchema: jsonSchema<{ query: string }>({
        type: 'object',
        properties: { query: { type: 'string' } },
        required: ['query'],
        additionalProperties: false,
      }),
      execute: async ({ query }) => lookupResult(query),
    }),
    write_note: tool({
      description: 'Write a note. Changes something: a person approves every call.',
      inputSchema: jsonSchema<{ text: string }>({
        type: 'object',
        properties: { text: { type: 'string' } },
        required: ['text'],
        additionalProperties: false,
      }),
      execute: async ({ text }) => writeNoteResult(text),
    }),
  },
  toolApproval: {
    mode: 'autopilot',
    rules: { write_note: 'ask' },
    // Every question waits for the client: the turn parks.
    onRequest: () => ({ park: true }),
  },
  askUser: { onQuestion: () => ({ park: true }) },
  persistence: memoryPersistence(),
})
