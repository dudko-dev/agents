import { isDeepStrictEqual } from 'node:util'
import {
  stepCountIs,
  streamText,
  type LanguageModel,
  type ModelMessage,
  type StopCondition,
  type ToolSet,
} from 'ai'
import { resolvePromptCaching, withRollingBreakpoint } from './caching.ts'
import { resolveCompaction } from './compaction.ts'
import { createToolResultClearer } from './context-editing.ts'
import { createSignedThinkingGuard, isManualThinking } from './preserved-thinking.ts'
import {
  observeReasoning,
  outputCapNotice,
  stageCallOptions,
  stageOutputCap,
} from './call-options.ts'
import type { IAgentInternalContext } from './internal.ts'
import { isPendingToolOutput, journalRoundEnd, modelCallReplayed } from './journal.ts'
import { generatedPicturesOf } from './media.ts'
import {
  closeGeneratedPictures,
  GENERATE_IMAGE_TOOL,
  hideShownPictures,
  readsPicturesByName,
  showWaitingPictures,
  viewsGeneratedPictures,
} from './media-shared.ts'
import { hasTokenLimits, limitsStopCondition, resolveLimits, sumStepUsage } from './limits.ts'
import { effectiveToolStrategy } from './planner.ts'
import { WEB_FETCH_TOOL } from './web-fetch.ts'
import {
  buildDirectStepPrompt,
  buildExecutorUserPrompt,
  composeExecutorSystem,
  renderUserMessages,
} from './prompts.ts'
import { stageModel } from './shared-limits.ts'
import { stageEmitsThoughts } from './thinking.ts'
import type { IAttemptOutcome, IEarlierAttempt } from './tiers.ts'
import { MAX_CARRIED_DISCOVERED_TOOLS } from './tool-search.ts'
import { ATTR, withSpan } from './tracing.ts'
import type { IConversationTurn, IPlan, IPlanStep, IStepResult, IUsage } from './types.ts'
import { emptyUsage, normalizeUsage, withRetry } from './utils.ts'
import { deadlineSignal } from './wait-clock.ts'

// The host + MCP tools a step may use under 'all' / 'plan-narrowed' (the
// 'search' strategy builds its active set per LLM step instead; built-in
// tools are added on top by the executor).
export const buildActiveToolSet = (ctx: IAgentInternalContext, step: IPlanStep): ToolSet => {
  if (effectiveToolStrategy(ctx) !== 'plan-narrowed') {
    return ctx.tools
  }
  const allowed = new Set(step.suggestedTools ?? [])
  if (allowed.size === 0) {
    // Recovery path: planner originally suggested tools but every name was
    // unknown (see planner.ts). Falling back to the full toolset gives the
    // executor a chance to succeed instead of stalling with zero tools.
    if (step.requiresTools) {
      return ctx.tools
    }
    return {}
  }
  const filtered: ToolSet = {}
  for (const name of allowed) {
    const tool = ctx.tools[name]
    if (tool) {
      filtered[name] = tool
    }
  }
  return filtered
}

const BLOCKER_SENTINEL = '[BLOCKER]'

// Splits the executor's raw reply into a clean summary + a structural blocked
// flag. The sentinel is removed from the surfaced summary so it does not
// pollute downstream prompts (planner/replanner/synthesizer); the boolean
// drives runner.ts's decision to invoke the replanner. Language-agnostic by
// construction - works regardless of which language the executor wrote in.
export const splitBlockerSentinel = (raw: string): { summary: string; blocked: boolean } => {
  if (!raw.includes(BLOCKER_SENTINEL)) {
    return { summary: raw, blocked: false }
  }
  // Strip every occurrence: the executor occasionally emits the sentinel
  // twice (e.g. once mid-narrative and once at the end as required) and
  // leaving stray copies in the summary leaks into downstream prompts.
  const cleaned = raw.split(BLOCKER_SENTINEL).join('').trim()
  return { summary: cleaned, blocked: true }
}

const SUMMARY_MAX_CHARS = 4000

const truncateForTrace = (s: string): string =>
  s.length > SUMMARY_MAX_CHARS
    ? `${s.slice(0, SUMMARY_MAX_CHARS)}... [truncated, ${s.length - SUMMARY_MAX_CHARS} chars]`
    : s

interface RunOnceOutcome {
  summary: string
  toolCalls: IStepResult['toolCalls']
  usage: IUsage
  blocked: boolean
  empty: boolean
  cut: boolean
  stopped: boolean
}

