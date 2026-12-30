import { contextOverflowOf } from '../context-window.js'
import { stream } from '../llm/generate.js'
import { runLanguageModel } from '../model-run.js'
import { normalizeUsage } from '../llm/util.js'
import { looksLikeJson, parsePlainText } from '../parse.js'
import { renderActiveSkills } from '../skills.js'
import type { PromptParts } from '../prompts.js'
import { addUsage, type IUsage } from './loop-types.js'
import {
  capNotice,
  cutWhileReasoning,
  imageRefusal,
  promptFor,
  stageCall,
  type AgentContext,
} from './internal.js'

/** How an answer is written. */
export interface SynthesizeOptions {
  /**
   * The plan was empty: no tool ran, and this call writes the whole answer to the user's message
   * (from the conversation, the state, the attachments and general knowledge).
   */
  direct?: boolean
  /** What the run changed, when the answer must not claim more (`SynthesizerPromptContext.effects`). */
  effects?: string
}

export interface SynthesizedAnswer {
  /** The answer; '' when the model wrote nothing usable (see `empty`). */
  text: string
  usage: IUsage
  /** Why there is no text, when there is none: the cap that cut the call off, or the finish reason. */
  empty?: string
}

/**
 * Write the final natural-language answer of the run, streaming it as
 * `final.text-delta` events (and thoughts as `final.reasoning-delta`). Plain
 * text only (parsePlainText strips any stray JSON; deltas are suppressed
 * entirely when the model drifts into JSON, so raw structure never reaches a
 * UI). With `direct` it is the answering path of an empty plan. A call the default output cap
 * cut off while the model reasoned, before any of the answer was shown, is made once more
 * without the cap. A model that returns nothing usable gives `text: ''` and the reason in
 * `empty` - never a stock sentence.
 */
export const synthesizeAnswer = async (
  ctx: AgentContext,
  goal: string,
  done: string[],
  /** Excerpts of what the tools returned — the data the answer is made of. */
  findings: string[] = [],
  options: SynthesizeOptions = {},
): Promise<SynthesizedAnswer> => {
  const state = await ctx.state()
  const active = ctx.activeSkills?.() ?? []
  const parts = ctx.prompts.synthesizer({
    goal,
    state,
    done,
    findings,
    activeSkills: active.length ? renderActiveSkills(active) : undefined,
    updates: ctx.userUpdates?.(),
    ...(ctx.updatesShared ? { updatesShared: true } : {}),
    ...(ctx.pageContext?.() ? { pageContext: ctx.pageContext() } : {}),
    ...(ctx.sandbox ? { sandbox: ctx.sandbox.synthesizer } : {}),
    ...(ctx.attachmentsNote ? { attachments: ctx.attachmentsNote } : {}),
    ...(options.direct ? { direct: true as const, history: ctx.history } : {}),
    ...(options.effects ? { effects: options.effects } : {}),
  })
  const first = await streamAnswer(ctx, parts)
  let last = first
  let usage = first.usage
  // Nothing of the answer was shown yet, so the call can be repeated cleanly.
  if (
    cutWhileReasoning(
      ctx,
      'synthesizer',
      first.finishReason,
      first.usage,
      first.reasoned || !first.shown,
    ) &&
    !first.shown
  ) {
    const message = `${first.cut ?? "[synthesizer] the model's output was cut off"} - the model spent ${first.usage.reasoningTokens ?? 0} of them reasoning: repeating the call without the default cap`
    ctx.log.warn(message)
    ctx.emit({ type: 'retry', phase: 'synthesize', attempt: 1, error: message })
    last = await streamAnswer(ctx, parts)
    usage = addUsage(usage, last.usage)
  } else if (first.cut) {
    // An answer the output cap cut off just stops mid-sentence: say why.
    ctx.log.warn(first.cut)
  }
  const text = parsePlainText(last.text)
  return {
    text,
    usage,
    ...(text
      ? {}
      : {
          empty:
            last.cut ??
            `[synthesizer] the model returned no text (finish reason: ${last.finishReason ?? 'unknown'})`,
        }),
  }
}

const streamAnswer = async (
  ctx: AgentContext,
  parts: PromptParts,
): Promise<{
  text: string
  usage: IUsage
  finishReason: string | undefined
  /** The cap notice, read before the stage can be marked as one that reasons. */
  cut: string | undefined
  /** Whether any `final.text-delta` went out. */
  shown: boolean
  reasoned: boolean
}> => {
  const result = stream(runLanguageModel(ctx.synthesizerModel, ctx.modelRun), {
    ...stageCall(ctx, 'synthesizer', parts.system),
    ...promptFor(ctx, parts.prompt),
    temperature: ctx.config.temperature,
    abortSignal: ctx.signal,
    timeoutMs: ctx.config.chatTimeoutMs,
  })

  let text = ''
  let shown = false
  let reasoned = false
  const show = (delta: string): void => {
    shown = true
    ctx.emit({ type: 'final.text-delta', delta })
  }
  let verdict: 'unknown' | 'emit' | 'suppress' = 'unknown'
  for await (const part of result.fullStream) {
    if (part.type === 'reasoning-delta') {
      if (part.text) {
        reasoned = true
        ctx.emit({ type: 'final.reasoning-delta', delta: part.text })
      }
      continue
    }
    if (part.type === 'error') {
      const err = part.error instanceof Error ? part.error : new Error(String(part.error))
      throw (
        imageRefusal(ctx, err, ctx.synthesizerModel) ??
        contextOverflowOf(err, ctx.synthesizerModel) ??
        err
      )
    }
    if (part.type !== 'text-delta') continue
    const delta = part.text
    text += delta
    if (verdict === 'unknown') {
      const lead = text.trimStart()
      if (!lead) continue
      // Inline <think> blocks (local reasoning models) are not part of the answer.
      // A block with no end yet is held back - and never shown, when it never ends.
      const close = /<\/think(?:ing)?>/i.exec(text)
      if (/^<think(?:ing)?>/i.test(lead) && !close) continue
      const visible = close ? text.slice(close.index + close[0].length).trimStart() : text
      // Only the end of the thoughts came yet: wait for the answer itself.
      if (!visible) continue
      verdict = looksLikeJson(visible) ? 'suppress' : 'emit'
      if (verdict === 'emit') show(visible)
    } else if (verdict === 'emit') {
      show(delta)
    }
  }

  const [usage, finishReason] = await Promise.all([result.usage, result.finishReason])
  return {
    text,
    usage: normalizeUsage(usage),
    finishReason,
    cut: capNotice(ctx, 'synthesizer', finishReason),
    shown,
    reasoned,
  }
}
