/**
 * The commands the service worker sends the page agent (`agent.ts`) in a tab, and the function
 * `chrome.scripting.executeScript` runs to deliver one. Types only, plus that one function: it is
 * SERIALIZED by Chrome (its source is sent to the tab), so it must stand alone - no import, no
 * closure, nothing from this module.
 */

/**
 * `on`: the document the person was asked about (`page/refs.ts`): the page agent of any other
 * document refuses the command.
 */
export type PageCommand = { on?: string } & (
  | { cmd: 'snapshot'; maxChars: number }
  | { cmd: 'describe'; ref: string }
  | { cmd: 'focused' }
  | {
      cmd: 'act'
      ref: string
      action: 'click' | 'type' | 'select'
      /** The element as the consent card showed it (`describeElement`): checked again here. */
      expect: string
      text?: string
      clear?: boolean
      submit?: boolean
      option?: string
      /** Set only after the person allowed typing into THIS secret field: its description. */
      allowSecret?: string
    }
  | { cmd: 'scroll'; direction: string; ref?: string }
  | { cmd: 'wait'; text?: string; timeoutMs: number }
  | { cmd: 'viewport' }
  /** This document's tag (`dom.ts` `DOC_TAG`): which document the tab shows now. */
  | { cmd: 'doc' }
  | { cmd: 'semantics' }
)

export type PageReply = Record<string, unknown>

/** What `describe` answers: the element as the card shows it. */
export interface ElementDescription {
  element: string
  role: string
  name: string
  secret: boolean
  editable: boolean
  /** A frame or a closed part of the page: what is inside cannot be read (`secret` then). */
  unseen?: boolean
}

/** Runs in the tab: hands the command to the page agent, or says it is not there yet. */
export const runPageCommand = async (cmd: unknown): Promise<unknown> => {
  const agent = (globalThis as { __ddAgentPage?: (c: unknown) => Promise<unknown> }).__ddAgentPage
  if (typeof agent !== 'function') return { __missing: true }
  return agent(cmd)
}
