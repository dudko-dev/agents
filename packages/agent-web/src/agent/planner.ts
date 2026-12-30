import { contextOverflowOf } from '../context-window.js'
import { generate, generateStructured } from '../llm/generate.js'
import { runLanguageModel } from '../model-run.js'
import { normalizeUsage, usageOfError } from '../llm/util.js'
import { parsePlannerResponse, splitComplexityTag } from '../parse.js'
import type { ToolCallMode } from '../prompts.js'
import { renderSkillIndex } from '../skills.js'
import { addUsage, type IPlan, type IUsage, type StepComplexity } from './loop-types.js'
import {
  capNotice,
  imageRefusal,
  promptFor,
  stageCall,
  withCapHint,
  withReasoningRoom,
  type AgentContext,
} from './internal.js'
import { PlanSchema, TieredPlanSchema } from './schemas.js'
import { SPAWN_PLANNER_NOTE } from '../subagent/dynamic-shared.js'
import { ASK_USER_PLANNER_NOTE } from '../tools/ask-user-shared.js'

const toSteps = (
  raw: {
    description: string
    expectedOutcome?: string
    suggestedTools?: string[]
    complexity?: StepComplexity
  }[],
  cap: number,
): IPlan['steps'] =>
  raw
    .filter((s) => s.description && s.description.trim())
    .slice(0, Math.max(1, cap))
    .map((s, i) => ({
      id: `s${i + 1}`,
      description: s.description.trim(),
      expectedOutcome: s.expectedOutcome,
      suggestedTools: s.suggestedTools,
      // Only ever present with `config.executorTiers`: the schema and the tag are tiers-only.
      ...(s.complexity ? { complexity: s.complexity } : {}),
    }))

export interface PlanOutcome {
  plan: IPlan
  usage: IUsage
  /** Names of configured skills the planner picked (validated). */
  skills: string[]
  /**
   * Set when the planner produced NO plan at all - nothing to parse after every attempt (no
   * text, or text cut off before any of it could be read): why. Not the same as an empty plan,
   * which is the planner's decision that the message needs no tool.
   */
  failed?: string
}

/**
 * Build the initial plan. Native mode uses generateStructured(PlanSchema); prompted
 * mode salvages `{ reply, plan }` from plain text. Native failures (a weak model
 * that can't satisfy the schema) fall back to the prompted parse rather than
 * throwing, so the run degrades gracefully. An empty `steps` list signals the
 * runner to answer directly (greeting / small talk / a question that needs no tool): the answer
 * is then written by the answering stage, never taken from `thought`. A call the default output
 * cap cut off while the model reasoned is repeated once without it (`withReasoningRoom`).
 */
