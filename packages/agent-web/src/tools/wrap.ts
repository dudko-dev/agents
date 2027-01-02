import { asSchema, type Tool, type ToolSet } from 'ai'
import { fileToolBindingOf } from '../files/tools.js'
import type { VirtualFileSystem } from '../files/vfs.js'
import type { IPlanStep, IUsage } from '../agent/loop-types.js'
import type { RunControlPort } from '../agent/control.js'
import {
  type ToolUndo,
  undoCheckOf,
  type UndoRecord,
  type UndoSubject,
} from '../agent/task-undo-shared.js'
import type { AgentEvent, UsagePhase } from '../events.js'
import type { ModelRunContext } from '../model-run.js'
import { ToolBudgetError } from '../limits.js'
import {
  approvalModeOf,
  approvalSummaryOf,
  askSiteConsent,
  callConsentSourceOf,
  consentEveryTimeOf,
  decideToolPermission,
  gateToolCall,
  ToolDeniedError,
  isBeyondGrant,
  isCodeExecutionTool,
  preflightOf,
  isReadOnlyTool,
  type ApprovalEvents,
  type ApprovalState,
  type ApprovalSummarizer,
  type CallConsent,
  type ConsentEveryTime,
  type ToolApprovalMode,
  type PersonTurn,
  type ToolChangeView,
} from './approval.js'
import {
  createSiteRun,
  settleSite,
  siteConsentOf,
  type SiteConsent,
  type SiteRun,
  type SiteVerdict,
} from './site-consent.js'
import { beginWrite, replayOutput, replayedWrite, type IStepWrites } from '../tiers.js'
import { promptHintOf } from './types.js'
import type { SpawnRun } from '../subagent/dynamic.js'
import type { IWaitClock } from '../wait-clock.js'
import type { AskUserChannel } from './ask-user.js'
import type { IGeneratedPictures } from './media-shared.js'

/**
 * What a tool's `execute` can reach of the run that called it, passed as
 * `options.agentRun`. Subagent tools use it to stream nested events and to
 * charge their usage to the parent run.
 */
