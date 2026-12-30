import { z } from 'zod'
import {
  askDecisionModel,
  decisionEventOf,
  decisionUsageOf,
  type IDecisionOption,
  type IDecisionQuestion,
} from '../decision.js'
import { generate, generateStructured } from '../llm/generate.js'
import { runDecisionModel, runLanguageModel } from '../model-run.js'
import { clip, normalizeUsage, usageOfError } from '../llm/util.js'
import type { StoredMessage } from '../memory/store.js'
import { stageCall, type AgentContext } from './internal.js'
import { ORCHESTRATOR_TRIAGE_OPTION } from './orchestrator-shared.js'
import { addUsage, type IUsage } from './loop-types.js'
import type { AgentEvent } from '../events.js'

// Triage (`planning: 'auto'`) - one short question before a run starts, about HOW it will be
// carried out. Today it decides one thing - the planner or not; the answer is an object
// (`Triage`, the `triage.decided` event) so that what else a run is started with - a tier, a
// thinking level - can be decided here later without a second call or a new event.
//
// Is this request one piece of work (no planner: one direct step, runner.ts `directPlan`) or does
// it need a plan? Asked of `config.decisionModel` when there is one (a closed question,
// milliseconds), else of a language model - the light tier when `executorTiers` names one, else
// the planner's model, as a 'planner' stage call: a structured answer where the model has
// structured output, one word where it does not (a small local model). Whatever goes wrong - a
// refusal, an answer that is not an option, a low confidence, an error, a timeout - the answer is
// "plan": the full loop is the safe side. Only a stop of the run throws. The Node sibling's
// `triage.ts`: the same question, options and rule.

export const TRIAGE_OPTIONS: readonly IDecisionOption[] = [
  {
    id: 'direct',
    description:
      'One piece of work: a question to answer, a lookup, a greeting, or one action - at most a few tool calls in a row, with nothing to lay out in advance.',
  },
  {
    id: 'plan',
    description:
      'Several distinct pieces of work, or work whose parts depend on each other: it needs a plan of steps before it starts.',
  },
]

const PROMPT =
  'An agent received a request. Can it be carried out as ONE piece of work, or does it need a plan of several steps first?'

/** `mode: 'auto'`: a third answer - a graph of agents (the Orchestrator mode). */
export const TRIAGE_GRAPH_OPTIONS: readonly IDecisionOption[] = [
  ...TRIAGE_OPTIONS,
  { ...ORCHESTRATOR_TRIAGE_OPTION },
]

const GRAPH_PROMPT =
  'An agent received a request. Can it be carried out as ONE piece of work, does it need a plan of several steps first, or work for several agents (a graph)?'

export const triageQuestion = (context: string, graph = false): IDecisionQuestion => ({
  id: 'triage',
  prompt: graph ? GRAPH_PROMPT : PROMPT,
  options: graph ? TRIAGE_GRAPH_OPTIONS : TRIAGE_OPTIONS,
  context,
})

const REQUEST_CHARS = 4_000
const TURN_CHARS = 400
const TURNS = 4
const TOOLS = 40

/**
 * What the question is asked about: the request, the last few turns (a follow-up reads in their
 * light) and the names of the tools - each bounded, so the call stays a short one.
 */
export const triageContext = (
  goal: string,
  history: readonly StoredMessage[] | undefined,
  toolNames: readonly string[],
): string => {
  const parts: string[] = []
  const recent = (history ?? []).filter((m) => m.role !== 'system').slice(-TURNS)
  if (recent.length) {
    parts.push(
      `Earlier in the conversation:\n${recent
        .map((t) => `${t.role}: ${clip(t.content.replace(/\s+/g, ' ').trim(), TURN_CHARS)}`)
        .join('\n')}`,
    )
  }
  if (toolNames.length) {
    const shown = toolNames.slice(0, TOOLS)
    parts.push(
      `Tools the agent has: ${shown.join(', ')}${toolNames.length > shown.length ? `, and ${toolNames.length - shown.length} more` : ''}`,
    )
  }
  parts.push(`The request:\n${clip(goal, REQUEST_CHARS)}`)
  return parts.join('\n\n')
}

