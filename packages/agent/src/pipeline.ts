import type { LanguageModel, ToolSet } from 'ai'
import { z } from 'zod'
import { createRunControl, type RunControl } from './control.ts'
import { createAgent, type IAgent } from './agent.ts'
import { stageCallOptions, withReasoningRoom } from './call-options.ts'
import {
  askDecisionModel,
  decisionEventOf,
  decisionUsageOf,
  routeDecisionQuestion,
} from './decision.ts'
import { resolveDecisionModel } from './decision-provider.ts'
import {
  matchPipelineRoute,
  normalizePipelineProblems,
  PIPELINE_ROUTER_SYSTEM,
  pipelineRouteReason,
  preparePipeline,
  renderPipelineCheckRequest,
  renderPipelineNodeInput,
  renderPipelineRoutePrompt,
  runPipelineGraph,
  withPipelineCheckNote,
  type PipelineDefinition,
  type PipelineNode,
  type PipelineNodeInput,
  type PipelineNodeRunner,
  type PipelineResult,
  type PipelineStart,
} from './pipeline-engine.ts'
import { buildModelFromStage, resolveStageModel } from './provider.ts'
import { limitedModel } from './shared-limits.ts'
import { generateStructured } from './structured.ts'
import type {
  AgentEvent,
  EventHandler,
  IAgentConfig,
  IMcpServerConfig,
  ISkill,
  IUsage,
} from './types.ts'
import {
  addUsage,
  emptyUsage,
  normalizeUsage,
  usageOfError,
  withRetry,
  withTimeout,
} from './utils.ts'

// A pipeline: a graph of agents with conditions and loops, described in plain JSON. The graph
// engine (validation, conditions, scheduling) is `pipeline-engine.ts`, the same file as the
// browser sibling's; this file is the adapter that runs a node with this package's createAgent,
// and the route call after it (`pickPipelineRoute`, public for hosts that run the graph themselves
// with `runPipelineGraph`).

export interface PipelineOptions {
  // The seam: run a node yourself. When given, the pipeline knows nothing about agents.
  runNode?: PipelineNodeRunner<AgentEvent>
  // Otherwise: the agent config of a node. One agent is created per node, on its first visit,
  // and kept until `pipeline.close()`.
  resolveNode?: (node: PipelineNode) => IAgentConfig | Promise<IAgentConfig>
  // Checked after a node's agent answered, before its route is picked: what the answer still
  // lacks, as facts the host verified (a file the node had to write that is not there, say) - one
  // line each; none, an empty list or undefined is "done". With problems the same agent is asked
  // again (`checkRetries` times) with its input and the problems; still not done, the problems go
  // under its output (`withPipelineCheckNote`), so the route call and the next node see the
  // facts, not only the claim. A `pipeline.node.checked` event each time. A check that throws
  // fails the node. Agents only: a `runNode` of your own checks for itself. The browser
  // sibling's names and rules.
  checkNode?: PipelineCheckNode
  // How many times a node is asked again after a failed check (default 1, 0-5).
  checkRetries?: number
}

// What `checkNode` is given: the node's answer, and which attempt it is (1 = the first).
export interface PipelineCheckAnswer {
  visit: number
  text: string
  attempt: number
}

export type PipelineCheckNode = (
  node: PipelineNode,
  answer: PipelineCheckAnswer,
  signal: AbortSignal,
) => readonly string[] | undefined | void | Promise<readonly string[] | undefined | void>

// The default and the largest `checkRetries`.
export const PIPELINE_CHECK_RETRIES = { default: 1, max: 5 } as const

const checkRetriesOf = (value: unknown): number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0
    ? Math.min(value, PIPELINE_CHECK_RETRIES.max)
    : PIPELINE_CHECK_RETRIES.default

export interface PipelineRunOptions {
  input: string
  signal?: AbortSignal
  // Start at another node than the entry (run again from a node), handed `from` as its inputs.
  start?: PipelineStart
  // The pipeline.* events, and every node agent's own events with `nodeId` and `visit` added.
  onEvent?: EventHandler
  // Asked before every visit of a node, and the visit waits for it: a pause between steps. A text
  // it resolves with is the person's note for that visit, put under the request it is given
  // (`withPipelineNote`). A rejection fails the node; the run's `signal` ends the wait.
  beforeNode?: PipelineBeforeNode
  // Messages to the node agents at work in this run (`createPipelineControl`).
  control?: PipelineControl
}

