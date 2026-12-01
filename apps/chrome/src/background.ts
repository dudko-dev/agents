import { createMessageHandler } from './worker.ts'
import type { ChromeLike } from './handlers.ts'

/**
 * The extension's service worker: opens the side panel from the toolbar button, and makes the
 * `chrome.tabs` / `chrome.windows` calls the panel's tools ask for (`protocol.ts`). Holds no
 * key, no model and no state: everything of the agent runs in the side panel.
 */

void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {})

const handle = createMessageHandler(chrome as unknown as ChromeLike, chrome.runtime.id)

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const answer = handle(message, sender)
  if (!answer) return false
  void answer.then(sendResponse)
  // Answered asynchronously: keep the channel open.
  return true
})
