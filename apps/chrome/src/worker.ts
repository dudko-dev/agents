import { createHandlers, runOp, type ChromeLike } from './handlers.ts'
import type { PageChromeLike } from './page-handlers.ts'
import {
  isOnChannel,
  isPanelSender,
  parseRequest,
  type BrowserResponse,
  type SenderLike,
} from './protocol.ts'

/**
 * The service worker's message handler, apart from `chrome.runtime` so the tests drive it:
 * `undefined` = not ours (another channel: let other listeners answer), else the answer.
 */
export const createMessageHandler = (
  api: ChromeLike,
  extensionId: string,
  page?: PageChromeLike,
) => {
  const handlers = createHandlers(api, page)
  return (message: unknown, sender: SenderLike): Promise<BrowserResponse> | undefined => {
    if (!isOnChannel(message)) return undefined
    if (!isPanelSender(sender, extensionId))
      return Promise.resolve({ ok: false, error: 'not allowed from this sender' })
    const parsed = parseRequest(message)
    if (!parsed.ok) return Promise.resolve(parsed)
    return runOp(handlers, parsed.op, parsed.args, sender.documentId)
  }
}
