/**
 * The marks of the app's own tools (`createHostSettings`). One that changes the app is asked every
 * time, whatever the mode, a rule or an "always allow" says (`decideToolPermission`); none of them
 * goes to a helper, a subagent or a page. A module of its own, importing types only: the entries that
 * only need to leave such tools out do not pull in the agent.
 */

import type { UndoOutcome, UndoRecord } from '../agent/task-undo-shared.js'

/** One value of a setting on a consent card: as stored, and in the person's words. */
export interface ToolChangeValue {
  value: string | number | boolean
  /** The host's words for it. Absent for a plain on / off: the UI says that itself. */
  text?: string
}

/** What a call would change (see `ToolApprovalRequest.change`). Every string is plain text. */
export interface ToolChangeView {
  kind: 'setting' | 'action'
  /** The setting's or the action's id. */
  id: string
  /** The host's own name of it. */
  label: string
  /** A setting: what it is now. */
  from?: ToolChangeValue
  /** A setting: what it would be. */
  to?: ToolChangeValue
  /** An action: what it would use, line by line. */
  lines?: { label: string; value: string }[]
  /**
   * An address the action would reach, in full, as `new URL` writes it (a host in other scripts
   * than Latin as punycode).
   */
  url?: string
  /** The host's warning, e.g. that the change costs money. */
  note?: string
}

/**
 * How a tool that is asked every time runs (internal; `createHostSettings` builds them). The
 * agent's gate is the only way to run one: its own `execute` does nothing.
 */
export interface ConsentEveryTime {
  /** Before anyone is asked: check the call against the host's data. */
  /** `records`: the run is a task that keeps what it takes to undo the change. */
  prepare: (input: unknown, records?: boolean) => ConsentPrepared | Promise<ConsentPrepared>
}

export type ConsentPrepared =
  /** Nothing to ask (no such setting, already so, not allowed): the call's result as it is. */
  | { answer: unknown }
  | {
      change: ToolChangeView
      /** The identity of this change: a refusal of it is remembered for the run. */
      key: string
      /**
       * Once a person allowed it. Calls `doing` right before it asks the app to change anything, and
       * settles what that gives back once it knows how the change came out. Returns the call's
       * result: `changed: true` when the change was made. `signal`: the call's - once it is
       * stopped, a change that waited its turn is not made.
       */
      apply: (doing: () => UndoRecord | undefined, signal?: AbortSignal) => unknown
      /**
       * What changes, known before it is made: what a task's undo journal is told. Without `undo`
       * it cannot be undone.
       */
      back: {
        kind: 'setting' | 'action'
        name: string
        /** Which setting, or which action with which input. */
        key: string
        size: number
        undo?: () => Promise<UndoOutcome>
      }
    }

/** Mark a tool as the main run's alone: see {@link withoutMainRunTools}. Returns it. */
export const markMainRunOnly = <T extends object>(tool: T): T => {
  ;(tool as { mainRunOnly?: boolean }).mainRunOnly = true
  return tool
}

/** Mark a tool as asked every time (see {@link ConsentEveryTime}). Returns it. */
export const withConsentEveryTime = <T extends object>(tool: T, consent: ConsentEveryTime): T => {
  ;(tool as { consentEveryTime?: ConsentEveryTime }).consentEveryTime = consent
  return tool
}

export const consentEveryTimeOf = (tool: unknown): ConsentEveryTime | undefined => {
  const c = (tool as { consentEveryTime?: ConsentEveryTime } | undefined)?.consentEveryTime
  return typeof c?.prepare === 'function' ? c : undefined
}

/** Whose turn a tool is called in, as the host stated it (`personWords`). */
export interface PersonTurn {
  /** The chat (session) of the run. */
  chat: string
  /** What the person said that began the turn; only in the run the host started, never a helper's. */
  words?: string
  /** Text the person did not write has reached the model in this run. */
  foreign: boolean
  /** The model has earlier turns of the chat in front of it. */
  earlier?: boolean
  /** The person read the card of the call being made and said yes: that card's `shown`. */
  approved?: string
}

/**
 * What a tool says of a call before the consent gate: the answer (nothing is asked, nothing runs),
 * or whether a person must be asked even where the mode or a rule would let it through, and the
 * words of the card. It never loosens anything: a refusal of the gate stays one.
 */
export type Preflight = (
  input: unknown,
  turn: PersonTurn,
) => Promise<{ answer: unknown } | { ask: boolean; summary?: string; shown?: string }>
export const withPreflight = <T extends object>(tool: T, preflight: Preflight): T => {
  ;(tool as { preflight?: Preflight }).preflight = preflight
  return tool
}
export const preflightOf = (tool: unknown): Preflight | undefined => {
  const f = (tool as { preflight?: unknown } | undefined)?.preflight
  return typeof f === 'function' ? (f as Preflight) : undefined
}

/** `toolGrant` as a set; a value that is no list of names is a mistake, said at once. */
export const toolGrantOf = (value: unknown): ReadonlySet<string> | undefined => {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || !value.every((name) => typeof name === 'string')) {
    throw new Error('toolGrant must be a list of tool names')
  }
  return new Set(value as string[])
}

/**
 * The tools a helper, a subagent, a graph's node or a page (WebMCP) may get: all but the app's
 * own (`markMainRunOnly`) and those asked every time. Only the run the person talks to reads and
 * changes the app.
 */
export const withoutMainRunTools = <T extends Record<string, unknown>>(tools: T): T =>
  Object.fromEntries(
    Object.entries(tools).filter(
      ([, t]) =>
        consentEveryTimeOf(t) === undefined &&
        (t as { mainRunOnly?: boolean }).mainRunOnly !== true,
    ),
  ) as T
