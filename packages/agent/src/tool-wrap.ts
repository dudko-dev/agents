import type { Tool, ToolExecutionOptions, ToolSet } from 'ai'
import {
  approvalSummaryOf,
  callConsentSourceOf,
  preflightOf,
  isCodeExecutionTool,
  isReadOnlyTool,
  withCallConsent,
  type IApprovalController,
} from './approval.ts'
import { defaultModelOutput, withToolOutputLimit } from './compaction.ts'
import { runContext } from './context.ts'
import type { IRunState } from './internal.ts'
import {
  beginJournalToolCall,
  DeferRefusedError,
  isDeferredResult,
  isJournalRerun,
  journalModelOutput,
  runJournaledToolCall,
  type IJournalToolHooks,
} from './journal.ts'
import { siteConsentOf, type SiteConsent, type SiteVerdict } from './site-consent.ts'
import { personTurn, readForeign } from './person-turn.ts'
import { type ToolUndo, type ToolUndoCall, undoCheckOf } from './task-undo-shared.ts'
import { beginWrite, recordWrite, replayOutput, replayedWrite, toolCallKey } from './tiers.ts'
import type { ISiteCallOptions } from './web-fetch.ts'

export interface IToolWrapDeps {
  approval: IApprovalController
  // Cap on tool calls per run (built-ins do not count).
  maxToolCalls?: number
  // Model-visible output cap per result (0 = unlimited).
  maxToolOutputChars: number
  // The input as a request shows it (inputSanitizer; idempotent): for a parked item.
  sanitize?: (name: string, input: unknown) => Promise<unknown>
}

/** Where a tool marked with `withUndo` records its changes; undefined when nothing is kept. */
export const toolUndoOf = (options: unknown): ToolUndo | undefined =>
  (options as { taskUndo?: ToolUndo } | undefined)?.taskUndo

const WRAPPED = Symbol.for('@dudko.dev/agent:wrapped-tool')

export class ToolBudgetError extends Error {
  constructor(cap: number) {
    super(
      `tool-call budget exhausted (maxToolCalls=${cap}). Do not call more tools; finish the step with what you have.`,
    )
    this.name = 'ToolBudgetError'
  }

  toJSON(): string {
    return this.message
  }
}

// One call against a run's tool budget. A helper the model started (config.subagents.dynamic)
// has its own cap - its share of its parent's - and its calls ALSO count on the parent, all the
// way up: a helper cannot make a call its parent has no budget left for.
const reserveOn = (state: IRunState, cap: number | undefined): (() => void) => {
  const own = state.spawn?.parent ? state.spawn.config?.maxToolCalls : cap
  if (typeof own === 'number' && own > 0 && state.toolCalls >= own) {
    throw new ToolBudgetError(own)
  }
  const parent = state.spawn?.parent
  const releaseParent = parent ? reserveOn(parent, cap) : undefined
  state.toolCalls++
  if (parent && state.spawn) {
    state.spawn.toolCalls = state.toolCalls
  }
  return () => {
    state.toolCalls--
    if (parent && state.spawn) {
      state.spawn.toolCalls = state.toolCalls
    }
    releaseParent?.()
  }
}

// Reserve one call of the run's tool budget; returns a release for a call
// that ends up not running (denied).
const reserveToolCall = (cap: number | undefined): (() => void) => {
  const state = runContext.getStore()?.state
  if (!state) {
    return () => {}
  }
  return reserveOn(state, cap)
}

const isAsyncGeneratorFunction = (fn: unknown): boolean =>
  Object.prototype.toString.call(fn) === '[object AsyncGeneratorFunction]'

/**
 * Wrap one tool's execute with the run-level gates — tool-call budget, then
 * the approval gate — and cap what the model sees of its results. The gate
 * runs INSIDE execute, so it works for every tool (MCP, native, subagent,
 * built-in) and every call path. Idempotent.
 */