// One attempt at a step on a given model (config.executorTiers / escalation). Without it the
// step runs on ctx.executorModel, exactly as before tiers existed.
export interface IStepAttempt {
  model?: LanguageModel
  // The attempts weaker tiers already made at this step: shown to the model so it continues.
  earlier?: IEarlierAttempt[]
  // Every tool call the attempt makes is also pushed here as it completes, so a caller still has
  // them when the attempt THROWS (the calls happened either way).
  // A transient error retries the attempt: the calls of the failed ones stay in it too.
  calls?: IStepResult['toolCalls']
}

export const executeStep = async (
  input: string,
  plan: IPlan,
  step: IPlanStep,
  trace: IStepResult[],
  history: IConversationTurn[] | undefined,
  ctx: IAgentInternalContext,
  signal?: AbortSignal,
): Promise<IStepResult> =>
  (await executeStepAttempt(input, plan, step, trace, history, ctx, signal)).result

// executeStep, plus what escalation needs to know about how the attempt ended.
// Added to the summary of a step whose output the per-call cap cut off (finishReason 'length').
// The same words in the browser sibling (`CUT_STEP_NOTE` in its `agent/executor.ts`).
export const CUT_STEP_NOTE =
  "[cut off: this step's output reached the output limit before it finished. A tool call it was writing (a file's content, say) may not have run - check what is really there, and write long content in several smaller calls.]"

export const executeStepAttempt = async (
  input: string,
  plan: IPlan,
  step: IPlanStep,
  trace: IStepResult[],
  history: IConversationTurn[] | undefined,
  ctx: IAgentInternalContext,
  signal?: AbortSignal,
  attempt: IStepAttempt = {},
): Promise<{ result: IStepResult; outcome: IAttemptOutcome }> =>
  withSpan(
    'agent.execute_step',
    {
      [ATTR.PHASE]: 'execute',
      [ATTR.STEP_ID]: step.id,
    },
    async (span) => {
      const startedAt = Date.now()
      const writes = ctx.run?.stepWrites
      // Every call of this step on this model, the retried attempts' included: all happened.
      const made = attempt.calls ?? []
      const from = made.length
      let told = from
      const retried: IEarlierAttempt[] = []
      const outcome = await withRetry(
        () =>
          runOnce(input, plan, step, trace, history, ctx, signal, {
            ...attempt,
            calls: made,
            ...(retried.length ? { earlier: [...(attempt.earlier ?? []), ...retried] } : {}),
          }),
        {
          maxRetries: ctx.config.llmMaxRetries ?? 2,
          signal,
          onRetry: (n, err) => {
            // The next attempt CONTINUES the step: it is told what this one did, and the tool
            // wrapper does not make its writes again (state.stepWrites). An attempt that did
            // nothing is simply asked again, in the same words.
            const calls = made.slice(told)
            const unfinished = [...(writes?.open ?? [])]
            told = made.length
            if (calls.length || unfinished.length) {
              retried.push({
                reason: 'error',
                summary: (err as Error).message,
                toolCalls: calls,
                unfinished,
              })
            }
            if (writes) {
              writes.attempt++
            }
            ctx.emit({ type: 'retry', phase: 'execute', attempt: n, error: (err as Error).message })
          },
        },
      )
      const toolCalls = made.slice(from)
      // Emit usage exactly once per executeStep, with the usage of the *successful*
      // attempt. Doing this inside withRetry would over-count when retries fire.
      ctx.emit({ type: 'usage', phase: 'execute', usage: outcome.usage })
      span.setAttribute(ATTR.USAGE_TOTAL_TOKENS, outcome.usage.totalTokens)
      span.setAttribute(ATTR.STEP_BLOCKED, outcome.blocked)
      span.setAttribute(ATTR.TOOL_COUNT, toolCalls.length)
      return {
        result: {
          step,
          summary: outcome.cut ? `${outcome.summary}\n${CUT_STEP_NOTE}` : outcome.summary,
          toolCalls,
          durationMs: Date.now() - startedAt,
          // A step the cap cut off did not finish, whatever its text says: blocked, so the
          // replanner runs and is told why - a lost tool call must never read as a success.
          blocked: outcome.blocked || outcome.cut,
        },
        outcome: {
          toolCalls,
          blocked: outcome.blocked,
          empty: outcome.empty,
          cut: outcome.cut,
          stopped: outcome.stopped,
        },
      }
    },
  )

