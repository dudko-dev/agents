import { isBrowserOp, OP_SCHEMAS, type BrowserOp } from './schemas.ts'

/**
 * The messages between the side panel (where the agent runs) and the service worker (which owns
 * the `chrome.*` calls). One request, one answer, through `chrome.runtime.sendMessage`:
 *
 *   panel → worker   { channel: 'dd-agent/browser', v: 1, op, args }
 *   worker → panel   { ok: true, result } | { ok: false, error }
 *
 * Pure: no `chrome.*` here. The worker answers only a request that passes `parseRequest`, from a
 * sender that passes `isPanelSender`.
 */

export const CHANNEL = 'dd-agent/browser'
export const PROTOCOL_VERSION = 1

export interface BrowserRequest<O extends BrowserOp = BrowserOp> {
  channel: typeof CHANNEL
  v: typeof PROTOCOL_VERSION
  op: O
  args: unknown
}

export type BrowserResponse = { ok: true; result: unknown } | { ok: false; error: string }

/** An error message is cut at this length: it goes back to the model. */
export const MAX_ERROR_CHARS = 300

export const request = <O extends BrowserOp>(op: O, args: unknown): BrowserRequest<O> => ({
  channel: CHANNEL,
  v: PROTOCOL_VERSION,
  op,
  args,
})

/** True for a message on this channel at all (others are not ours to answer). */
export const isOnChannel = (message: unknown): boolean =>
  typeof message === 'object' &&
  message !== null &&
  (message as { channel?: unknown }).channel === CHANNEL

export type ParsedRequest =
  { ok: true; op: BrowserOp; args: unknown } | { ok: false; error: string }

/** A message on the channel, checked: the version, a known operation, its arguments. */
export const parseRequest = (message: unknown): ParsedRequest => {
  if (!isOnChannel(message)) return { ok: false, error: 'not a browser request' }
  const m = message as { v?: unknown; op?: unknown; args?: unknown }
  if (m.v !== PROTOCOL_VERSION) return { ok: false, error: 'unsupported protocol version' }
  if (!isBrowserOp(m.op)) return { ok: false, error: 'unknown operation' }
  const parsed = OP_SCHEMAS[m.op].safeParse(m.args ?? {})
  if (!parsed.success)
    return { ok: false, error: `invalid arguments: ${clipError(parsed.error.message)}` }
  return { ok: true, op: m.op, args: parsed.data }
}

/** Whether a response has the shape the worker sends (anything else is a failure). */
export const parseResponse = (value: unknown): BrowserResponse => {
  if (typeof value === 'object' && value !== null) {
    const r = value as { ok?: unknown; result?: unknown; error?: unknown }
    if (r.ok === true) return { ok: true, result: r.result }
    if (r.ok === false && typeof r.error === 'string')
      return { ok: false, error: clipError(r.error) }
  }
  return { ok: false, error: 'no answer from the extension’s service worker' }
}

export const clipError = (text: string): string =>
  text.length > MAX_ERROR_CHARS ? `${text.slice(0, MAX_ERROR_CHARS - 1)}…` : text

/** Who sent a message (the parts of `chrome.runtime.MessageSender` that are judged). */
export interface SenderLike {
  id?: string
  url?: string
  origin?: string
  /** Chrome's id of the sending document: which panel (one per window) asks. */
  documentId?: string
}

/**
 * The side panel's page: the app (`apps/app`, built into `dist/app/` with this extension's host -
 * `src/app-host/`). The manifest's `side_panel.default_path` names the same file.
 */
export const PANEL_PATH = '/app/index.html'

/**
 * Only this extension's side panel page may ask: the same extension id, and the page's address is
 * `chrome-extension://<id>/app/index.html` (no content script exists, and a web page cannot send
 * to the extension without `externally_connectable`, which the manifest does not declare - this
 * is the second wall). The app's other files (its workers) are not the page: refused.
 */
export const isPanelSender = (sender: SenderLike, extensionId: string): boolean => {
  if (!sender.id || sender.id !== extensionId || !sender.url) return false
  let url: URL
  try {
    url = new URL(sender.url)
  } catch {
    return false
  }
  return (
    url.protocol === 'chrome-extension:' &&
    url.hostname === extensionId &&
    url.pathname === PANEL_PATH
  )
}

/**
 * Where the person's DevTools switch lives in `chrome.storage.local`: `true` is on, anything else
 * off. Chrome grants `debugger` at install only, so this switch - read by the worker on every use,
 * never taken from a message - is what turns DevTools work on.
 */
export const DEVTOOLS_KEY = 'dd-agent/devtools'