export const TriageSchema = z.object({
  route: z.enum(['direct', 'plan']).describe('direct = one piece of work; plan = needs a plan'),
  reason: z.string().describe('One short sentence'),
})

const SYSTEM = `You are the Triage of an agent. You do not answer the request and you call no tools: you only decide how it will be carried out.
${PROMPT}
${TRIAGE_OPTIONS.map((o) => `- "${o.id}": ${o.description}`).join('\n')}
When in doubt, answer "plan".`

const ONE_WORD = `${SYSTEM}
Answer with ONE word and nothing else: direct or plan.`

/** A SEPARATE schema for `mode: 'auto'`: a run without it sends what it always did. */
export const TriageGraphSchema = z.object({
  route: z
    .enum(['direct', 'plan', 'graph'])
    .describe('direct = one piece of work; plan = needs a plan; graph = work for several agents'),
  reason: z.string().describe('One short sentence'),
})

const GRAPH_SYSTEM = `You are the Triage of an agent. You do not answer the request and you call no tools: you only decide how it will be carried out.
${GRAPH_PROMPT}
${TRIAGE_GRAPH_OPTIONS.map((o) => `- "${o.id}": ${o.description}`).join('\n')}
A graph costs more than a plan: choose it only when the work really splits into parts for different agents, or needs a reviewer. When in doubt between "plan" and "graph", answer "plan".`

const GRAPH_ONE_WORD = `${GRAPH_SYSTEM}
Answer with ONE word and nothing else: direct, plan or graph.`

/** The route in a one-word answer: the first of the two words it says, if it says one. */
export const triageWordOf = (text: string): 'direct' | 'plan' | undefined => {
  const word = /\b(direct|plan)\b/i.exec(text)?.[1]?.toLowerCase()
  return word === 'direct' || word === 'plan' ? word : undefined
}

const graphWordOf = (text: string): 'direct' | 'plan' | 'graph' | undefined => {
  const word = /\b(direct|plan|graph)\b/i.exec(text)?.[1]?.toLowerCase()
  return word === 'direct' || word === 'plan' || word === 'graph' ? word : undefined
}

export interface Triage {
  /** true = make a plan with the planner; false = one direct step. */
  planning: boolean
  reason: string
  /** Who decided: the decision model, the language model, or neither (the call failed: plan). */
  by: 'decision-model' | 'model' | 'fallback'
  /** `mode: 'auto'` only: a graph of agents (then `planning` is true). */
  mode?: 'orchestrator'
}

const decided = (choice: string): Pick<Triage, 'planning' | 'mode'> =>
  choice === 'graph' ? { planning: true, mode: 'orchestrator' } : { planning: choice === 'plan' }

export interface TriageOutcome extends Triage {
  /** What the language model's call cost (zero when it was not made). */
  usage: IUsage
  /** What the decision model's call cost, when it was asked. */
  decisionUsage?: IUsage
}

/**
 * `mode: 'auto'`: which mode a request is carried out in - the triage with the graph as a third
 * answer. ONE function for both callers: a run in `mode: 'auto'` (runner.ts) and the host call
 * `agent.chooseMode`. The decision model first (when there is one and `decision.triage` is not
 * off), else the language model, else - whatever fails - the plan mode. The Node sibling's
 * `triageMode`.
 */
export const triageMode = (ctx: AgentContext, goal: string): Promise<TriageOutcome> =>
  triageRun(ctx, goal, true)

/** The mode a triage chose: a graph of agents, or the plan mode (a direct answer included). */
export const modeOfTriage = (t: Triage): 'plan' | 'orchestrator' =>
  t.mode === 'orchestrator' ? 'orchestrator' : 'plan'

/** `agent.chooseMode`'s options (the Node sibling's `IChooseModeOptions`). */
export interface IChooseModeOptions {
  input: string
  /** The conversation so far. Default: the memory's transcript of `sessionId`, when there is one. */
  history?: StoredMessage[]
  /** The memory session the usage is counted for (and its transcript read from). */
  sessionId?: string
  signal?: AbortSignal
}