/** The visit about to start, for `beforeNode`. */
export interface PipelineVisitStart {
  nodeId: string
  /** 1 for the node's first visit in this run, 2 for the next (a loop), … */
  visit: number
}

export type PipelineBeforeNode = (
  visit: PipelineVisitStart,
  signal: AbortSignal,
) => string | undefined | void | Promise<string | undefined | void>

/**
 * Messages to the node agents of a run while they work - the pipeline's `RunControl`. Give it as
 * `run({ control })`; `send` reaches every visit in flight (or the visits of one node) the way
 * `RunControl.send` reaches a run: between the agent's steps. Made by `createPipelineControl`.
 */
export interface PipelineControl {
  /** Whether a visit in flight took it (false: none at work, an empty text, another node). */
  send(text: string, options?: { nodeId?: string }): boolean
  /** The nodes at work right now. */
  active(): string[]
}

const PIPELINE_CONTROL = Symbol('pipeline control')

interface PipelineControlPort {
  attach(nodeId: string, control: RunControl): () => void
}

export const createPipelineControl = (): PipelineControl => {
  const visits = new Set<{ nodeId: string; control: RunControl }>()
  const port: PipelineControlPort = {
    attach(nodeId, control) {
      const entry = { nodeId, control }
      visits.add(entry)
      return () => void visits.delete(entry)
    },
  }
  const control: PipelineControl = {
    send(text, options) {
      let taken = false
      for (const v of visits) {
        if (options?.nodeId !== undefined && v.nodeId !== options.nodeId) continue
        if (v.control.send(text)) taken = true
      }
      return taken
    },
    active: () => [...new Set([...visits].map((v) => v.nodeId))],
  }
  Object.defineProperty(control, PIPELINE_CONTROL, { value: port })
  return control
}

const pipelineControlPort = (control: PipelineControl): PipelineControlPort => {
  const port = (control as unknown as Record<symbol, PipelineControlPort | undefined>)[
    PIPELINE_CONTROL
  ]
  if (!port) throw new TypeError('`control` must be created with createPipelineControl()')
  return port
}

/** The longest note a visit is given (characters). */
export const PIPELINE_NOTE_MAX_CHARS = 4000

/** A request with the person's note for one visit under it; no note: the request as it is. */
export const withPipelineNote = (request: string, note: unknown): string => {
  const clean = typeof note === 'string' ? note.trim().slice(0, PIPELINE_NOTE_MAX_CHARS) : ''
  return clean
    ? `${request}\n\nA note from the person running the pipeline, for this step:\n${clean}`
    : request
}

/** `beforeNode` asked, the run's signal ending the wait. */
const askBeforeNode = async (
  beforeNode: PipelineBeforeNode,
  visit: PipelineVisitStart,
  signal: AbortSignal,
): Promise<string | undefined> => {
  if (signal.aborted) throw signal.reason ?? new Error('aborted')
  let stop: (() => void) | undefined
  const stopped = new Promise<never>((_, reject) => {
    stop = () => reject(signal.reason ?? new Error('aborted'))
    signal.addEventListener('abort', stop, { once: true })
  })
  stopped.catch(() => {})
  try {
    const note = await Promise.race([Promise.resolve(beforeNode(visit, signal)), stopped])
    return typeof note === 'string' ? note : undefined
  } finally {
    if (stop) signal.removeEventListener('abort', stop)
  }
}

export interface Pipeline {
  // A copy of the validated definition.
  definition: PipelineDefinition
  // Rejects with PipelineNodeError when a node fails, and with an AbortError when `signal` aborts
  // (as agent.run does).
  run: (options: PipelineRunOptions) => Promise<PipelineResult>
  // Close the node agents (their MCP connections). The pipeline can run again: agents are
  // created anew.
  close: () => Promise<void>
}

interface INodeAgent {
  agent: IAgent
  config: IAgentConfig
}

export interface PipelineRouteOptions {
  // The agent config of the node: its planner model picks the route (the model this package uses
  // for structured output), with its call options, `llmTimeoutMs`, `llmMaxRetries` and
  // `sharedLimits`; its `decisionModel` / `decision` are asked first.
  config: IAgentConfig
  signal?: AbortSignal
  // A decision model's `usage` and `decision` events, a shared-limits warning (`log`). A handler
  // that throws does not break the call.
  onEvent?: EventHandler
  // The visit the answer comes from (the node's `PipelineNodeInput`): the route call is told which
  // visit it was, whether it was the last, and which routes are closed - as the node was.
  input?: Pick<PipelineNodeInput, 'visit' | 'maxVisits' | 'closedRoutes'>
}

