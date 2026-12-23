// Whether this window may be loaded again now without the person losing something: part of what the
// service worker is told when it asks a window which build it is (`switch/which-build.ts`).

/**
 * What on the page a reload would throw away. Of the chat: attachments on the message, also while
 * they are being read, messages typed during a run and not delivered, a recording, dictation being
 * heard or written down, an approval or a question waiting for an answer. Anywhere: an open dialog,
 * a password typed.
 */
const UNSENT = [
  '.awr-composer2 .awr-files',
  '.awr-composer2[data-reading]',
  '.awr-queued',
  '.awr-recording',
  '.awr-micbox.is-on',
  '.awr-micbox.is-busy',
  '.awr-approval',
  '.awr-question',
  '.awr-elicit',
  'dialog[open]',
  '[role="dialog"]',
  '[role="alertdialog"]',
].join(', ')

/** How long after a run its chat is given to be saved. */
export const SAVE_GRACE_MS = 5000

const holds = new Set<() => boolean>()

/** While `holding` says so, this window is not to be loaded again. */
export const holdReload = (holding: () => boolean): (() => void) => {
  holds.add(holding)
  return () => {
    holds.delete(holding)
  }
}

/** Text typed and not sent: any text area, a password, the field the person is in. */
const typed = (doc: Document): boolean =>
  Array.from(
    doc.querySelectorAll<HTMLTextAreaElement | HTMLInputElement>('textarea, input[type=password]'),
  ).some((field) => field.value.trim() !== '') ||
  (doc.activeElement?.matches('input:is([type=text], [type=search], [type=url], :not([type]))') ===
    true &&
    (doc.activeElement as HTMLInputElement).value.trim() !== '')

/** False wherever it cannot be told. */
export const mayReload = (doc: Document = document): boolean => {
  try {
    if (doc.querySelector(UNSENT) !== null || typed(doc)) return false
    for (const holding of holds) if (holding()) return false
    return true
  } catch {
    return false
  }
}
