import { z } from 'zod'
import { stageCallOptions } from './call-options.ts'
import {
  askDecisionModel,
  decisionEventOf,
  decisionUsageOf,
  type IDecisionOption,
  type IDecisionQuestion,
} from './decision.ts'
import { resolveDecisionModel } from './decision-provider.ts'
import type { IAgentInternalContext } from './internal.ts'
import { ORCHESTRATOR_TRIAGE_OPTION } from './orchestrator-shared.ts'
import { stageModel } from './shared-limits.ts'
import { generateStructured } from './structured.ts'
import type { IConversationTurn, IUsage } from './types.ts'
import { normalizeUsage, usageOfError, withRetry, withTimeout } from './utils.ts'

// Triage (config.planning: 'auto') - one short question before a run starts, about HOW it will
// be carried out. Today it decides one thing - the planner or not; the answer is an object
// (`ITriage`, the `triage.decided` event) so that what else a run is started with - a tier, a
// thinking level - can be decided here later without a second call or a new event.
// is this request one piece of
// work (no planner: one direct step, see runner.ts `directPlan`) or does it need a plan? Asked of
// `config.decisionModel` when there is one (a closed question, milliseconds), else of a language
// model with a structured answer - the light tier when `executorTiers` names one, else the
// planner's model, as a 'planner' stage call (its thinking, its cap, shared limits, the journal).
// Whatever goes wrong - a refusal, an answer that is not an option, a low confidence, an error, a
// timeout - the answer is "plan": the full loop is the safe side. Only a stop of the run throws.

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

// `mode: 'auto'`: a third answer - a graph of agents (the Orchestrator mode).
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

const clip = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max)}…` : text

// What the question is asked about: the request, the last few turns (a follow-up reads in their
// light) and the names of the tools - each bounded, so the call stays a short one.
export const triageContext = (
  input: string,
  history: IConversationTurn[] | undefined,
  toolNames: readonly string[],
): string => {
  const parts: string[] = []
  const recent = (history ?? []).slice(-TURNS)
  if (recent.length) {
    parts.push(
      `Earlier in the conversation:\n${recent
        .map((t) => `${t.role}: ${clip(String(t.content).replace(/\s+/g, ' ').trim(), TURN_CHARS)}`)
        .join('\n')}`,
    )
  }
  if (toolNames.length) {
    const shown = toolNames.slice(0, TOOLS)
    parts.push(
      `Tools the agent has: ${shown.join(', ')}${toolNames.length > shown.length ? `, and ${toolNames.length - shown.length} more` : ''}`,
    )
  }
  parts.push(`The request:\n${clip(input, REQUEST_CHARS)}`)
  return parts.join('\n\n')
}

export const TriageSchema = z.object({
  route: z.enum(['direct', 'plan']).describe('direct = one piece of work; plan = needs a plan'),
  reason: z.string().describe('One short sentence'),
})

// A SEPARATE schema for `mode: 'auto'`: a run without it sends what it always did.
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

const SYSTEM = `You are the Triage of an agent. You do not answer the request and you call no tools: you only decide how it will be carried out.
${PROMPT}
${TRIAGE_OPTIONS.map((o) => `- "${o.id}": ${o.description}`).join('\n')}
When in doubt, answer "plan".`

export interface ITriage {
  // true = make a plan with the planner; false = one direct step.
  planning: boolean
  reason: string
  // Who decided: the decision model, the language model, or neither (the call failed: plan).
  by: 'decision-model' | 'model' | 'fallback'
  // `mode: 'auto'` only: a graph of agents (then `planning` is true).
  mode?: 'orchestrator'
}

const decided = (choice: string): Pick<ITriage, 'planning' | 'mode'> =>
  choice === 'graph' ? { planning: true, mode: 'orchestrator' } : { planning: choice === 'plan' }

// `mode: 'auto'`: which mode a request is carried out in - the triage with the graph as a third
// answer. ONE function for both callers: a run in `mode: 'auto'` (runner.ts) and the host call
// `agent.chooseMode` (orchestrator-api.ts). The decision model first (when there is one and
// `decision.triage` is not off), else the language model, else - whatever fails - the plan mode.
export const triageMode = (
  input: string,
  history: IConversationTurn[] | undefined,
  ctx: IAgentInternalContext,
  signal?: AbortSignal,
): Promise<ITriage> => triageRun(input, history, ctx, signal, true)

// The mode a triage chose: a graph of agents, or the plan mode (a direct answer included - the
// plan mode without its planner).
export const modeOfTriage = (t: ITriage): 'plan' | 'orchestrator' =>
  t.mode === 'orchestrator' ? 'orchestrator' : 'plan'

export const triageRun = async (
  input: string,
  history: IConversationTurn[] | undefined,
  ctx: IAgentInternalContext,
  signal?: AbortSignal,
  // `mode: 'auto'`: the graph is a third answer.
  graph = false,
): Promise<ITriage> => {
  const context = triageContext(
    input,
    history,
    ctx.toolCatalog.map((t) => t.name),
  )
  const decider = resolveDecisionModel(ctx.config.decisionModel)
  if (decider && ctx.config.decision?.triage !== false) {
    const outcome = await askDecisionModel(
      decider,
      triageQuestion(context, graph),
      ctx.config.decision,
      signal,
    )
    ctx.emit({ type: 'usage', phase: 'decision', usage: decisionUsageOf(outcome) })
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
      }
    }
  }
  try {
    const r = await withRetry(
      () =>
        generateStructured({
          model: stageModel(ctx, 'planner', ctx.tiers?.models.light ?? ctx.plannerModel),
          schema: graph ? TriageGraphSchema : TriageSchema,
          ...stageCallOptions(ctx.config, 'planner', graph ? GRAPH_SYSTEM : SYSTEM),
          prompt: context,
          abortSignal: withTimeout(signal, ctx.config.llmTimeoutMs ?? 0),
        }),
      {
        maxRetries: ctx.config.llmMaxRetries ?? 2,
        ...(signal ? { signal } : {}),
        onRetry: (attempt, err) =>
          ctx.emit({ type: 'retry', phase: 'plan', attempt, error: (err as Error).message }),
      },
    )
    const usage: IUsage = normalizeUsage(r.usage)
    ctx.emit({ type: 'usage', phase: 'plan', usage })
    return { ...decided(r.object.route), reason: r.object.reason, by: 'model' }
  } catch (err) {
    if (signal?.aborted) {
      throw err
    }
    // Paid for all the same.
    const wasted = usageOfError(err)
    if (wasted) {
      ctx.emit({ type: 'usage', phase: 'plan', usage: wasted })
    }
    const why = clip((err as Error).message ?? String(err), 300)
    ctx.emit({
      type: 'log',
      level: 'warn',
      message: `[triage] could not decide whether the request needs a plan, planning it: ${why}`,
    })
    return { planning: true, reason: `could not decide: ${why}`, by: 'fallback' }
  }
}