export interface PipelineRouteResult {
  // One of the node's labels, or undefined: no route.
  route?: string
  // Why that route, in the router's words (one sentence), when it gave one.
  reason?: string
  // What the call cost, a failed attempt and a decision model's question included.
  usage: IUsage
}

// The model that picks a route, built from a config once per config object (createPipeline
// keeps one config per node agent: one router per node).
const routers = new WeakMap<IAgentConfig, LanguageModel>()

const routerOf = async (config: IAgentConfig): Promise<LanguageModel> => {
  let router = routers.get(config)
  if (!router) {
    router = await buildModelFromStage(
      config.clientName,
      resolveStageModel(config, config.planner, config.plannerModel, 'planner'),
    )
    routers.set(config, router)
  }
  return router
}

// Ask the node's model which of its routes the answer takes. An answer that is not one of the
// labels - or a call that fails - is no route.
const pickRoute = async (
  config: IAgentConfig,
  node: PipelineNode,
  text: string,
  signal: AbortSignal,
  emit: (event: AgentEvent) => void,
  input?: PipelineRouteOptions['input'],
): Promise<PipelineRouteResult> => {
  // config.sharedLimits of the node's agent: the route call is a language-model call too.
  const model = limitedModel(await routerOf(config), 'route', config.sharedLimits, (message) =>
    emit({ type: 'log', level: 'warn', message }),
  )
  const labels = (node.routes ?? []).map((r) => r.label)
  const schema = z.object({
    route: z.enum(labels as [string, ...string[]]).describe('The label of the chosen route'),
    reason: z
      .string()
      .optional()
      .describe("One short sentence: what in the step's answer decided the route"),
  })
  // What a call the default cap cut off while the model reasoned cost, before it was repeated.
  let wasted = emptyUsage()
  const once = () =>
    generateStructured({
      model,
      schema,
      ...stageCallOptions(config, 'replanner', PIPELINE_ROUTER_SYSTEM),
      prompt: renderPipelineRoutePrompt(node, text, input),
      abortSignal: withTimeout(signal, config.llmTimeoutMs ?? 0),
    })
  try {
    const r = await withRetry(
      () =>
        withReasoningRoom(config, 'replanner', once, (_err, spent) => {
          if (spent) wasted = addUsage(wasted, spent)
        }),
      { maxRetries: config.llmMaxRetries ?? 2, signal },
    )
    const route = matchPipelineRoute(node, r.object)
    const reason = route ? pipelineRouteReason(r.object) : undefined
    return {
      ...(route ? { route } : {}),
      ...(reason ? { reason } : {}),
      usage: addUsage(wasted, normalizeUsage(r.usage)),
    }
  } catch (err) {
    if (signal.aborted) throw err
    // What a failed structured attempt cost still counts.
    return { usage: addUsage(wasted, usageOfError(err) ?? emptyUsage()) }
  }
}

// `config.decisionModel` of the node's agent, asked before the route call. Returns the route when
// the model is confident of one of the labels, and undefined when the route call must run as
// ever (no decision model, fewer than two labels, a low confidence, an error, a timeout, an
// answer that is not a label). A `decision` event says what happened; what the question cost is
// returned either way.
const pickRouteWithDecisionModel = async (
  config: IAgentConfig,
  node: PipelineNode,
  text: string,
  signal: AbortSignal,
  emit: (event: AgentEvent) => void,
  input?: PipelineRouteOptions['input'],
): Promise<PipelineRouteResult | undefined> => {
  const model = resolveDecisionModel(config.decisionModel)
  const routes = node.routes ?? []
  if (!model || config.decision?.route === false || routes.length < 2) return undefined
  const question = routeDecisionQuestion(routes, renderPipelineRoutePrompt(node, text, input))
  const outcome = await askDecisionModel(model, question, config.decision, signal)
  const usage = decisionUsageOf(outcome)
  emit({ type: 'usage', phase: 'decision', usage })
  emit(decisionEventOf('route', outcome, model))
  return {
    usage,
    ...(outcome.accepted && outcome.choice !== undefined ? { route: outcome.choice } : {}),
  }
}

