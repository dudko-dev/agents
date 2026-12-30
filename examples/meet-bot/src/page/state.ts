/**
 * Where the bot stands with a meeting, read from what Meet's page shows.
 *
 * UNOFFICIAL AND FRAGILE: Google documents none of these words and may change them any day. They are
 * all here, in English (the page is opened in English), so that a change is one edit. Whatever is
 * not recognised is `unknown`, never "in the call".
 */
export type PageState =
  /** The page before the call: a name to give and a button to ask. */
  | 'lobby'
  /** Asked; a person in the call has to let it in. */
  | 'waiting'
  | 'in-call'
  /** Turned down, or nobody answered. */
  | 'refused'
  /** The meeting takes no guests: only a signed-in account may ask. */
  | 'needs-account'
  /** Meet does not let this browser ask, whatever the reason it gives. */
  | 'blocked'
  | 'no-meeting'
  /** It was in the call and is not any more: removed, or the call is over. */
  | 'ended'
  | 'unknown'

export interface PageView {
  url: string
  /** The page's visible text. */
  text: string
  /** The buttons' accessible names. */
  buttons: string[]
}

/** Buttons that send the request (or, where a meeting is open to all, join at once). */
export const JOIN_BUTTONS = /^(ask to join|join now|join anyway)$/i
export const LEAVE_BUTTON = /^leave call$/i
/** Shown while the bot's own microphone is off, whoever turned it off. */
export const MUTED_BUTTON = /^turn on microphone/i

const SAYS: [PageState, RegExp][] = [
  ['ended', /you('ve| have) been removed|you left the (meeting|call)|(call|meeting) has ended/i],
  ['refused', /(denied|declined) your request|no one responded|nobody responded/i],
  ['no-meeting', /check your meeting code|invalid (video call|meeting) (name|code|link)/i],
  ['needs-account', /sign in to join|you need to (be signed|sign) in/i],
  ['blocked', /you can('|’)t join this (video )?(call|meeting)|unusual traffic|not a robot/i],
  [
    'waiting',
    /asking to (be let in|join)|when someone lets you in|wait until a meeting host|waiting for the host/i,
  ],
]

/** In the call, and heard in it. */
export const isHeard = (view: PageView): boolean =>
  pageStateOf(view) === 'in-call' && !view.buttons.some((name) => MUTED_BUTTON.test(name.trim()))

export const pageStateOf = (view: PageView): PageState => {
  let host = ''
  try {
    host = new URL(view.url).host
  } catch {
    /* about:blank and the like */
  }
  if (host === 'accounts.google.com') return 'needs-account'
  if (host !== 'meet.google.com') return 'unknown'
  // First: in the call the text holds other people's words - a chat message "You have been removed"
  // ends nothing.
  if (view.buttons.some((name) => LEAVE_BUTTON.test(name.trim()))) return 'in-call'
  const text = view.text.replace(/’/g, "'")
  for (const [state, words] of SAYS) if (words.test(text)) return state
  if (view.buttons.some((name) => JOIN_BUTTONS.test(name.trim()))) return 'lobby'
  return 'unknown'
}
