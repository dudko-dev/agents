import { jsonSchema, tool } from 'ai'
import type { IPlanStep } from '../agent/loop-types.js'
import type { AgentEvent } from '../events.js'
import {
  ASK_USER_INPUT_SCHEMA,
  ASK_USER_PROMPT_HINT,
  ASK_USER_TOOL,
  askTheUser,
  askUserDescription,
  type AskUserAnswer,
  type AskUserContext,
  type AskUserRequest as SharedAskUserRequest,
  type AskUserSettings,
} from './ask-user-shared.js'
import type { AgentTool } from './types.js'
import { toolRunContextOf } from './wrap.js'

/**
 * `config.askUser`: the `ask_user` tool, with which the MODEL asks the person one closed question
 * with 2-6 options (the rules and the bounds are `ask-user-shared.ts`, the same file as the Node
 * package's). This file is the browser's wiring: the tool reads its run through `agentRun`
 * (`ToolRunContext.askUser`), a helper the model started asks through its caller's channel
 * (`SpawnSeed.askUser`), and a subagent the HOST defined (`createSubagentTool`, in-process) asks
 * through the run that called it (`routeAskUser`).
 */

/**
 * A tool's result as a LOG line may show it: `ask_user`'s may hold the person's own words (an
 * `allowOther` answer), which go to the model and nowhere else - never a log line, even at
 * `debug`. Every other tool's result is logged as it is.
 */
export const toolResultForLog = (name: string, output: unknown): unknown =>
  name === ASK_USER_TOOL ? '[the answer to the question is not logged]' : output

/** What `onQuestion` is given: the model's question and options, cleaned (see the shared file). */
export type AskUserRequest = SharedAskUserRequest<IPlanStep>

/**
 * Answers the agent's question: `{ choice: [label, ...] }` (labels exactly as offered; one unless
 * `multiple`), `{ other: text }` (only when `allowOther`) or `{ declined: true }`. The host decides,
 * never the model. A handler that throws, or answers with anything else, counts as "not answered".
 */
export type AskUserHandler = (
  request: AskUserRequest,
  ctx: AskUserContext,
) => AskUserAnswer | Promise<AskUserAnswer>

export interface AskUserConfig {
  /**
   * Who answers. Without it there is no tool - unless the agent runs as a subagent of a run that
   * has one (`createSubagentTool`, in-process): it then asks through that run.
   */
  onQuestion?: AskUserHandler
  /**
   * How long one question waits for an answer. Default 300 000 (5 minutes). `0` or `Infinity`: no
   * limit of its own - the question waits until the run is stopped; so does a value above
   * 2^31 - 1. Negative or NaN: `createAgent` throws. The step's `chatTimeoutMs` (and a subagent's
   * `timeoutMs`) stop while a question waits.
   */
  timeoutMs?: number
  /** Questions one run may ask, its helpers' and subagents' included. Default 3. */
  maxPerRun?: number
}

/**
 * Internal - one run's way to the person (the run the host started makes it; its helpers share
 * it; a subagent the host defined is given its caller's, marked with `subagent`).
 */
export interface AskUserChannel {
  handler: AskUserHandler
  settings: AskUserSettings
  /** The questions asked so far in the run the host started. */
  asked: { count: number }
  /** Set for a subagent the host defined: every question it asks says so. */
  subagent?: { id: string; depth: number }
}

// A subagent's config (createSubagentTool, in-process) -> the channel of the run that called it.
// Out of band, like a helper's seed: a host cannot write a channel into a config.
const routes = new WeakMap<object, AskUserChannel>()

/** Make `config`'s agent ask through `channel` (its questions marked with `subagent`). */
export const routeAskUser = (
  config: object,
  channel: AskUserChannel,
  subagent: { id: string; depth: number },
): void => {
  routes.set(config, { ...channel, subagent })
}

/** The channel a subagent's config was routed to, if any. */
export const askUserRouteOf = (config: object): AskUserChannel | undefined => routes.get(config)

/** The `ask_user` tool. Its question goes through the run's channel (`agentRun.askUser`). */
export const createAskUserTool = (
  settings: Pick<AskUserSettings, 'maxPerRun'>,
  log: (message: string) => void,
): AgentTool => {
  const t = tool({
    description: askUserDescription(settings),
    inputSchema: jsonSchema<Record<string, unknown>>(
      ASK_USER_INPUT_SCHEMA as unknown as Parameters<typeof jsonSchema>[0],
    ),
    execute: async (input, options) => {
      const run = toolRunContextOf(options)
      const channel = run?.askUser
      if (!run || !channel) {
        throw new Error(`${ASK_USER_TOOL} can only be called inside a run`)
      }
      // The closest asker: a helper the model started (the run's own mark), else the subagent the
      // channel was routed for.
      const subagent = run.subagent ?? channel.subagent
      const out = await askTheUser(
        { handler: channel.handler as never, settings: channel.settings, log },
        {
          ...(run.step ? { step: run.step } : {}),
          ...(run.runId ? { runId: run.runId } : {}),
          ...(subagent ? { subagent } : {}),
          signal: (options as { abortSignal?: AbortSignal } | undefined)?.abortSignal ?? run.signal,
          emit: (event) => run.emit(event as AgentEvent),
          asked: channel.asked,
          ...(run.clock ? { pause: run.clock.pause } : {}),
        },
        input,
      )
      // No journal in a page: a question cannot park (`mayPark` is never set), so there is a text.
      return 'text' in out ? out.text : ''
    },
  }) as AgentTool
  t.promptHint = ASK_USER_PROMPT_HINT
  return t
}
