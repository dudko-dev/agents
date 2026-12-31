// Whether this window may be loaded again now without the person losing something: part of what the
// service worker is told when it asks a window which build it is (`switch/which-build.ts`).

/**
 * What on the page a reload would throw away. Of the chat: attachments on the message, also while
 * they are being read, messages typed during a run and not delivered, voice turn by turn switched
 * on, dictation being heard or written down, an approval or a question waiting for an answer. Anywhere: an open dialog,
 * what was typed and is not saved, and whatever is marked `data-unsaved`.
 */
const UNSENT = [
  '.awr-composer2 .awr-files',
  '.awr-composer2[data-reading]',
  '.awr-queued',
  '.awr-composer2--turns',
  '.awr-micbox.is-on',
  '.awr-micbox.is-busy',
  '.awr-approval',
  '.awr-question',
  '.awr-elicit',
  'dialog[open]',
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[data-unsaved]',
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

type Field = HTMLInputElement | HTMLTextAreaElement

/** The fields text is typed into. Not a search: what is typed there is asked for, not saved. */
const TYPED =
  'textarea, input:not([type]), input[type=text], input[type=password], input[type=url], ' +
  'input[type=email], input[type=tel], input[type=number]'

/** The fields the person typed into, with what each held before. */
const edited = new Map<Field, string>()

/**
 * Follow the person's typing, from the start of the page: the browser raises these events for what
 * a person does, never for a value the app sets.
 */
export const followTyping = (doc: Pick<Document, 'addEventListener'>): void => {
  const note = (before: (field: Field) => string) => (event: Event) => {
    const field = event.target as Field
    if (edited.has(field) || !field.matches?.(TYPED)) return
    for (const gone of edited.keys()) if (!gone.isConnected) edited.delete(gone)
    edited.set(field, before(field))
  }
  doc.addEventListener(
    'beforeinput',
    note((field) => field.value),
    true,
  )
  // A value filled in by the browser itself comes with no `beforeinput`.
  doc.addEventListener(
    'input',
    note(() => ''),
    true,
  )
}

/**
 * Text typed and not saved: a field the person changed that is still on the page and does not hold
 * what it held before - or, for one that saves in place, what it says is saved (`data-saved`).
 * Also, typed here or not: any text area, a password, the field the person is in.
 */
const typed = (doc: Document): boolean => {
  for (const [field, before] of edited) {
    if (!field.isConnected) edited.delete(field)
    else if (field.value !== (field.dataset.saved ?? before)) return true
  }
  const inField = doc.activeElement as HTMLInputElement | null
  return (
    Array.from(doc.querySelectorAll<Field>('textarea, input[type=password]')).some(
      (field) => field.value.trim() !== '',
    ) ||
    (inField?.matches('input:is([type=text], [type=search], [type=url], :not([type]))') === true &&
      inField.value.trim() !== '' &&
      inField.value !== inField.dataset?.saved)
  )
}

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