export interface ToolRunContext {
  /** Whose turn the call is made in (`RunOptions.personWords`). */
  turn?: PersonTurn
  emit: (event: AgentEvent) => void
  /** The plan step being executed, when there is one. */
  step?: IPlanStep
  signal?: AbortSignal
  /**
   * Add what was spent on the parent's behalf to the run: a subagent's tokens (the default
   * phase, 'subagent'), a media model's call (phase 'media'), or a grounded search's tokens
   * (phase 'search').
   */
  addUsage: (usage: IUsage, phase?: UsagePhase) => void
  /** The run's usage so far (media tools read their per-run call count from it). */
  usage?: () => IUsage
  /**
   * Run the agent's consent gate for a call made on its behalf (e.g. a host
   * tool a subagent calls, or a tool that asks inside with what it really targets).
   * Resolves when allowed, throws ToolDeniedError. `summarize`: the card's words for
   * `input`, as `withApprovalSummary` gives them for a tool (never part of the decision).
   */
  approve: (
    toolName: string,
    input: unknown,
    readOnly: boolean,
    summarize?: ApprovalSummarizer,
    /** What the tool says of this very call (`CallConsent`): its "Always" and its card. */
    call?: CallConsent,
  ) => Promise<{ undoable?: true } | void>
  /**
   * Internal - `approve` for a tool that records what it changes in `undo`: only then is a change
   * put to the person as one that can be undone.
   */
  approveRecorded?: (
    toolName: string,
    input: unknown,
    readOnly: boolean,
  ) => Promise<{ undoable?: true } | void>
  /**
   * The approval mode of THIS run for a call that only reads (or not), for a tool that decides by
   * it inside: with several runs at once each has its own (`RunOptions.toolApprovalMode`), and a
   * helper's calls have the one of the run that started it.
   */
  approvalMode?: (readOnly: boolean) => ToolApprovalMode
  /** The run's control, when the host passed one: subagents register here so they can be listed and stopped. */
  control?: RunControlPort
  /** The run's id (for provenance). */
  runId?: string
  /**
   * Internal - what a model call, or a search, made inside this tool call says of its run
   * (`modelRunContextOf`): the run the HOST started is in it, for a helper's tools too.
   */
  modelRun?: ModelRunContext
  /**
   * The session (chat) the call belongs to: the one of the run the host started, for a helper's
   * and a subagent's tools too. With several runs at once this is how a tool knows whose "the
   * current chat" is.
   */
  sessionId?: string
  /** Pages web_fetch read in this run (origin + path), kept as provenance for any lesson the run writes. */
  fetched?: string[]
  /** Internal - what the built-in `spawn_subagent` tool reads of the run (`subagents.dynamic`). */
  spawn?: SpawnRun
  /**
   * Set on the run of a helper the model started (`subagents.dynamic`): the call is the
   * helper's, not the run's the host started. An MCP tool reads it to decide whether the call
   * may ask the user something (`onElicitation`, `elicitation.subagents`).
   */
  subagent?: { id: string; depth: number }
  /**
   * The questions MCP servers asked the user in this run (`onElicitation`): one object per run,
   * shared with the helpers it starts (`elicitation.maxPerRun`).
   */
  elicitations?: { count: number }
  /** Internal - the run's answers about sites (`egress.ask`), shared with the runs it starts. */
  sites?: SiteRun
  /**
   * Internal - settle the site of a call made on the run's behalf (a host tool a subagent calls)
   * before `approve`: `covered` says the site's question answered the call too, `verdict` goes to
   * the tool's `execute` as `options.egressSite`.
   */
  approveSite?: (
    toolName: string,
    consent: SiteConsent,
    input: unknown,
    readOnly: boolean,
    signal?: AbortSignal,
    toolCallId?: string,
  ) => Promise<{ covered: boolean; verdict?: SiteVerdict }>
  /**
   * Internal - the run's clock (wait-clock.ts): the step's `chatTimeoutMs` and the time limits
   * of the subagents the run's tool calls start are deadlines of it, and whoever asks a person
   * something on the run's behalf (the consent gate, an MCP question) pauses it for the wait.
   */
  clock?: IWaitClock
  /**
   * Internal - stop the run's clock, and its callers', while a call of the run waits behind
   * ANOTHER run's call on a connection that takes one at a time (an MCP server's, with
   * elicitation on). The wait is not the run's to shorten: the other may be asking a person.
   */
  holdForTurn?: () => () => void
  /** Internal - which of the runs the host started the call belongs to (`RunCaller.runKey`). */
  runKey?: object
  /**
   * Internal - the skills of MCP servers the run acts on, its callers' included: a call of a
   * tool that runs code is asked while there is one (`decideToolPermission`). A helper the model
   * starts inherits it.
   */
  mcpSkills?: () => string[]
  /**
   * Internal - the session locks the run holds (its own and its callers', `sessionLock`): an
   * in-process subagent runs under them rather than wait for its own parent.
   */
  sessionLocks?: () => readonly string[]
  /**
   * Internal - the run's way to the person (`config.askUser`): `ask_user` asks through it, a
   * helper the run starts shares it, and a subagent the host defined asks through it too.
   */
  askUser?: AskUserChannel
  /**
   * Internal - the run's pictures for its model (`media.viewGenerated`): `generate_image` leaves
   * the picture it made here for the executor to show its model once. Absent when off.
   */
  pictures?: IGeneratedPictures
  /**
   * What a tool marked with `withUndo` tells of its changes, before it makes them. Only in a call
   * that may change something, of a run that is a task of a board with `undo`.
   */
  undo?: ToolUndo
}

/** Read the run context the agent passes to a tool's execute (undefined outside a run). */
export const toolRunContextOf = (options: unknown): ToolRunContext | undefined =>
  (options as { agentRun?: ToolRunContext } | undefined)?.agentRun

/** Where a tool marked with `withUndo` records its changes; undefined when nothing is kept. */
export const toolUndoOf = (options: unknown): ToolUndo | undefined =>
  toolRunContextOf(options)?.undo

const truncated = (s: string, max: number): string =>
  s.length > max ? `${s.slice(0, max)}… [truncated ${s.length - max} chars]` : s

const toText = (v: unknown): string => {
  if (typeof v === 'string') return v
  try {
    return JSON.stringify(v) ?? String(v)
  } catch {
    return String(v)
  }
}

type ToModelOutput = NonNullable<Tool['toModelOutput']>

