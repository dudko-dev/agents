import { z } from 'zod'
import { stageCallOptions } from './call-options.ts'
import {
  askDecisionModel,
  decisionEventOf,
  decisionUsageOf,
  type IDecisionOption,
  type IDecisionQuestion,
} from './decision.ts'
import type { IAgentInternalContext } from './internal.ts'
import { stageModel } from './shared-limits.ts'
import { generateStructured } from './structured.ts'
import type { IConversationTurn, IUsage } from './types.ts'
import { normalizeUsage, usageOfError, withTimeout } from './utils.ts'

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

export const triageQuestion = (context: string): IDecisionQuestion => ({
  id: 'triage',
  prompt: PROMPT,
  options: TRIAGE_OPTIONS,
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
}

export const triageRun = async (
  input: string,
  history: IConversationTurn[] | undefined,
  ctx: IAgentInternalContext,
  signal?: AbortSignal,
): Promise<ITriage> => {
  const context = triageContext(
    input,
    history,
    ctx.toolCatalog.map((t) => t.name),
  )
  const decider = ctx.config.decisionModel
  if (decider && ctx.config.decision?.triage !== false) {
    const outcome = await askDecisionModel(
      decider,
      triageQuestion(context),
      ctx.config.decision,
      signal,
    )
    ctx.emit({ type: 'usage', phase: 'decision', usage: decisionUsageOf(outcome) })
    ctx.emit(decisionEventOf('triage', outcome, decider))
    if (outcome.accepted && (outcome.choice === 'direct' || outcome.choice === 'plan')) {
      return {
        planning: outcome.choice === 'plan',
        reason: `decision model: ${outcome.choice} (confidence ${(outcome.confidence ?? 0).toFixed(2)})`,
        by: 'decision-model',
      }
    }
  }
  try {
    const r = await generateStructured({
      model: stageModel(ctx, 'planner', ctx.tiers?.models.light ?? ctx.plannerModel),
      schema: TriageSchema,
      ...stageCallOptions(ctx.config, 'planner', SYSTEM),
      prompt: context,
      abortSignal: withTimeout(signal, ctx.config.llmTimeoutMs ?? 0),
    })
    const usage: IUsage = normalizeUsage(r.usage)
    ctx.emit({ type: 'usage', phase: 'plan', usage })
    return { planning: r.object.route === 'plan', reason: r.object.reason, by: 'model' }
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