/** `agent.chooseMode`'s answer (the Node sibling's `IModeChoice`). */
export interface IModeChoice {
  /** 'orchestrator': lay the request out as a graph; 'plan': run it in the plan mode. */
  mode: 'plan' | 'orchestrator'
  /** false: one piece of work (`mode: 'auto'` then runs one direct step, no planner). */
  planning: boolean
  reason: string
  /** Who decided: the decision model, the language model, or neither (it failed: 'plan'). */
  by: Triage['by']
  /** What the question cost: the decision model's call (`decisionCalls`) and the language model's. */
  usage: IUsage
  /** What a run would have emitted: `decision` (when the decision model was asked), `triage.decided`. */
  events: AgentEvent[]
}

export const triageRun = async (
  ctx: AgentContext,
  goal: string,
  /** `mode: 'auto'`: the graph is a third answer. */
  graph = false,
): Promise<TriageOutcome> => {
  const context = triageContext(goal, ctx.history, Object.keys(ctx.tools))
  let decisionUsage: IUsage | undefined
  const decider = ctx.decisionModel
  if (decider && ctx.raw.decision?.triage !== false) {
    const outcome = await askDecisionModel(
      runDecisionModel(decider, ctx.modelRun),
      triageQuestion(context, graph),
      ctx.raw.decision,
      ctx.signal,
    )
    decisionUsage = decisionUsageOf(outcome)
    ctx.emit(decisionEventOf('triage', outcome, decider))
    if (
      outcome.accepted &&
      (outcome.choice === 'direct' ||
        outcome.choice === 'plan' ||
        (graph && outcome.choice === 'graph'))
    ) {
      return {
        ...decided(outcome.choice),
        reason: `decision model: ${outcome.choice} (confidence ${(outcome.confidence ?? 0).toFixed(2)})`,
        by: 'decision-model',
        usage: normalizeUsage(),
        decisionUsage,
      }
    }
  }
  const light = ctx.tiers?.byTier.light
  const model = runLanguageModel(light?.model ?? ctx.plannerModel, ctx.modelRun)
  const mode = light?.mode ?? ctx.plannerMode
  const call = (system: string) => ({
    ...stageCall(ctx, 'planner', system),
    prompt: context,
    temperature: ctx.config.temperature,
    abortSignal: ctx.signal,
    timeoutMs: ctx.config.chatTimeoutMs,
  })
  let usage = normalizeUsage()
  const failed = (err: unknown): TriageOutcome => {
    if (ctx.signal?.aborted) throw err
    usage = addUsage(usage, usageOfError(err))
    const why = clip(err instanceof Error ? err.message : String(err), 300)
    ctx.log.warn('triage: could not decide whether the request needs a plan, planning it:', why)
    return {
      planning: true,
      reason: `could not decide: ${why}`,
      by: 'fallback',
      usage,
      ...(decisionUsage ? { decisionUsage } : {}),
    }
  }
  try {
    let route: 'direct' | 'plan' | 'graph'
    let reason: string
    if (mode === 'native' && graph) {
      const r = await generateStructured(model, TriageGraphSchema, call(GRAPH_SYSTEM))
      usage = addUsage(usage, normalizeUsage(r.usage))
      route = r.object.route
      reason = r.object.reason
    } else if (mode === 'native') {
      const r = await generateStructured(model, TriageSchema, call(SYSTEM))
      usage = addUsage(usage, normalizeUsage(r.usage))
      route = r.object.route
      reason = r.object.reason
    } else {
      const r = await generate(model, call(graph ? GRAPH_ONE_WORD : ONE_WORD))
      usage = addUsage(usage, normalizeUsage(r.usage))
      const word = graph ? graphWordOf(r.text) : triageWordOf(r.text)
      if (!word) throw new Error(`not an answer: ${clip(r.text, 120)}`)
      route = word
      reason = `the model answered "${word}"`
    }
    return {
      ...decided(route),
      reason,
      by: 'model',
      usage,
      ...(decisionUsage ? { decisionUsage } : {}),
    }
  } catch (err) {
    return failed(err)
  }
}