/**
 * Cap what the MODEL sees of a tool result at `maxChars` (the raw output still
 * reaches events and the trace). A tool's own `toModelOutput` runs first.
 */
export const limitModelOutput = (
  original: Tool['toModelOutput'],
  maxChars: number,
): ToModelOutput =>
  (async (opts: Parameters<ToModelOutput>[0]) => {
    const base = original
      ? await original(opts)
      : typeof opts.output === 'string'
        ? ({ type: 'text', value: opts.output } as const)
        : ({ type: 'json', value: (opts.output ?? null) as never } as const)
    if (base.type === 'text' || base.type === 'error-text') {
      return { ...base, value: truncated(base.value, maxChars) }
    }
    if (base.type === 'json' || base.type === 'error-json') {
      const text = toText(base.value)
      if (text.length <= maxChars) return base
      return {
        type: base.type === 'json' ? 'text' : 'error-text',
        value: truncated(text, maxChars),
      }
    }
    return base
  }) as ToModelOutput

export interface WrapToolsOptions {
  approval: ApprovalState
  /** Names that skip the gate and the call budget (built-in meta-tools). */
  builtins: ReadonlySet<string>
  emit: (event: AgentEvent) => void
  step: () => IPlanStep | undefined
  signal?: AbortSignal
  addUsage: (usage: IUsage, phase?: UsagePhase) => void
  /** The run's usage so far, handed to tools through their run context. */
  usage?: () => IUsage
  /** Called before each counted call; throw to refuse it. */
  countCall: () => void
  maxToolOutputChars: number
  /** The run's control, handed to tools through their run context. */
  control?: RunControlPort
  runId?: string
  /** See `ToolRunContext.modelRun`. */
  modelRun?: ModelRunContext
  /** The session its calls belong to (`ToolRunContext.sessionId`). */
  sessionId?: string
  /** See `ToolRunContext.holdForTurn`. */
  holdForTurn?: () => () => void
  runKey?: object
  /** Shared with every call of the run, so a lesson can name what the run read. */
  fetched?: string[]
  /**
   * The writes of the step in flight, while that step may be escalated to a stronger tier (else
   * undefined, and nothing changes): a write that already succeeded in an EARLIER attempt at the
   * step is not executed again - the call gets the earlier result back (see `tiers.ts`).
   */
  stepWrites?: () => IStepWrites | undefined
  /** The run's place among the helpers the model starts, handed to tools through their run context. */
  spawn?: SpawnRun
  /** Set on a helper's own run: every consent request it makes carries it. */
  subagent?: { id: string; depth: number }
  /** The run's count of questions asked of the user, handed to tools through their run context. */
  elicitations?: { count: number }
  /** The run's answers about sites (`egress.ask`), one per run and the runs it starts. */
  sites?: SiteRun
  /** The run's clock: the gate pauses it while a person decides; handed to tools too. */
  clock?: IWaitClock
  /**
   * The skills of MCP servers the run acts on (its callers' included): while there is one, a
   * call of a tool that runs code (`isCodeExecutionTool`) is asked whatever the mode says.
   */
  mcpSkills?: () => string[]
  /** The session locks the run holds, handed to tools through their run context. */
  sessionLocks?: () => readonly string[]
  /** The run's way to the person (`config.askUser`), handed to tools through their run context. */
  askUser?: AskUserChannel
  /** The run's pictures for its model (`media.viewGenerated`), handed to tools through their run context. */
  pictures?: IGeneratedPictures
  /** Whose turn it is (`RunOptions.personWords`); `foreign` is set here as the tools are called. */
  turn?: PersonTurn
}

/**
 * A person's refusals of changes to the app, within one run: the change refused is not asked
 * again, and after {@link MAX_REFUSALS} none is - an instruction planted in a page or a tool's
 * result cannot keep the cards coming.
 */
interface Refusals {
  /** The changes waiting for an answer or refused (`ConsentPrepared.key`). */
  asked: Set<string>
  count: number
}

const MAX_REFUSALS = 3

const unchanged = (reason: string) => ({ changed: false, reason })

/**
 * The `execute` of a tool that is asked every time: check, ask, apply. The answer to a refusal is
 * an ordinary result, so the run goes on.
 */