// Tools for one executor call: what the strategy exposes + the built-ins.
// In 'search' mode the full catalogue is passed and `prepareStep` narrows
// each LLM step to the active set (find_tools grows it mid-call).
export const buildExecutorTools = (
  ctx: IAgentInternalContext,
  step: IPlanStep,
): { tools: ToolSet; activeTools?: string[]; active?: Set<string> } => {
  const strategy = effectiveToolStrategy(ctx)
  const builtins = ctx.builtinTools ?? {}
  if (strategy === 'search') {
    const tools: ToolSet = { ...ctx.tools, ...builtins, ...(ctx.findTools ?? {}) }
    const active = new Set<string>([...Object.keys(builtins), ...Object.keys(ctx.findTools ?? {})])
    for (const name of [...(step.suggestedTools ?? []), ...(ctx.learning?.tools ?? [])]) {
      if (ctx.tools[name]) {
        active.add(name)
      }
    }
    for (const name of (ctx.run?.discovered ?? []).slice(-MAX_CARRIED_DISCOVERED_TOOLS)) {
      if (ctx.tools[name]) {
        active.add(name)
      }
    }
    return { tools, active }
  }
  const narrowed = buildActiveToolSet(ctx, step)
  // The notebook's tools are not the plan's to hand out: a narrowed step still gets them.
  const base: ToolSet =
    strategy === 'plan-narrowed' && ctx.learning?.tools.length
      ? {
          ...narrowed,
          ...Object.fromEntries(
            ctx.learning.tools.filter((n) => ctx.tools[n]).map((n) => [n, ctx.tools[n]]),
          ),
        }
      : narrowed
  const tools: ToolSet = Object.keys(builtins).length ? { ...base, ...builtins } : base
  // Defence-in-depth: explicitly tell the SDK which tools are callable in
  // this step. Only worth it in narrowed mode; in 'all' mode it's just a
  // copy of every key, equivalent to omitting the field.
  return strategy === 'plan-narrowed' ? { tools, activeTools: Object.keys(tools) } : { tools }
}

// A call's input as events and the trace show it (`config.inputSanitizer`).
export const sanitizeForEvent = async (
  ctx: IAgentInternalContext,
  toolName: string,
  raw: unknown,
): Promise<unknown> => {
  const fn = ctx.config.inputSanitizer
  if (!fn) {
    return raw
  }
  try {
    return await fn(toolName, raw)
  } catch (err) {
    // Mirror the mcp.ts policy: a buggy sanitizer must not leak the raw
    // input through the event channel. We log once and keep the run going
    // with a placeholder; the executor will get a deterministic error from
    // the MCP wrapper (which also runs the sanitizer and bails to the
    // same placeholder).
    ctx.emit({
      type: 'log',
      level: 'warn',
      message: `[executor] inputSanitizer threw for ${toolName} - ${(err as Error).message}; event input redacted`,
    })
    return '[input redacted: sanitizer failed]'
  }
}

// To compare with. A value that cannot be copied (a schema may make a URL or a function of an
// argument) is equal to nothing: the run goes on, and the event says that its input may differ.
const copyOf = (input: unknown): unknown => {
  try {
    return structuredClone(input)
  } catch {
    return Symbol('no copy')
  }
}

