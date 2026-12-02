import { createMessageHandler } from './worker.ts'
import type { ChromeLike } from './handlers.ts'
import type { PageChromeLike } from './page-handlers.ts'
import { DEVTOOLS_KEY } from './protocol.ts'
import { WEBMCP_KEY } from './webmcp.ts'

/**
 * The extension's service worker: opens the side panel from the toolbar button, and makes the
 * `chrome.*` calls the panel's tools ask for (`protocol.ts`): tabs and windows, and pages - the
 * page agent through `chrome.scripting`, pictures, and DevTools through `chrome.debugger` once the
 * person granted it. Holds no key and no model; its only state is the DevTools sessions it opened
 * (`page-handlers.ts`).
 */

void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {})

/** The page APIs, read when used. */
const page: PageChromeLike = {
  tabs: chrome.tabs as unknown as PageChromeLike['tabs'],
  get scripting() {
    return chrome.scripting as unknown as PageChromeLike['scripting']
  },
  get permissions() {
    return chrome.permissions as unknown as PageChromeLike['permissions']
  },
  get debugger() {
    return (chrome as { debugger?: unknown }).debugger as PageChromeLike['debugger']
  },
  devtoolsOn: async () => (await chrome.storage.local.get(DEVTOOLS_KEY))[DEVTOOLS_KEY] === true,
  webmcpOn: async () => (await chrome.storage.local.get(WEBMCP_KEY))[WEBMCP_KEY] === true,
  tabsQuery: (q) =>
    chrome.tabs.query(q) as unknown as ReturnType<NonNullable<PageChromeLike['tabsQuery']>>,
}

const handle = createMessageHandler(chrome as unknown as ChromeLike, chrome.runtime.id, page)

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const answer = handle(message, sender)
  if (!answer) return false
  void answer.then(sendResponse)
  // Answered asynchronously: keep the channel open.
  return true
})