const consented =
  (
    o: WrapToolsOptions,
    name: string,
    readOnly: boolean,
    consent: ConsentEveryTime,
    gate: (
      input: unknown,
      change: ToolChangeView | undefined,
      signal: AbortSignal | undefined,
      toolCallId: string | undefined,
      /** The way back and what it holds; undefined: the change cannot be undone. */
      back: (UndoSubject & { size: number }) | undefined,
    ) => Promise<{ undoable?: true }>,
    refusals: Refusals,
  ) =>
  async (input: unknown, options: unknown): Promise<unknown> => {
    const { abortSignal, toolCallId } = (options ?? {}) as {
      abortSignal?: AbortSignal
      toolCallId?: string
    }
    // Helpers and subagents do not get these tools; one that does anyway changes nothing.
    if (o.subagent) return unchanged('only the main assistant may change the app')
    const permission = decideToolPermission({
      toolName: name,
      readOnly,
      mode: approvalModeOf(o.approval, readOnly),
      rules: o.approval.config.rules,
      remembered: o.approval.remembered,
      everyTime: true,
    })
    const writes = o.stepWrites?.()
    const earlier = replayedWrite(writes, name, input)
    if (earlier) return replayOutput(earlier.output)
    // Whether the person was told that the change can be undone.
    let told = false
    const refused = async (
      change?: ToolChangeView,
      way?: UndoSubject & { size: number },
    ): Promise<unknown> => {
      try {
        told = (await gate(input, change, abortSignal, toolCallId, way)).undoable === true
        return undefined
      } catch (err) {
        if (!(err instanceof ToolDeniedError) || (abortSignal ?? o.signal)?.aborted) throw err
        return unchanged(err.message)
      }
    }
    // Refused by the policy: the gate says so, and nothing is looked up.
    if (permission === 'deny') return refused()
    // Whatever the app answers is not the person's words.
    if (o.turn) o.turn.foreign = true
    const prepared = await consent.prepare(input, o.control?.undo !== undefined)
    if ('answer' in prepared) return prepared.answer
    if (refusals.count >= MAX_REFUSALS)
      return unchanged('the user declined several changes: propose no more in this run')
    if (refusals.asked.has(prepared.key))
      return unchanged('this change was already asked for in this run: do not ask again')
    refusals.asked.add(prepared.key)
    const { back } = prepared
    let allowed = false
    try {
      const answer = await refused(prepared.change, back.undo ? back : undefined)
      if (answer !== undefined) {
        refusals.count += 1
        return answer
      }
      allowed = true
    } finally {
      // An allowed change may be asked for again (a setting switched back and forth).
      if (allowed) refusals.asked.delete(prepared.key)
    }
    // Stopped while the person decided: nothing is applied.
    ;(abortSignal ?? o.signal)?.throwIfAborted()
    const journal = o.control?.undo
    o.countCall()
    // Counted as one that cannot be undone, unless its way back gets recorded.
    const kept = journal?.begin(name, false)
    const settle = writes ? beginWrite(writes, name, input) : undefined
    let begun = false
    let record: UndoRecord | undefined
    try {
      const output = await prepared.apply(() => {
        // Recorded before the app changes anything: one that fails half way is still told of.
        if (back.undo) record = kept?.record({ ...back, undo: back.undo }, told)
        begun = true
        return record
      }, abortSignal ?? o.signal)
      settle?.({ output })
      // Without a way back: done, or begun and not known to have finished.
      const done = (output as { changed?: unknown } | null)?.changed === true
      // What the tool did not settle itself.
      record?.settle(done ? 'made' : 'unknown')
      kept?.end(!begun || back.undo ? 'nothing' : done ? 'done' : 'failed')
      return output
    } catch (err) {
      record?.settle('unknown')
      kept?.end(!begun || back.undo ? 'nothing' : 'failed')
      settle?.(undefined)
      throw err
    }
  }

const isAsyncIterable = (v: unknown): v is AsyncIterable<unknown> =>
  typeof v === 'object' && v !== null && Symbol.asyncIterator in v