// The route call createPipeline makes after a node with routes answered, as a function of its own:
// a host that runs the graph itself (runPipelineGraph) calls it wherever the node ran, with the
// node's answer. The node's decision model first, when it is confident of a label; otherwise a
// structured-output call to the node's planner model. An answer that is not one of the labels, or
// a call that fails, is no route (`route` undefined); an abort rejects. A node without routes
// costs nothing.
export const pickPipelineRoute = async (
  node: PipelineNode,
  text: string,
  options: PipelineRouteOptions,
): Promise<PipelineRouteResult> => {
  if (!node.routes?.length) return { usage: emptyUsage() }
  const { config, onEvent } = options
  const signal = options.signal ?? new AbortController().signal
  const emit = (event: AgentEvent): void => {
    try {
      onEvent?.(event)
    } catch {
      // A handler that throws must not change the route.
    }
  }
  const quick = await pickRouteWithDecisionModel(config, node, text, signal, emit, options.input)
  if (quick?.route) return quick
  const slow = await pickRoute(config, node, text, signal, emit, options.input)
  return quick ? { ...slow, usage: addUsage(quick.usage, slow.usage) } : slow
}

export const createPipeline = (
  definition: PipelineDefinition,
  options: PipelineOptions,
): Pipeline => {
  const plan = preparePipeline(definition)
  const { resolveNode, checkNode } = options
  const retries = checkRetriesOf(options.checkRetries)
  if (!options.runNode && !resolveNode) {
    throw new Error('createPipeline needs `resolveNode` (or `runNode`)')
  }
  const agents = new Map<string, Promise<INodeAgent>>()

  const agentOf = (node: PipelineNode): Promise<INodeAgent> => {
    let entry = agents.get(node.id)
    if (!entry) {
      entry = (async () => {
        const resolved = await (resolveNode as NonNullable<typeof resolveNode>)(node)
        const systemPrompt = [resolved.systemPrompt, node.instructions].filter(Boolean).join('\n\n')
        const config = { ...resolved, ...(systemPrompt ? { systemPrompt } : {}) }
        return { agent: await createAgent(config), config }
      })()
      agents.set(node.id, entry)
      // A node that could not be built is tried again on its next visit.
      entry.catch(() => agents.delete(node.id))
    }
    return entry
  }

  const runWithAgent =
    (control: RunControl | undefined): PipelineNodeRunner<AgentEvent> =>
    async (node, input, ctx) => {
      const entry = await agentOf(node)
      const ask = async (request: string) => {
        const result = await entry.agent.run({
          input: request,
          signal: ctx.signal,
          ...(control ? { control } : {}),
          onEvent: ctx.emit,
        })
        // A node's agent with persistence.journal may park its run: a pipeline cannot wait for it.
        if (result.parked) {
          throw new Error(
            `node "${node.id}": its run parked (it waits for ${result.parked.items.length} answer(s) from outside), and a pipeline node cannot wait`,
          )
        }
        return result
      }
      const request = renderPipelineNodeInput(input)
      const first = await ask(request)
      let text = first.text
      let usage = first.usage
      // The host's check: what the answer claims is held against what is there.
      if (checkNode) {
        for (let attempt = 1; ; attempt += 1) {
          const problems = normalizePipelineProblems(
            await checkNode(node, { visit: input.visit, text, attempt }, ctx.signal),
          )
          if (ctx.signal.aborted) throw ctx.signal.reason ?? new Error('aborted')
          if (!problems.length) break
          const retrying = attempt <= retries
          ctx.emit({
            type: 'pipeline.node.checked',
            nodeId: node.id,
            visit: input.visit,
            problems,
            attempt,
            retrying,
          })
          if (!retrying) {
            text = withPipelineCheckNote(text, problems)
            break
          }
          const again = await ask(renderPipelineCheckRequest(request, problems))
          text = again.text
          usage = addUsage(usage, again.usage)
        }
      }
      if (!node.routes?.length) return { text, usage }
      const picked = await pickPipelineRoute(node, text, {
        config: entry.config,
        signal: ctx.signal,
        onEvent: ctx.emit,
        input,
      })
      return {
        text,
        usage: addUsage(usage, picked.usage),
        ...(picked.route ? { route: picked.route } : {}),
        ...(picked.route && picked.reason ? { reason: picked.reason } : {}),
      }
    }

  return {
    definition: plan.definition,
    run: async (run) => {
      const port = run.control ? pipelineControlPort(run.control) : undefined
      const { beforeNode } = run
      // Each visit: the pause before it (`beforeNode`, its note under the request), then the node -
      // with a control of its own the run's `control` reaches while it works.
      const visit: PipelineNodeRunner<AgentEvent> = async (node, input, ctx) => {
        const note = beforeNode
          ? await askBeforeNode(beforeNode, { nodeId: node.id, visit: input.visit }, ctx.signal)
          : undefined
        const given = note?.trim()
          ? { ...input, request: withPipelineNote(input.request, note) }
          : input
        if (options.runNode) return options.runNode(node, given, ctx)
        const control = port ? createRunControl() : undefined
        const detach = control ? port?.attach(node.id, control) : undefined
        try {
          return await runWithAgent(control)(node, given, ctx)
        } finally {
          detach?.()
        }
      }
      return runPipelineGraph<AgentEvent>(
        plan,
        beforeNode || port ? visit : (options.runNode ?? runWithAgent(undefined)),
        {
          input: run.input,
          signal: run.signal,
          onEvent: run.onEvent as never,
          onAbort: 'reject',
          ...(run.start ? { start: run.start } : {}),
        },
      )
    },
    close: async () => {
      const open = [...agents.values()]
      agents.clear()
      await Promise.all(
        open.map((entry) =>
          entry.then(
            ({ agent }) => agent.close().catch(() => {}),
            () => {},
          ),
        ),
      )
    },
  }
}

