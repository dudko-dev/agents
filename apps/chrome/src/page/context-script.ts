import { focusEntries } from '@dudko.dev/agent-web-ui'
import { CONTEXT_CHANNEL, MAX_SELECTION_CHARS } from './context-shared.ts'

/**
 * The page-context content script: registered by the service worker only while the person shares
 * the selection or the focused element (Settings → Share with each message; both off by default),
 * on the sites the extension may read. It tells the side panel what is selected and what has the
 * focus in this tab - the element's role, label and type, NEVER a field's value (`focusEntries`
 * with `includeValues: false`) - and nothing else. The panel keeps the latest per tab and passes it
 * with the next message, as quoted data.
 */

let timer: ReturnType<typeof setTimeout> | undefined

const report = () => {
  timer = undefined
  const selection = (getSelection()?.toString() ?? '').trim()
  let active: Element | null = document.activeElement
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement
  const focus = focusEntries({ document: { activeElement: active as never } }, false)
  try {
    void chrome.runtime
      .sendMessage({
        channel: CONTEXT_CHANNEL,
        v: 1,
        selection: selection.slice(0, MAX_SELECTION_CHARS),
        focus: {
          role: focus['focus.role'] ?? '',
          label: focus['focus.label'] ?? '',
          type: focus['focus.type'] ?? '',
        },
      })
      .catch(() => {})
  } catch {
    // The extension was reloaded: this script is an orphan now.
  }
}

const schedule = () => {
  if (timer === undefined) timer = setTimeout(report, 250)
}

const KEY = '__ddAgentContextScript'
if (!(globalThis as Record<string, unknown>)[KEY]) {
  ;(globalThis as Record<string, unknown>)[KEY] = true
  document.addEventListener('selectionchange', schedule)
  document.addEventListener('focusin', schedule, true)
  document.addEventListener('focusout', schedule, true)
  document.addEventListener('visibilitychange', schedule)
  schedule()
}
