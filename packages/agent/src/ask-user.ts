// `config.askUser`: the `ask_user` tool, with which the MODEL asks the person one closed question
// with 2-6 options (the rules and the bounds are ask-user-shared.ts, the same file as the browser
// package's). This file is the Node wiring: the tool reads its run through the run context, the
// channel to the person lives on the state of the run the HOST started (a helper the model starts
// asks through it - one count for the tree), a subagent the host defined (createSubagentTool,
// in-process) asks through the run that called it (`routeAskUser`), and under persistence.journal
// a question may PARK the run (`{ park: true }` -> deferResult) and be answered on the resume.

import { jsonSchema, tool, type Tool } from 'ai'
import {
  answerParkedQuestion,
  ASK_USER_INPUT_SCHEMA,
  ASK_USER_TOOL,
  askTheUser,
  askUserDescription,
  type AskUserSettings,
} from './ask-user-shared.ts'
import { runContext } from './context.ts'
import type { IRunState } from './internal.ts'
import { deferResult, journalToolItemId } from './journal.ts'
import type { AgentEvent, AskUserHandler } from './types.ts'

// One run tree's way to the person: the handler, the settings, the count. Made by the runner for
// the run the host started (on its state); a subagent the host defined is given its caller's,
// marked with `subagent`.
export interface IAskUserChannel {
  handler: AskUserHandler
  settings: AskUserSettings
  // The questions asked so far in the run the host started.
  asked: { count: number }
  // Set for a subagent the host defined: every question it asks says so.
  subagent?: { id: string; depth: number }
}

// The channel of the run a call belongs to: the one on the state of the run the host started (a
// helper's run walks up to it).
export const askUserChannelOf = (state: IRunState | undefined): IAskUserChannel | undefined => {
  let root = state
  while (root?.spawn?.parent) {
    root = root.spawn.parent
  }
  return root?.askUser
}

// A subagent's config (createSubagentTool, in-process) -> the channel of the run that called it.
// Out of band: a host cannot write a channel into a config.
const routes = new WeakMap<object, IAskUserChannel>()

export const routeAskUser = (
  config: object,
  channel: IAskUserChannel,
  subagent: { id: string; depth: number },
): void => {
  routes.set(config, { ...channel, subagent })
}

export const askUserRouteOf = (config: object): IAskUserChannel | undefined => routes.get(config)

// A call the journal answers without running it (a replay, or a parked question answered on the
// resume) was a question all the same: it counts against maxPerRun.
export const countReplayedQuestion = (): void => {
  const channel = askUserChannelOf(runContext.getStore()?.state)
  if (channel) {
    channel.asked.count += 1
  }
}

// The answer `answers` gives a parked question, made into the tool's result (and announced).
export const answerParkedAskUser = (answer: unknown, itemId: string, input: unknown): string => {
  const store = runContext.getStore()
  return answerParkedQuestion(
    { id: itemId, emit: (event) => store?.emit?.(event as AgentEvent) },
    input,
    answer,
    (m) => store?.emit?.({ type: 'log', level: 'warn', message: m }),
  )
}

export const createAskUserTool = (settings: Pick<AskUserSettings, 'maxPerRun'>): Tool =>
  tool({
    description: askUserDescription(settings),
    inputSchema: jsonSchema<Record<string, unknown>>(
      ASK_USER_INPUT_SCHEMA as unknown as Parameters<typeof jsonSchema>[0],
    ),
    execute: async (input, { abortSignal }) => {
      const store = runContext.getStore()
      const state = store?.state
      const channel = askUserChannelOf(state)
      if (!store || !channel) {
        throw new Error(`${ASK_USER_TOOL} can only be called inside a run`)
      }
      // The closest asker: a helper the model started, else the subagent the channel was routed for.
      const scope = state?.spawn
      const subagent = scope?.id ? { id: scope.id, depth: scope.depth } : channel.subagent
      // persistence.journal: the question's id is the id of the item it would park as - stable
      // across attempts, so the host answers the question it saw.
      const stable = journalToolItemId(ASK_USER_TOOL, input)
      const log = (message: string): void => store.emit?.({ type: 'log', level: 'warn', message })
      const out = await askTheUser(
        { handler: channel.handler as never, settings: channel.settings, log },
        {
          ...(stable ? { id: stable, mayPark: true } : {}),
          ...(store.currentStep ? { step: store.currentStep } : {}),
          ...(store.runId ? { runId: store.runId } : {}),
          ...(subagent ? { subagent } : {}),
          ...(abortSignal ? { signal: abortSignal } : {}),
          emit: (event) => store.emit?.(event as AgentEvent),
          asked: channel.asked,
          ...(state?.clock ? { pause: state.clock.pause } : {}),
        },
        input,
      )
      // The host said "later": the call is pending and the run parks at the end of the round.
      return 'park' in out ? deferResult({ note: out.park.note }) : out.text
    },
  })