// What a `model` key of a node stands for: the model fields of an agent config.
export type PipelineModelConfig = Pick<IAgentConfig, 'model'> &
  Partial<
    Pick<
      IAgentConfig,
      | 'providerType'
      | 'baseURL'
      | 'apiKey'
      | 'providerOptions'
      | 'planner'
      | 'synthesizer'
      | 'executorTiers'
    >
  >

export interface NodeResolverOptions {
  // The config every node starts from.
  base: IAgentConfig
  // What the names in a node may refer to. A name that is not registered fails the node: a
  // definition cannot reach anything the host did not put here.
  models?: Record<string, PipelineModelConfig>
  skills?: Record<string, ISkill>
  // Named groups of tools.
  tools?: Record<string, ToolSet>
  mcpServers?: Record<string, IMcpServerConfig>
  // The last word on a node's config - the place to read `node.settings`, which is never
  // applied by itself (it comes from the definition, and a definition is not trusted).
  configure?: (config: IAgentConfig, node: PipelineNode) => IAgentConfig | Promise<IAgentConfig>
}

const lookup = <T>(
  node: PipelineNode,
  kind: string,
  registry: Record<string, T> | undefined,
  key: string,
): T => {
  if (!registry || !Object.hasOwn(registry, key)) {
    const known = Object.keys(registry ?? {})
    throw new Error(
      `Pipeline node "${node.id}": unknown ${kind} "${key}" (registered: ${known.length ? known.join(', ') : 'none'})`,
    )
  }
  return registry[key]
}

// Build a `resolveNode` from registries: a node's `model`, `skills`, `tools` and `mcpServers`
// names are looked up and added to `base`.
export const nodeResolver =
  (options: NodeResolverOptions): NonNullable<PipelineOptions['resolveNode']> =>
  async (node) => {
    let config: IAgentConfig = { ...options.base }
    if (node.model !== undefined) {
      // Another model: the base's per-stage overrides - and its executor tiers - were written
      // for the base model. A registry entry may bring its own.
      const { planner, synthesizer, plannerModel, synthesizerModel, executorTiers, ...rest } =
        config
      void [planner, synthesizer, plannerModel, synthesizerModel, executorTiers]
      config = { ...rest, ...lookup(node, 'model', options.models, node.model) }
    }
    if (node.skills?.length) {
      const named = node.skills.map((key) => lookup(node, 'skill', options.skills, key))
      const names = new Set(named.map((s) => s.name))
      config.skills = [...(config.skills ?? []).filter((s) => !names.has(s.name)), ...named]
    }
    if (node.tools?.length) {
      config.tools = Object.assign(
        { ...config.tools },
        ...node.tools.map((key) => lookup(node, 'tool group', options.tools, key)),
      ) as ToolSet
    }
    if (node.mcpServers?.length) {
      config.mcpServers = { ...config.mcpServers }
      for (const key of node.mcpServers) {
        config.mcpServers[key] = lookup(node, 'MCP server', options.mcpServers, key)
      }
    }
    // A node keeps its own conversation across visits; two nodes must not share one.
    if (config.memory) {
      config.sessionId = `${config.sessionId ?? 'default'}:${node.id}`
    }
    return options.configure ? options.configure(config, node) : config
  }