/** Settle a call once its result is known, without changing what `execute` returns or when. */
const recording = (out: unknown, done: (value: unknown) => void, failed: () => void): unknown => {
  if (isAsyncIterable(out)) {
    return (async function* () {
      let last: unknown
      let over = false
      try {
        for await (const value of out) {
          last = value
          yield value
        }
        over = true
        done(last)
      } finally {
        if (!over) failed()
      }
    })()
  }
  if (out && typeof (out as { then?: unknown }).then === 'function') {
    return (out as Promise<unknown>).then(
      (value) => {
        done(value)
        return value
      },
      (err: unknown) => {
        failed()
        throw err
      },
    )
  }
  done(out)
  return out
}

/**
 * Wrap every tool for one run: the consent gate, the tool-call budget, the
 * model-facing output cap, and the run context passed as `options.agentRun`.
 * When the gate allows a call synchronously, `execute` is invoked without an
 * extra await, so a streaming tool keeps returning its iterable.
 */
export const wrapToolsForRun = (tools: ToolSet, o: WrapToolsOptions): ToolSet => {
  const out: ToolSet = {}
  const refusals: Refusals = { asked: new Set(), count: 0 }
  const turnNow = (): PersonTurn => ({
    chat: o.sessionId ?? '',
    ...o.turn,
    // A server's skill the run acts on is text of others too.
    foreign: o.turn?.foreign !== false || Boolean(o.mcpSkills?.().length),
  })
  const sites = o.sites ?? createSiteRun()
  const approvalEvents: ApprovalEvents = {
    requested: (req) =>
      o.emit({
        type: 'tool.approval-requested',
        id: req.id,
        name: req.toolName,
        input: req.input,
        readOnly: req.readOnly,
        step: req.step,
        ...(req.subagent ? { subagent: req.subagent } : {}),
        ...(req.mcpSkills ? { mcpSkills: req.mcpSkills } : {}),
        ...(req.rule ? { rule: req.rule } : {}),
        ...(req.beyondGrant ? { beyondGrant: req.beyondGrant } : {}),
        ...(req.summary ? { summary: req.summary } : {}),
        ...(req.change ? { change: req.change } : {}),
        ...(req.site ? { site: req.site } : {}),
        ...(req.undoable ? { undoable: true as const } : {}),
        ...(req.siteWrite ? { siteWrite: req.siteWrite } : {}),
      }),
    resolved: (r) => o.emit({ type: 'tool.approval-resolved', ...r }),
    ...(o.clock ? { wait: o.clock.pause } : {}),
  }
  // The site of a call of a tool that asks for sites. One question covers the site and the call's
  // own consent: a rule or a mode that refuses the call is left to the gate, and nobody is asked
  // about the site.
  const approveSite: NonNullable<ToolRunContext['approveSite']> = async (
    toolName,
    consent,
    input,
    readOnly,
    signal,
    toolCallId,
  ) => {
    if (!consent.question(input)) return { covered: false }
    const permission = decideToolPermission({
      toolName,
      readOnly,
      mode: approvalModeOf(o.approval, readOnly),
      rules: o.approval.config.rules,
      remembered: o.approval.remembered,
    })
    if (permission === 'deny') return { covered: false }
    // "Always" names the chat whose run asked: with several runs at once the app cannot tell.
    const from = {
      ...(o.sessionId !== undefined ? { sessionId: o.sessionId } : {}),
      ...(o.runId ? { runId: o.runId } : {}),
    }
    const { verdict, asked } = await settleSite({
      run: sites,
      consent: { question: consent.question, allow: (host) => consent.allow(host, from) },
      input,
      signal: signal ?? o.signal,
      ...(o.clock ? { wait: o.clock.pause } : {}),
      ask: (site) =>
        askSiteConsent(
          o.approval,
          {
            toolName,
            input,
            readOnly,
            step: o.step(),
            ...(o.subagent ? { subagent: o.subagent } : {}),
            ...(toolCallId ? { toolCallId } : {}),
            site,
          },
          approvalEvents,
          signal ?? o.signal,
        ),
    })
    if (!verdict) return { covered: false }
    // Answered by this call's own question, or refused: no other card. A yes given to another
    // call's question is for the site alone, and this call still passes the gate.
    return { covered: asked || 'refused' in verdict, verdict }
  }
  const gate = (
    toolName: string,
    input: unknown,
    readOnly: boolean,
    signal?: AbortSignal,
    codeExecution?: boolean,
    toolCallId?: string,
    summarize?: ApprovalSummarizer,
    every?: { change?: ToolChangeView; back?: (UndoSubject & { size: number }) | undefined },
    call?: CallConsent,
    extra: {
      /** Called when a person was asked about this call and said yes. */
      approvedByPerson?: () => void
      /** The caller tells the journal of what it changes: without that nothing is called undoable. */
      records?: boolean
    } = {},
  ) => {
    const journal = readOnly || !extra.records ? undefined : o.control?.undo
    const check = journal && undoCheckOf(tools[toolName])
    const back = every?.back
    // A way back that takes a tool the rules refuse is none.
    const denies = (tool: string): boolean =>
      decideToolPermission({
        toolName: tool,
        readOnly: false,
        mode: approvalModeOf(o.approval, false),
        rules: o.approval.config.rules,
      }) === 'deny'
    const canUndo =
      journal &&
      (every
        ? back && (() => journal.fits(back.size, back, denies))
        : check &&
          (() =>
            check(input, {
              fits: (size, of) => journal.fits(size, of, denies),
              ...fileToolsOf(tools[toolName]),
            })))
    return gateToolCall(
      o.approval,
      {
        toolName,
        input,
        readOnly,
        step: o.step(),
        ...(o.subagent ? { subagent: o.subagent } : {}),
        ...(codeExecution ? { codeExecution, mcpSkills: o.mcpSkills?.() ?? [] } : {}),
        ...(toolCallId ? { toolCallId } : {}),
        ...(summarize ? { summarize } : {}),
        ...(every ? { everyTime: true } : {}),
        ...(every?.change ? { change: every.change } : {}),
        ...(canUndo ? { canUndo } : {}),
        ...(call?.grant !== undefined ? { grant: call.grant } : {}),
        ...(call?.siteWrite ? { describeWrite: call.siteWrite } : {}),
        ...(extra.approvedByPerson ? { approvedByPerson: extra.approvedByPerson } : {}),
      },
      approvalEvents,
      signal ?? o.signal,
    )
  }
  // The names the file tools are mounted under, by file system: what a way back is judged by.
  const fileNames = new Map<VirtualFileSystem, { write?: string; delete?: string }>()
  for (const [name, t] of Object.entries(tools)) {
    const binding = fileToolBindingOf(t)
    if (binding?.op !== 'write' && binding?.op !== 'delete') continue
    const names = fileNames.get(binding.vfs) ?? {}
    names[binding.op] ??= name
    fileNames.set(binding.vfs, names)
  }
  const fileToolsOf = (t: unknown): { fileTools?: { write?: string; delete?: string } } => {
    const vfs = fileToolBindingOf(t)?.vfs
    const names = vfs && fileNames.get(vfs)
    return names ? { fileTools: names } : {}
  }
  for (const [name, t] of Object.entries(tools)) {
    const execute = (t as { execute?: (input: unknown, options: unknown) => unknown }).execute
    const builtin = o.builtins.has(name)
    const readOnly = builtin || isReadOnlyTool(t)
    // A tool that says it call by call (`web_fetch` with a site to write to).
    const perCall = builtin ? undefined : callConsentSourceOf(t)
    const codeExecution = !builtin && isCodeExecutionTool(t)
    const wrapped: Record<string, unknown> = { ...t }
    if (o.maxToolOutputChars > 0) {
      wrapped.toModelOutput = limitModelOutput(t.toModelOutput, o.maxToolOutputChars)
    }
    const consent = consentEveryTimeOf(t)
    const preflight = builtin ? undefined : preflightOf(t)
    if (consent) {
      wrapped.execute = consented(
        o,
        name,
        readOnly,
        consent,
        (input, change, signal, toolCallId, back) =>
          gate(
            name,
            input,
            readOnly,
            signal,
            undefined,
            toolCallId,
            undefined,
            { ...(change ? { change } : {}), back },
            undefined,
            { records: true },
          ),
        refusals,
      )
    } else if (typeof execute === 'function') {
      // `site`: what `approveSite` found - the verdict for `execute`, and whether the gate is
      // still to be passed.
      const gated = (
        input: unknown,
        options: unknown,
        site?: { covered: boolean; verdict?: SiteVerdict },
      ): unknown => {
        const own = perCall?.(input)
        const reads = own?.readOnly ?? readOnly
        // A read-only or built-in call is never held back or recorded.
        const writes = reads ? undefined : o.stepWrites?.()
        // Before the consent gate and the budget: a call that is not made costs neither.
        const earlier = replayedWrite(writes, name, input)
        if (earlier) return replayOutput(earlier.output)
        // The consent gate's word that a person said yes to this call, never the model's: the
        // card they said it to.
        let approvedCard: string | undefined
        const call = (told?: boolean): unknown => {
          if (!builtin) o.countCall()
          // Whatever it returns, or fails with, is not the person's words.
          if (!builtin && !preflight && o.turn) o.turn.foreign = true
          const journal = reads ? undefined : o.control?.undo
          const kept = journal?.begin(name, undoCheckOf(t) !== undefined, told)
          const agentRun: ToolRunContext = {
            emit: o.emit,
            step: o.step(),
            signal: o.signal,
            addUsage: o.addUsage,
            ...(o.usage ? { usage: o.usage } : {}),
            approve: (toolName, toolInput, ro, summarize, asked) =>
              gate(
                toolName,
                toolInput,
                ro,
                undefined,
                undefined,
                undefined,
                summarize,
                undefined,
                asked,
              ),
            ...(kept
              ? {
                  approveRecorded: (toolName: string, toolInput: unknown, ro: boolean) =>
                    gate(
                      toolName,
                      toolInput,
                      ro,
                      undefined,
                      undefined,
                      undefined,
                      undefined,
                      undefined,
                      undefined,
                      { records: true },
                    ),
                }
              : {}),
            approvalMode: (ro) => approvalModeOf(o.approval, ro),
            ...(o.control ? { control: o.control } : {}),
            ...(o.runId ? { runId: o.runId } : {}),
            ...(o.modelRun ? { modelRun: o.modelRun } : {}),
            ...(o.sessionId !== undefined ? { sessionId: o.sessionId } : {}),
            ...(o.fetched ? { fetched: o.fetched } : {}),
            ...(o.spawn ? { spawn: o.spawn } : {}),
            ...(o.subagent ? { subagent: o.subagent } : {}),
            ...(o.elicitations ? { elicitations: o.elicitations } : {}),
            sites,
            approveSite,
            ...(o.clock ? { clock: o.clock } : {}),
            ...(o.holdForTurn ? { holdForTurn: o.holdForTurn } : {}),
            ...(o.runKey ? { runKey: o.runKey } : {}),
            ...(o.mcpSkills ? { mcpSkills: o.mcpSkills } : {}),
            ...(o.sessionLocks ? { sessionLocks: o.sessionLocks } : {}),
            ...(o.askUser ? { askUser: o.askUser } : {}),
            ...(o.pictures ? { pictures: o.pictures } : {}),
            ...(kept ? { undo: { ...kept, ...fileToolsOf(t) } } : {}),
            turn: approvedCard === undefined ? turnNow() : { ...turnNow(), approved: approvedCard },
          }
          const execution = (): unknown =>
            execute.call(t, input, {
              ...(options as object),
              agentRun,
              ...(site?.verdict ? { egressSite: site.verdict } : {}),
            })
          if (!kept) return execution()
          const failed = (): void => kept.end('failed')
          try {
            return recording(execution(), () => kept.end('done'), failed)
          } catch (err) {
            failed()
            throw err
          }
        }
        const run = (told?: boolean): unknown => {
          if (!writes) return call(told)
          const signal = (options as { abortSignal?: AbortSignal } | undefined)?.abortSignal
          const settle = beginWrite(writes, name, input)
          // A call the step was stopped under has an unknown outcome.
          const failed = (): void => settle(undefined, signal?.aborted)
          try {
            return recording(call(told), (value) => settle({ output: value }), failed)
          } catch (err) {
            failed()
            throw err
          }
        }
        if (builtin) return run()
        if (preflight) {
          const { abortSignal, toolCallId } = (options ?? {}) as {
            abortSignal?: AbortSignal
            toolCallId?: string
          }
          return preflight(input, turnNow()).then((asked) => {
            if ('answer' in asked) return asked.answer
            const { ask, summary, shown } = asked
            return gate(
              name,
              input,
              readOnly,
              abortSignal,
              codeExecution,
              toolCallId,
              () => summary,
              ask ? {} : undefined,
              undefined,
              {
                approvedByPerson: () => {
                  approvedCard = shown
                },
              },
            ).then(() => run())
          })
        }
        const permission = decideToolPermission({
          toolName: name,
          readOnly: reads,
          mode: approvalModeOf(o.approval, reads),
          rules: o.approval.config.rules,
          remembered: o.approval.remembered,
          ...(own?.grant !== undefined ? { grant: own.grant } : {}),
          ...(codeExecution ? { codeExecution, mcpSkills: o.mcpSkills?.() ?? [] } : {}),
          ...(isBeyondGrant(o.approval, name) ? { beyondGrant: true } : {}),
        })
        // A call the tool refuses anyway is left to it: a question about it would promise it.
        if (permission === 'allow' || site?.covered || (permission === 'ask' && own?.refused)) {
          return run()
        }
        return gate(
          name,
          input,
          reads,
          (options as { abortSignal?: AbortSignal } | undefined)?.abortSignal,
          codeExecution,
          (options as { toolCallId?: string } | undefined)?.toolCallId,
          approvalSummaryOf(t),
          undefined,
          own,
          { records: true },
        ).then(({ undoable }) => run(undoable))
      }
      const consentOfSite = builtin ? undefined : siteConsentOf(t)
      wrapped.execute = consentOfSite
        ? (input: unknown, options: unknown) => {
            if (!consentOfSite.question(input)) return gated(input, options)
            const { abortSignal, toolCallId } = (options ?? {}) as {
              abortSignal?: AbortSignal
              toolCallId?: string
            }
            return approveSite(
              name,
              consentOfSite,
              input,
              perCall?.(input).readOnly ?? readOnly,
              abortSignal,
              toolCallId,
            ).then((site) => gated(input, options, site))
          }
        : gated
    }
    out[name] = wrapped as Tool
  }
  return out
}

