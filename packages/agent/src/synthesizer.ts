import { streamText } from 'ai'
import { actionEffectsNote } from './action-record.ts'
import {
  observeReasoning,
  outputCapNotice,
  stageCallOptions,
  stageOutputCap,
} from './call-options.ts'
import type { IAgentInternalContext } from './internal.ts'
import { modelCallReplayed } from './journal.ts'
import { resolveLimits } from './limits.ts'
import { buildSynthesizerUserPrompt, composeSynthesizerSystem } from './prompts.ts'
import { stageModel } from './shared-limits.ts'
import { stageEmitsThoughts } from './thinking.ts'
import { ATTR, withSpan } from './tracing.ts'
import type { IConversationTurn, IPlan, IStepResult, IUsage } from './types.ts'
import { normalizeUsage, withRetry, withTimeout } from './utils.ts'

export const synthesizeAnswer = async (
  input: string,
  plan: IPlan,
  trace: IStepResult[],
  history: IConversationTurn[] | undefined,
  ctx: IAgentInternalContext,
  signal?: AbortSignal,
): Promise<string> =>
  withSpan('agent.synthesize', { [ATTR.PHASE]: 'synthesize' }, async (span) => {
    const { text, usage } = await withRetry(
      () => answerWithRoom(ctx, () => streamOnce(input, plan, trace, history, ctx, signal)),
      {
        maxRetries: ctx.config.llmMaxRetries ?? 2,
        signal,
        onRetry: (attempt, err) =>
          ctx.emit({ type: 'retry', phase: 'synthesize', attempt, error: (err as Error).message }),
      },
    )
    ctx.emit({ type: 'usage', phase: 'synthesize', usage })
    span.setAttribute(ATTR.USAGE_TOTAL_TOKENS, usage.totalTokens)
    return text
  })

// A call the default output cap cut off before a word of the answer was shown (a model that
// reasoned the whole cap away) is made once more, without the cap (call-options.ts). One that
// showed a part of the answer is not: the reader has it.
const answerWithRoom = async (
  ctx: IAgentInternalContext,
  once: () => ReturnType<typeof streamOnce>,
): Promise<{ text: string; usage: IUsage }> => {
  const first = await once()
  if (!(first.emptyCut && first.byDefaultCap)) {
    return first
  }
  const message = `${first.cut ?? "[synthesizer] the model's output was cut off"} before it wrote anything: repeating the call without the default cap (this stage is not capped for this agent from now on)`
  ctx.emit({ type: 'log', level: 'warn', message })
  ctx.emit({ type: 'retry', phase: 'synthesize', attempt: 1, error: message })
  ctx.emit({ type: 'usage', phase: 'synthesize', usage: first.usage })
  return once()
}

const streamOnce = async (
  input: string,
  plan: IPlan,
  trace: IStepResult[],
  history: IConversationTurn[] | undefined,
  ctx: IAgentInternalContext,
  signal?: AbortSignal,
): Promise<{
  text: string
  usage: IUsage
  // The notice of a call its cap cut off.
  cut: string | undefined
  // Cut off with not a word of the answer.
  emptyCut: boolean
  byDefaultCap: boolean
}> => {
  const cap = stageOutputCap(ctx.config, 'synthesizer')
  const call = stageCallOptions(
    ctx.config,
    'synthesizer',
    composeSynthesizerSystem({
      domain: ctx.config.systemPrompt,
      skills: ctx.skills,
      activeSkills: ctx.run?.activeSkills,
      ...(ctx.sandbox ? { sandbox: ctx.sandbox } : {}),
    }),
  )
  const view = ctx.run
    ? { summary: ctx.run.traceSummary, upTo: ctx.run.traceSummaryUpTo }
    : undefined
  const emitThoughts = stageEmitsThoughts(ctx.config, 'synthesizer')
  const result = streamText({
    model: stageModel(ctx, 'synthesizer', ctx.synthesizerModel),
    ...call,
    prompt: buildSynthesizerUserPrompt(
      input,
      plan,
      trace,
      history,
      view,
      ctx.run?.userUpdates.map((u) => u.text),
      ctx.run?.pageContext,
      // What the run changed, from its own calls: an answer never claims what no call did.
      actionEffectsNote(trace.flatMap((s) => s.toolCalls)),
      ctx.updatesShared,
    ),
    abortSignal: withTimeout(signal, ctx.config.llmTimeoutMs ?? 0),
  })

  let reasoned = false
  for await (const part of result.fullStream) {
    if (part.type === 'text-delta') {
      if (part.text) {
        ctx.emit({ type: 'final.text-delta', delta: part.text })
      }
    } else if (part.type === 'reasoning-delta') {
      if (part.text) {
        reasoned = true
        if (emitThoughts) {
          ctx.emit({ type: 'final.reasoning-delta', delta: part.text })
        }
      }
    } else if (part.type === 'error') {
      const error = part.error
      throw error instanceof Error ? error : new Error(String(error))
    }
  }

  const [text, rawUsage, finishReason] = await Promise.all([
    result.text,
    result.usage,
    result.finishReason,
  ])
  const cut = outputCapNotice(ctx.config, 'synthesizer', finishReason)
  if (cut) {
    ctx.emit({ type: 'log', level: 'warn', message: cut })
  }
  const emptyCut = text.trim() === '' && finishReason === 'length'
  // A model seen to reason here has no default cap from the next answer on (call-options.ts).
  observeReasoning(
    ctx.config,
    'synthesizer',
    finishReason,
    normalizeUsage(rawUsage).reasoningTokens,
    reasoned || emptyCut,
  )
  return {
    text,
    usage: normalizeUsage(rawUsage),
    cut,
    emptyCut,
    // As in the executor: a replayed call (persistence.journal) is judged as it was when made.
    byDefaultCap:
      (cap.derived && cap.tokens !== undefined) ||
      (modelCallReplayed() && resolveLimits(ctx.config).perCall?.synthesizer === undefined),
  }
}