export const createPlan = async (
  ctx: AgentContext,
  goal: string,
  /** Extra instruction appended to the goal (used by the empty-plan retry). */
  nudge?: string,
): Promise<PlanOutcome> => {
  const state = await ctx.state()
  const effectiveGoal = nudge ? `${goal}\n\n${nudge}` : goal
  const skillIndex = ctx.skills?.length ? renderSkillIndex(ctx.skills) : undefined
  const cap = ctx.config.maxPlanSteps
  const commonFor = (mode: ToolCallMode) => {
    const parts = ctx.prompts.planner({
      goal: effectiveGoal,
      state,
      toolCatalog: ctx.toolCatalog,
      mode,
      history: ctx.history,
      ...(ctx.attachmentsNote ? { attachments: ctx.attachmentsNote } : {}),
      ...(ctx.pageContext?.() ? { pageContext: ctx.pageContext() } : {}),
      skills: skillIndex,
      searchMode: ctx.strategy === 'search',
      ...(ctx.sandbox ? { sandbox: ctx.sandbox.planner } : {}),
      ...(ctx.subagents ? { subagents: SPAWN_PLANNER_NOTE } : {}),
      ...(ctx.askUser ? { askUser: ASK_USER_PLANNER_NOTE } : {}),
      ...(ctx.tiers ? { tiers: true } : {}),
    })
    return {
      ...stageCall(ctx, 'planner', parts.system),
      ...promptFor(ctx, parts.prompt),
      temperature: ctx.config.temperature,
      abortSignal: ctx.signal,
      timeoutMs: ctx.config.chatTimeoutMs,
    }
  }
  const validSkills = (names: string[] | undefined): string[] => {
    const known = new Set((ctx.skills ?? []).map((s) => s.name))
    const picked = [...new Set(names ?? [])]
    const kept = picked.filter((n) => known.has(n))
    if (kept.length < picked.length) {
      ctx.log.warn(
        'planner picked unknown skills, dropped:',
        picked.filter((n) => !known.has(n)),
      )
    }
    return kept
  }

  // Tokens a failed structured attempt cost, added to the fallback call's.
  let wasted = normalizeUsage()
  if (ctx.plannerMode === 'native') {
    try {
      const result = await withReasoningRoom(
        ctx,
        'planner',
        'plan',
        () =>
          generateStructured(
            runLanguageModel(ctx.plannerModel, ctx.modelRun),
            ctx.tiers ? (TieredPlanSchema as unknown as typeof PlanSchema) : PlanSchema,
            commonFor('native'),
          ),
        (spent) => {
          wasted = addUsage(wasted, spent)
        },
      )
      ctx.log.debug('planner (native):', result.object)
      return {
        plan: { thought: result.object.thought, steps: toSteps(result.object.steps, cap) },
        usage: addUsage(wasted, normalizeUsage(result.usage)),
        skills: validSkills(result.object.skills),
      }
    } catch (err) {
      // An abort is a stop, not a schema failure — don't spend a fallback call.
      if (ctx.signal?.aborted) throw err
      // A refused image is not a schema problem either: say so clearly.
      const refused = imageRefusal(ctx, err, ctx.plannerModel)
      if (refused) throw refused
      // Nor is a prompt too long for the window: the fallback would fail the same way.
      const overflow = contextOverflowOf(err, ctx.plannerModel)
      if (overflow) throw overflow
      wasted = addUsage(wasted, usageOfError(err))
      // Graceful degradation: fall back to the salvage parser instead of failing. A plan the
      // output cap cut in half says so, instead of a bare "could not parse the response".
      const why = asMessage(withCapHint(ctx, 'planner', err))
      ctx.log.warn('planner: native structured output failed, salvaging:', why)
      ctx.emit({ type: 'retry', phase: 'plan', attempt: 1, error: why })
    }
  }

  // The prompted path — also the fallback after a native failure. Rendered with
  // mode 'prompted' so the model gets explicit JSON-shape instructions even
  // when the schema-constrained call just failed.
  const result = await withReasoningRoom(
    ctx,
    'planner',
    'plan',
    () => generate(runLanguageModel(ctx.plannerModel, ctx.modelRun), commonFor('prompted')),
    (spent) => {
      wasted = addUsage(wasted, spent)
    },
  ).catch((err: unknown) => {
    throw (
      imageRefusal(ctx, err, ctx.plannerModel) ?? contextOverflowOf(err, ctx.plannerModel) ?? err
    )
  })
  const parsed = parsePlannerResponse(result.text)
  // Nothing to read is not "no steps needed": the runner must not answer as if the planner had
  // decided so. A cut-off answer that still gave steps is a plan.
  const cut = result.finishReason === 'length'
  const failed =
    parsed.plan.length === 0 && (cut || !result.text.trim())
      ? (capNotice(ctx, 'planner', result.finishReason) ??
        (cut
          ? "[planner] the model's output was cut off before it wrote a plan"
          : `[planner] the model returned no text (finish reason: ${result.finishReason})`))
      : undefined
  ctx.log.debug('planner (prompted) raw:', result.text)
  ctx.log.debug('planner (prompted) parsed:', parsed)
  return {
    plan: {
      thought: parsed.reply,
      steps: toSteps(
        // With tiers, a step may open with its rating: "[high] ...".
        parsed.plan.map((description) =>
          ctx.tiers ? splitComplexityTag(description) : { description },
        ),
        cap,
      ),
    },
    usage: addUsage(wasted, normalizeUsage(result.usage)),
    skills: validSkills(parsed.skills),
    ...(failed ? { failed } : {}),
  }
}

const asMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err))