/** Throws ToolBudgetError once `cap` calls were made (cap ≤ 0 = unlimited). */
export const createCallCounter = (cap: number | undefined, initial = 0) => {
  // `initial` is a resumed run's count: the cap is per RUN, not per process.
  let calls = Math.max(0, Math.floor(initial))
  return {
    count: (): void => {
      if (cap && cap > 0 && calls >= cap) throw new ToolBudgetError(cap)
      calls += 1
    },
    get calls() {
      return calls
    },
    get exhausted() {
      return Boolean(cap && cap > 0 && calls >= cap)
    },
  }
}

type JsonSchemaLike = {
  type?: string | string[]
  properties?: Record<string, JsonSchemaLike>
  required?: string[]
  items?: JsonSchemaLike
  enum?: unknown[]
}

const typeHint = (s: JsonSchemaLike | undefined, depth: number): string => {
  if (!s) return 'any'
  if (Array.isArray(s.enum) && s.enum.length > 0 && s.enum.length <= 8) {
    return s.enum.map((v) => JSON.stringify(v)).join(' | ')
  }
  const type = Array.isArray(s.type) ? s.type.find((x) => x !== 'null') : s.type
  if (type === 'array') return `${typeHint(s.items, depth)}[]`
  if (type === 'object' || s.properties) {
    if (depth > 1 || !s.properties) return 'object'
    return objectHint(s, depth + 1)
  }
  return type ?? 'any'
}

const objectHint = (s: JsonSchemaLike, depth = 0): string => {
  const required = new Set(s.required ?? [])
  const props = Object.entries(s.properties ?? {})
  if (props.length === 0) return '{}'
  return `{ ${props
    .slice(0, 12)
    .map(([k, v]) => `${k}${required.has(k) ? '' : '?'}: ${typeHint(v, depth)}`)
    .join(', ')}${props.length > 12 ? ', …' : ''} }`
}

/**
 * A short parameter hint ("{ text: string, x?: number }") derived from a
 * tool's JSON schema — so tools without a hand-written `promptHint` (every MCP
 * tool) still tell a prompted model what to pass. Undefined when unknown.
 */
export const schemaHintOf = async (t: Tool): Promise<string | undefined> => {
  const own = promptHintOf(t)
  if (own) return own
  try {
    const schema = (await asSchema(t.inputSchema as never).jsonSchema) as JsonSchemaLike
    return schema && typeof schema === 'object' ? objectHint(schema) : undefined
  } catch {
    return undefined
  }
}