const runOnce = async (
  input: string,
  plan: IPlan,
  step: IPlanStep,
  trace: IStepResult[],
  history: IConversationTurn[] | undefined,
  ctx: IAgentInternalContext,
  signal?: AbortSignal,
  attempt: IStepAttempt = {},
): Promise<RunOnceOutcome> => {
  const toolCalls: IStepResult['toolCalls'] = []
  const record = (call: IStepResult['toolCalls'][number]): void => {
    toolCalls.push(call)
    attempt.calls?.push(call)
  }
  const toolInputs = new Map<string, { name: string; input: unknown }>()
  const earlier =
    attempt.earlier &&
    (await Promise.all(
      attempt.earlier.map(async (a) => ({
        ...a,
        unfinished: await Promise.all(
          (a.unfinished ?? []).map(async (c) => ({
            name: c.name,
            input: await sanitizeForEvent(ctx, c.name, c.input),
          })),
        ),
      })),
    ))

  const { tools, activeTools, active } = buildExecutorTools(ctx, step)
  const run = ctx.run
  if (run) {
    run.stepActive = active
  }

  // Stop conditions: the per-step LLM-step cap, plus the run-level token /
  // tool-call budgets so a runaway tool loop stops at the next step boundary
  // instead of at the end of the step.
  let stoppedBy: 'tokens' | 'tool-calls' | undefined
  const stopWhen: StopCondition<ToolSet>[] = [stepCountIs(ctx.config.maxStepsPerTask)]
  const limits = resolveLimits(ctx.config)
  if (run && hasTokenLimits(limits)) {
    stopWhen.push(
      limitsStopCondition(
        () => run.usage,
        limits,
        () => {
          stoppedBy = 'tokens'
        },
      ),
    )
  }
  const shared = run?.sharedBudget
  if (run && shared) {
    stopWhen.push(({ steps }) => {
      if (shared.breach(run, sumStepUsage(steps))) {
        stoppedBy = 'tokens'
        return true
      }
      return false
    })
  }
  const maxToolCalls = ctx.config.maxToolCalls
  if (run && typeof maxToolCalls === 'number' && maxToolCalls > 0) {
    stopWhen.push(() => {
      if (run.toolCalls >= maxToolCalls) {
        stoppedBy ??= 'tool-calls'
        return true
      }
      return false
    })
  }

  const system = composeExecutorSystem({
    domain: ctx.config.systemPrompt,
    skills: ctx.skills,
    activeSkills: run?.activeSkills,
    searchMode: Boolean(active),
    toolCount: ctx.toolCatalog.length,
    ...(ctx.learning?.nudge ? { learning: { fetch: Boolean(ctx.tools[WEB_FETCH_TOOL]) } } : {}),
    ...(ctx.sandbox ? { sandbox: ctx.sandbox } : {}),
    ...(ctx.subagents ? { subagents: ctx.subagents } : {}),
    ...(ctx.askUser ? { askUser: true as const } : {}),
    ...(ctx.mcpInstructions ? { mcpInstructions: ctx.mcpInstructions } : {}),
  })
  // Built when a call is made: one the default cap cut off is made again without it.
  const stageOptions = () => stageCallOptions(ctx.config, 'executor', system)
  const emitThoughts = stageEmitsThoughts(ctx.config, 'executor')
  const view = run ? { summary: run.traceSummary, upTo: run.traceSummaryUpTo } : undefined

  // Before every round: re-read the search-mode active set (find_tools grows
  // it), clear stale tool results past the threshold, and roll the cache
  // breakpoint to the newest message.
  const caching = resolvePromptCaching(ctx.config.promptCaching)
  const compaction = resolveCompaction(ctx.config.compaction)
  // Anthropic's manual thinking: the turn being continued must start with its thinking block, so
  // the step's history stays append-only - no stubs, no picture taken out, the tools as they were
  // at its start (preserved-thinking.ts).
  const appendOnly = isManualThinking(stageOptions().providerOptions)
  const clear =
    compaction.clearToolResultsAfterTokens > 0 && !appendOnly
      ? createToolResultClearer(
          {
            triggerTokens: compaction.clearToolResultsAfterTokens,
            keep: compaction.keepToolResults,
          },
          (info) => {
            ctx.emit({
              type: 'log',
              level: 'info',
              message: `[executor] cleared ${info.cleared} stale tool result(s) from the step's context`,
            })
            ctx.emit({
              type: 'context.compacted',
              scope: 'tool-results',
              beforeTokens: info.beforeTokens,
              afterTokens: info.afterTokens,
            })
          },
        )
      : undefined
  // media.viewGenerated: the pictures generate_image makes in this step are shown to its model
  // once, when it reads pictures (and its adapter carries them in a tool result).
  const stepModel = attempt.model ?? ctx.executorModel
  const pictures =
    run && ctx.media?.pictures && tools[GENERATE_IMAGE_TOOL] ? generatedPicturesOf(run) : undefined
  if (pictures) {
    closeGeneratedPictures(pictures)
    pictures.open = viewsGeneratedPictures(
      stepModel,
      ctx.media?.pictures?.setting,
      readsPicturesByName(stepModel),
    )
  }
  const viewing = Boolean(pictures?.open)
  const editMessages = caching.enabled || Boolean(clear) || viewing
  const steered = ctx.takeRoundUpdates
  // Whatever edits the step's history keeps the provider's signed thinking valid (or drops it):
  // an edit before a signed block makes Anthropic refuse the whole request (preserved-thinking.ts).
  let frozenActive: string[] | undefined
  const guard =
    active || clear || viewing
      ? createSignedThinkingGuard<ModelMessage>((info) =>
          ctx.emit({
            type: 'log',
            level: 'info',
            message: `[executor] dropped the signed thinking of ${info.messages} earlier message(s): the step's history was edited before them`,
          }),
        )
      : undefined

  // The step's time limit, on the run's clock: it does not run while a tool call of the step
  // waits for a person (a tool approval, an MCP elicitation) - see wait-clock.ts.
  const deadline = deadlineSignal(run?.clock, signal, ctx.config.llmTimeoutMs ?? 0)
  // One call of the step's tool loop.
  const once = async () => {
    const cap = stageOutputCap(ctx.config, 'executor')
    const options = stageOptions()
    let reasoned = false
    let called = false
    const result = streamText({
      model: stageModel(ctx, 'executor', stepModel),
      tools,
      ...(activeTools ? { activeTools } : {}),
      ...(active || editMessages || steered
        ? {
            prepareStep: ({
              messages,
              stepNumber,
            }: {
              messages: ModelMessage[]
              stepNumber: number
            }) => {
              // What the user said since the last round goes in as a user turn after the tool
              // results (providers fold it into the same turn as the results). A messages
              // override carries forward to the later rounds, so it is added once.
              const said = steered && stepNumber > 0 ? steered() : []
              const base: ModelMessage[] = said.length
                ? [
                    ...messages,
                    { role: 'user', content: renderUserMessages(said, ctx.updatesShared) },
                  ]
                : messages
              // A picture shown before is out of the request before its size is judged; one that
              // waits goes in last.
              const seen = pictures && !appendOnly ? hideShownPictures(base, pictures) : base
              const cleared = clear ? clear(seen) : seen
              const shown = pictures ? showWaitingPictures(cleared, pictures) : cleared
              const activeNow = active
                ? appendOnly
                  ? (frozenActive ??= [...active].filter((name) => name in tools))
                  : [...active].filter((name) => name in tools)
                : undefined
              const guarded = guard
                ? guard(shown, activeNow ?? activeTools ?? Object.keys(tools))
                : shown
              const next = withRollingBreakpoint(guarded, caching)
              return {
                ...(activeNow ? { activeTools: activeNow } : {}),
                ...(editMessages || said.length || guarded !== messages ? { messages: next } : {}),
              }
            },
          }
        : {}),
      stopWhen,
      ...options,
      prompt: step.direct
        ? buildDirectStepPrompt(
            input,
            trace,
            history,
            view,
            run?.userUpdates.map((u) => u.text),
            earlier,
            run?.pageContext,
            ctx.updatesShared,
          )
        : buildExecutorUserPrompt(
            input,
            plan,
            step,
            trace,
            history,
            view,
            run?.userUpdates.map((u) => u.text),
            earlier,
            run?.pageContext,
            ctx.updatesShared,
          ),
      abortSignal: deadline.signal ?? new AbortController().signal,
    })

    for await (const part of result.fullStream) {
      switch (part.type) {
        case 'text-delta':
          if (part.text) {
            ctx.emit({ type: 'step.text-delta', step, delta: part.text })
          }
          break
        case 'reasoning-delta':
          if (part.text) {
            reasoned = true
            if (emitThoughts) {
              ctx.emit({ type: 'step.reasoning-delta', step, delta: part.text })
            }
          }
          break
        case 'tool-call': {
          called = true
          // A copy: a sanitizer may write into what it is given.
          const given = ctx.config.inputSanitizer && copyOf(part.input)
          const sanitizedInput = await sanitizeForEvent(ctx, part.toolName, part.input)
          const inputChanged =
            ctx.config.inputSanitizer && !isDeepStrictEqual(given, sanitizedInput)
          toolInputs.set(part.toolCallId, { name: part.toolName, input: sanitizedInput })
          ctx.emit({
            type: 'step.tool-call',
            step,
            name: part.toolName,
            input: sanitizedInput,
            ...(part.toolCallId ? { callId: part.toolCallId } : {}),
            ...(inputChanged ? { inputChanged } : {}),
          })
          break
        }
        case 'tool-result': {
          // A streaming tool's intermediate values; only the final one counts. A call whose
          // result comes from outside (persistence.journal) has none yet: the run parks.
          if ((part as { preliminary?: boolean }).preliminary || isPendingToolOutput(part.output)) {
            break
          }
          const known = toolInputs.get(part.toolCallId)
          // Fallback path is defensive (tool-result before tool-call should
          // not happen). Sanitize the raw fallback input so an out-of-order
          // event still doesn't leak secrets.
          const recordedInput =
            known?.input ?? (await sanitizeForEvent(ctx, part.toolName, part.input))
          record({
            name: part.toolName,
            input: recordedInput,
            output: part.output,
            ok: true,
          })
          ctx.emit({
            type: 'step.tool-result',
            step,
            name: part.toolName,
            output: part.output,
            ok: true,
            ...(part.toolCallId ? { callId: part.toolCallId } : {}),
          })
          toolInputs.delete(part.toolCallId)
          break
        }
        case 'tool-error': {
          const known = toolInputs.get(part.toolCallId)
          const recordedInput =
            known?.input ?? (await sanitizeForEvent(ctx, part.toolName, part.input))
          record({
            name: part.toolName,
            input: recordedInput,
            output: part.error,
            ok: false,
          })
          ctx.emit({
            type: 'step.tool-result',
            step,
            name: part.toolName,
            output: part.error,
            ok: false,
            ...(part.toolCallId ? { callId: part.toolCallId } : {}),
          })
          toolInputs.delete(part.toolCallId)
          break
        }
        case 'error': {
          const error = part.error
          throw error instanceof Error ? error : new Error(String(error))
        }
      }
    }

    const [text, usage, finishReason] = await Promise.all([
      result.text,
      result.usage,
      result.finishReason,
    ])
    const replayed = modelCallReplayed()
    // persistence.journal: a call of the last round is pending - the run parks here.
    journalRoundEnd()
    const cut = outputCapNotice(ctx.config, 'executor', finishReason)
    if (cut) {
      ctx.emit({ type: 'log', level: 'warn', message: cut })
    }
    // A model seen to reason here (one that thinks by default) has no default cap from the next
    // call on: the rule of a stage that thinks. `silent`: not a word and no tool call.
    const silent = text.trim() === '' && !called && toolCalls.length === 0
    const emptyCut = silent && finishReason === 'length'
    observeReasoning(
      ctx.config,
      'executor',
      finishReason,
      usage ? normalizeUsage(usage).reasoningTokens : undefined,
      reasoned || emptyCut,
    )
    return {
      text,
      usage,
      finishReason,
      cut,
      emptyCut,
      // A replayed call is judged as it was when made: this agent may have learnt since that
      // the stage thinks, and the call made again is in the journal too.
      byDefaultCap:
        (cap.derived && cap.tokens !== undefined) ||
        (replayed && resolveLimits(ctx.config).perCall?.executor === undefined),
    }
  }

  try {
    let last = await once()
    // A step whose tools may have run is not repeated. One the DEFAULT cap cut off before it
    // wrote a word or called a tool did nothing: it is made once more, without the cap.
    if (last.emptyCut && last.byDefaultCap) {
      const message = `${last.cut ?? "[executor] the model's output was cut off"} before it wrote anything: repeating the step without the default cap (this stage is not capped for this agent from now on)`
      ctx.emit({ type: 'log', level: 'warn', message })
      ctx.emit({ type: 'retry', phase: 'execute', attempt: 1, error: message })
      if (last.usage) {
        ctx.emit({ type: 'usage', phase: 'execute', usage: normalizeUsage(last.usage) })
      }
      last = await once()
    }
    const { text, usage, finishReason } = last
    const { summary: cleaned, blocked } = splitBlockerSentinel(text.trim())
    const summary =
      cleaned.length > 0
        ? // A direct step's reply is the answer the user reads (planning: false): kept whole.
          step.direct
          ? cleaned
          : truncateForTrace(cleaned)
        : stoppedBy
          ? `Stopped early: the run's ${stoppedBy === 'tokens' ? 'token' : 'tool-call'} budget was reached after ${toolCalls.length} tool call(s).`
          : toolCalls.length > 0
            ? `Executed ${toolCalls.length} tool call(s) without producing a final message; consider raising maxStepsPerTask.`
            : 'Step produced no output.'

    return {
      summary,
      toolCalls,
      blocked,
      usage: usage ? normalizeUsage(usage) : emptyUsage(),
      empty: cleaned.length === 0,
      cut: finishReason === 'length',
      stopped: stoppedBy !== undefined,
    }
  } finally {
    deadline.done()
    // Nothing this step made waits for another step: its prompt is built anew, from the trace.
    if (pictures) {
      closeGeneratedPictures(pictures)
    }
  }
}
