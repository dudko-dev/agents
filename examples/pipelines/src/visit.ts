// One node visit, inside its step: the node's agent (swarm-cloudflare's `pipelineNodeConfig` over
// the Worker's agent setup and this executor's tools) on the engine's rendered input, then - for a
// node with routes - the route call (`pickPipelineRoute`, where the node ran: the core's runner
// contract). Its snapshots and its call journal live in the run's object under the visit's token:
// a retried step RESUMES the agent from them (a model call made is not made again, a tool call that
// succeeded is not run twice). A cancel reaches it within `STOP_POLL_MS`.
import {
  createAgent,
  pickPipelineRoute,
  renderPipelineNodeInput,
  type AgentEvent,
  type IAgentConfig,
  type IPersistence,
} from '@dudko.dev/agent'
import type { PipelineNode, PipelineNodeInput } from '@dudko.dev/agent/pipeline-engine'
import type { IRunPort, VisitResult } from './attempt.ts'
import type { IUsageView } from './run.ts'
import { runFileTools } from './tools.ts'

export const STOP_POLL_MS = 1000
export const EVENT_FLUSH_MS = 300

export interface IVisitDeps {
  // A node's agent config (no persistence yet): resolved names, the model, the tools.
  nodeConfig: (node: PipelineNode) => IAgentConfig
  createAgent?: typeof createAgent
  pickRoute?: typeof pickPipelineRoute
  log?: (level: 'warn' | 'error', message: string, fields: Record<string, unknown>) => void
  stopPollMs?: number
  // What a node's config problem is thrown as (the Workflow's `NonRetryableError`: a secret
  // removed or a scope changed fails again on every retry). Default: the error as it is.
  fatal?: (err: Error) => Error
}

class FencedError extends Error {
  constructor(what: string) {
    super(`${what}: a newer attempt of this visit took it over`)
    this.name = 'VisitFencedError'
  }
}

const usageOf = (u: { inputTokens?: number; outputTokens?: number; totalTokens?: number }) =>
  ({
    inputTokens: u.inputTokens ?? 0,
    outputTokens: u.outputTokens ?? 0,
    totalTokens: u.totalTokens ?? 0,
  }) satisfies IUsageView

const add = (a: IUsageView, b?: IUsageView): IUsageView =>
  b
    ? {
        inputTokens: a.inputTokens + b.inputTokens,
        outputTokens: a.outputTokens + b.outputTokens,
        totalTokens: a.totalTokens + b.totalTokens,
      }
    : a

export const createVisitRunner =
  (deps: IVisitDeps) =>
  async (
    port: IRunPort,
    attempt: number,
    node: PipelineNode,
    input: PipelineNodeInput,
  ): Promise<VisitResult> => {
    const from = input.from.map((f) => f.nodeId)
    const begin = await port.visitBegin(attempt, node.id, input.visit, from)
    if (begin.kind === 'done') return { status: 'done', ...begin.output }
    if (begin.kind !== 'run') return { status: 'stopped' }
    const { runId, resume, token } = begin

    // The node's config before anything that must be cleaned up (the intervals below): a problem
    // with it (a secret removed since the run started, by name) ends the visit in error at once.
    let config: IAgentConfig
    try {
      config = deps.nodeConfig(node)
    } catch (err) {
      const e = err instanceof Error ? err : new Error(String(err))
      deps.log?.('warn', 'node config failed', {
        node: node.id,
        visit: input.visit,
        error: e.message,
      })
      await port.visitEnd(attempt, node.id, input.visit, token, {
        status: 'error',
        error: e.message,
      })
      throw deps.fatal ? deps.fatal(e) : e
    }

    // The run's own files, for a node that names the tools (a run-scoped tool: not in the setup).
    const fileTools = Object.fromEntries(
      Object.entries(runFileTools(port)).filter(([name]) => node.tools?.includes(name)),
    )
    if (Object.keys(fileTools).length) {
      config = { ...config, tools: { ...(config.tools ?? {}), ...fileTools } }
    }

    const stop = new AbortController()
    const poll = setInterval(() => {
      port.shouldStop(attempt).then(
        (s) => {
          if (s) stop.abort()
        },
        () => {},
      )
    }, deps.stopPollMs ?? STOP_POLL_MS)

    // The agent's events, in batches.
    let queue: Record<string, unknown>[] = []
    let writing: Promise<unknown> = Promise.resolve()
    const flush = (): Promise<unknown> => {
      const batch = queue
      queue = []
      if (batch.length) {
        writing = writing.then(() =>
          port.appendNodeEvents(attempt, node.id, input.visit, token, batch).catch(() => false),
        )
      }
      return writing
    }
    const timer = setInterval(() => void flush(), EVENT_FLUSH_MS)
    const onEvent = (e: AgentEvent): void => {
      queue.push(e as unknown as Record<string, unknown>)
    }

    const persistence: IPersistence = {
      onRunStart: async (s) => void (await port.saveSnapshot(runId, token, s)),
      onStepComplete: async (s) => void (await port.saveSnapshot(runId, token, s)),
      onRunComplete: async (s) => void (await port.saveSnapshot(runId, token, s)),
      onRunResume: async (s) => {
        if (!(await port.saveSnapshot(runId, token, s))) throw new FencedError('resume')
      },
      loadRun: async (id) => port.loadSnapshot(id),
      journal: {
        append: async (id, entry) => {
          if (!(await port.journalAppend(id, token, entry))) throw new FencedError('journal')
        },
        load: (id) => port.journal(id),
      },
    }
    const ended = async (end: Parameters<IRunPort['visitEnd']>[4]) => {
      await flush()
      await port.visitEnd(attempt, node.id, input.visit, token, end)
    }
    let agent: Awaited<ReturnType<typeof createAgent>> | undefined
    try {
      agent = await (deps.createAgent ?? createAgent)({ ...config, persistence })
      let result
      try {
        result = await agent.run(
          resume
            ? { input: '', resumeFromRunId: runId, signal: stop.signal, onEvent }
            : { input: renderPipelineNodeInput(input), runId, signal: stop.signal, onEvent },
        )
      } catch (err) {
        if (stop.signal.aborted) {
          await ended({ status: 'stopped' })
          return { status: 'stopped' }
        }
        const error = err instanceof Error ? err.message : String(err)
        deps.log?.('warn', 'node visit failed', { node: node.id, visit: input.visit, error })
        await ended({ status: 'error', error })
        throw err
      }
      let usage = usageOf(result.usage)
      let route: string | undefined
      if (node.routes?.length) {
        if (await port.shouldStop(attempt)) {
          await ended({ status: 'stopped' })
          return { status: 'stopped' }
        }
        try {
          const picked = await (deps.pickRoute ?? pickPipelineRoute)(node, result.text, {
            config,
            signal: stop.signal,
          })
          route = picked.route
          usage = add(usage, picked.usage ? usageOf(picked.usage) : undefined)
        } catch (err) {
          // No route: the engine follows the node's `otherwise` edge, if it has one.
          deps.log?.('warn', 'route call failed', {
            node: node.id,
            error: err instanceof Error ? err.message : String(err),
          })
        }
      }
      const done = {
        status: 'done' as const,
        text: result.text,
        ...(route !== undefined ? { route } : {}),
        usage,
      }
      await ended(done)
      return done
    } finally {
      clearInterval(poll)
      clearInterval(timer)
      await flush()
      await agent?.close().catch(() => {})
    }
  }