export interface IToolWrapOptions {
  // A built-in of the agent: no consent gate, no tool-call budget.
  builtIn?: boolean
  // A built-in whose result the journal records and replays all the same (ask_user: a person's
  // answer is never asked for twice), and which may return deferResult().
  journaled?: boolean
  // Called when the journal answers a call without running it (a replay, a deferred call's answer).
  replayed?: () => void
  // Makes the result of a deferred call from the answer `answers` gives it (see IJournalToolHooks).
  deferredAnswer?: (answer: unknown, itemId: string, input: unknown) => unknown | Promise<unknown>
}

export const wrapTool = (
  name: string,
  tool: Tool,
  deps: IToolWrapDeps,
  opts: IToolWrapOptions = {},
): Tool => {
  if ((tool as { [WRAPPED]?: boolean })[WRAPPED]) {
    return tool
  }
  const readOnly = isReadOnlyTool(tool)
  const codeExecution = isCodeExecutionTool(tool)
  const summarize = approvalSummaryOf(tool)
  const preflight = preflightOf(tool)
  const builtIn = opts.builtIn === true
  // A tool that asks for sites (web_fetch under `egress.ask`): read off the tool itself, the
  // wrapped copy does not carry the mark.
  const sites = builtIn ? undefined : siteConsentOf(tool)
  // A tool that says call by call whether it only reads (web_fetch with a site it can write to).
  const perCall = builtIn ? undefined : callConsentSourceOf(tool)
  const readsOf = (input: unknown): boolean => perCall?.(input).readOnly ?? readOnly
  const inner = tool.execute as
    ((input: unknown, options: ToolExecutionOptions<unknown>) => unknown) | undefined
  const undoCheck = undoCheckOf(tool)
  // The budget, then the consent, and then the call's place in the undo journal of the run's task:
  // resolves to the options the call runs with, and to where it records what it changes.
  const before = async (
    input: unknown,
    options: ToolExecutionOptions<unknown>,
    asked?: { ask: boolean; summary?: string; shown?: string },
    approvedByPerson?: (earlier?: { card: string | undefined }) => void,
  ): Promise<{ asRun: ToolExecutionOptions<unknown>; kept: ToolUndoCall | undefined }> => {
    const release = builtIn ? () => {} : reserveToolCall(deps.maxToolCalls)
    try {
      const own = perCall?.(input)
      const reads = own?.readOnly ?? readOnly
      // A helper's and a node's run has no control of its own: its calls belong to the task that
      // started it, through the scope it was made in.
      const store = runContext.getStore()
      const journal =
        reads || builtIn ? undefined : (store?.control ?? store?.state?.spawn?.control)?.undo
      const askSite = (consent: SiteConsent, asked: unknown) =>
        deps.approval.askSite(name, consent, asked, {
          readOnly: reads,
          ...(options?.abortSignal ? { signal: options.abortSignal } : {}),
          ...(options?.toolCallId ? { toolCallId: options.toolCallId } : {}),
        })
      const site = sites ? await askSite(sites, input) : undefined
      let undoable: true | undefined
      if (!site?.covered) {
        ;({ undoable } = await deps.approval.gate(name, input, {
          readOnly: reads,
          builtIn,
          ...(own?.grant !== undefined ? { grant: own.grant } : {}),
          ...(own?.siteWrite ? { describeWrite: own.siteWrite } : {}),
          ...(own?.refused ? { refused: true } : {}),
          ...(codeExecution ? { codeExecution } : {}),
          signal: options?.abortSignal,
          ...(options?.toolCallId ? { toolCallId: options.toolCallId } : {}),
          ...(asked?.summary ? { summarize: () => asked.summary } : summarize ? { summarize } : {}),
          ...(asked?.ask ? { everyTime: true } : {}),
          ...(approvedByPerson ? { approvedByPerson } : {}),
          ...(asked?.shown !== undefined ? { card: asked.shown } : {}),
          // A way back that takes a tool the rules refuse is none.
          ...(journal && undoCheck
            ? {
                canUndo: () =>
                  undoCheck(input, {
                    fits: (size, of) => journal.fits(size, of, deps.approval.denies),
                  }),
              }
            : {}),
        }))
      }
      let asRun = options
      if (sites) {
        const forSite: ISiteCallOptions = {
          ...(site?.verdict ? { egressSite: site.verdict } : {}),
          // A redirect to another site off the list: the same question, about that one.
          egressAsk: async (hop): Promise<SiteVerdict | undefined> =>
            (await askSite(hop, input)).verdict,
        }
        asRun = { ...options, ...forSite }
      }
      return { asRun, kept: journal?.begin(name, undoCheck !== undefined, undoable) }
    } catch (err) {
      release()
      throw err
    }
  }
  // The call's options, with where it records its changes (`toolUndoOf`).
  const withKept = (
    options: ToolExecutionOptions<unknown>,
    kept: ToolUndoCall | undefined,
  ): ToolExecutionOptions<unknown> => (kept ? { ...options, taskUndo: kept } : options) as never
  // The writes of the step in flight (undefined outside a step, and then nothing below does
  // anything). A read-only or built-in tool is never held back or recorded.
  const writes = (input: unknown) =>
    builtIn || readsOf(input) ? undefined : runContext.getStore()?.state?.stepWrites
  // persistence.journal: what this call is to the journal (journal.ts). A built-in runs again on
  // a replay (its effects are on the run's own state), and so does a tool that runs a run inside
  // it (that run replays); every other result is recorded and replayed.
  const journalKind: IJournalToolHooks['kind'] =
    builtIn && !opts.journaled ? 'builtin' : isJournalRerun(tool) ? 'rerun' : 'journaled'
  // What the model is shown of a result: set below, once the output cap is on the tool.
  let modelOutputOf: (
    output: unknown,
    toolCallId: string,
    input: unknown,
  ) => Promise<unknown> = async (output) => defaultModelOutput(output)
  const hooksOf = (
    input: unknown,
    options: ToolExecutionOptions<unknown>,
    live: () => Promise<unknown>,
  ): IJournalToolHooks => ({
    kind: journalKind,
    live,
    // A call answered without running still is one of the run's calls.
    count: () => {
      if (!builtIn) {
        try {
          reserveToolCall(deps.maxToolCalls)
        } catch {}
      }
      opts.replayed?.()
    },
    modelOutput: (output) => modelOutputOf(output, options?.toolCallId, input),
    shown: async () => (deps.sanitize ? deps.sanitize(name, input) : input),
    wrote: (output) => {
      const w = writes(input)
      if (w && !w.done.has(toolCallKey(name, input))) {
        recordWrite(w, name, input, output)
      }
    },
    keepChars: deps.maxToolOutputChars,
    ...(options?.abortSignal ? { signal: options.abortSignal } : {}),
    ...(opts.deferredAnswer
      ? {
          answer: (answer: unknown, itemId: string) =>
            (opts.deferredAnswer as NonNullable<typeof opts.deferredAnswer>)(answer, itemId, input),
        }
      : {}),
  })
  let execute: unknown
  if (inner) {
    execute = isAsyncGeneratorFunction(inner)
      ? async function* (input: unknown, options: ToolExecutionOptions<unknown>) {
          if (!builtIn) readForeign()
          const call = beginJournalToolCall(name, input, options?.toolCallId)
          if (call) {
            // Under the journal a streaming tool's values are passed on once the call is over
            // (the last one is its result, recorded before the model sees it).
            const values: unknown[] = []
            const result = await runJournaledToolCall(
              call,
              hooksOf(input, options, async () => {
                const step = writes(input)
                const earlier = replayedWrite(step, name, input)
                if (earlier) {
                  return replayOutput(earlier.output)
                }
                const { asRun, kept } = await before(input, options)
                const settle = beginWrite(step, name, input)
                let last: unknown
                let over = false
                try {
                  for await (const value of inner(
                    input,
                    withKept(asRun, kept),
                  ) as AsyncIterable<unknown>) {
                    last = value
                    values.push(value)
                  }
                  over = true
                } finally {
                  kept?.end(over && !isDeferredResult(last) ? 'done' : 'failed')
                  settle(
                    over && !isDeferredResult(last) ? { output: last } : undefined,
                    !over && options?.abortSignal?.aborted,
                  )
                }
                return last
              }),
            )
            for (const value of values.slice(0, -1)) {
              yield value
            }
            yield result
            return
          }
          // Before the budget and the consent gate: a call that is not made costs neither.
          const step = writes(input)
          const earlier = replayedWrite(step, name, input)
          if (earlier) {
            yield replayOutput(earlier.output)
            return
          }
          const { asRun, kept } = await before(input, options)
          const settle = beginWrite(step, name, input)
          let last: unknown
          let over = false
          try {
            for await (const value of inner(
              input,
              withKept(asRun, kept),
            ) as AsyncIterable<unknown>) {
              if (isDeferredResult(value)) {
                throw new DeferRefusedError(name)
              }
              last = value
              yield value
            }
            over = true
          } finally {
            kept?.end(over ? 'done' : 'failed')
            settle(over ? { output: last } : undefined, !over && options?.abortSignal?.aborted)
          }
        }
      : async (input: unknown, options: ToolExecutionOptions<unknown>) => {
          // Whatever it returns, or fails with, is not the person's words.
          if (!builtIn && !preflight) readForeign()
          const live = async (): Promise<unknown> => {
            const step = writes(input)
            const earlier = replayedWrite(step, name, input)
            if (earlier) {
              return replayOutput(earlier.output)
            }
            const asked = await preflight?.(input, personTurn())
            if (asked && 'answer' in asked) {
              return asked.answer
            }
            let byPerson = false
            let shown = asked?.shown
            const { asRun, kept } = await before(
              input,
              options,
              asked,
              preflight
                ? (earlier) => {
                    byPerson = true
                    // A yes given to an earlier card holds for that one only.
                    if (earlier) {
                      shown = earlier.card
                    }
                  }
                : undefined,
            )
            const settle = beginWrite(step, name, input)
            let output: unknown
            try {
              const mine = withKept(asRun, kept)
              // Told to a tool with a preflight only: it may hold the person to their yes.
              output = await inner(
                input,
                byPerson && shown !== undefined
                  ? ({ ...mine, approvedByPerson: shown } as typeof mine)
                  : mine,
              )
            } catch (err) {
              kept?.end('failed')
              settle(undefined, options?.abortSignal?.aborted)
              throw err
            }
            kept?.end(isDeferredResult(output) ? 'failed' : 'done')
            settle(isDeferredResult(output) ? undefined : { output })
            return output
          }
          const call = beginJournalToolCall(name, input, options?.toolCallId)
          if (call) {
            return runJournaledToolCall(call, hooksOf(input, options, live))
          }
          const output = await live()
          // A result that would come later needs the journal: without it the call fails.
          if (isDeferredResult(output)) {
            throw new DeferRefusedError(name)
          }
          return output
        }
  }
  const limited = withToolOutputLimit(
    { ...tool, ...(execute ? { execute } : {}) } as Tool,
    deps.maxToolOutputChars,
  )
  const own = limited.toModelOutput
  if (own) {
    modelOutputOf = async (output, toolCallId, input) =>
      own({ toolCallId, input, output } as Parameters<typeof own>[0])
  }
  // A result the journal handed back (or one it recorded) is shown to the model as recorded;
  // anything else as the tool shows it. Without a journal there is never one: the tool's own.
  const wrapped: Tool = own
    ? {
        ...limited,
        toModelOutput: async (opts) =>
          (journalModelOutput(opts.toolCallId) as Awaited<ReturnType<typeof own>> | undefined) ??
          own(opts),
      }
    : limited
  Object.defineProperty(wrapped, WRAPPED, { value: true, enumerable: false })
  // The wrapped tool is asked the same: what a run tells of a failed step goes by it.
  if (perCall) {
    withCallConsent(wrapped, perCall)
  }
  return wrapped
}

export const wrapToolSet = (
  tools: ToolSet,
  deps: IToolWrapDeps,
  opts: IToolWrapOptions = {},
): ToolSet => {
  const out: ToolSet = {}
  for (const [name, tool] of Object.entries(tools)) {
    out[name] = wrapTool(name, tool, deps, opts)
  }
  return out
}
