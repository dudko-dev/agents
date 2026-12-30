/**
 * The address of a meeting, the one thing that decides where the bot's signed-in browser goes. A
 * SECURITY BOUNDARY: the link comes from outside (a request to the gateway, later an e-mail), so it
 * is matched whole, never parsed and repaired, and the browser is given an address built here from
 * the meeting's code alone.
 *
 * Accepted: `https://meet.google.com/abc-defg-hij`, with the query a browser's address bar adds
 * (`?authuser=0`), which is dropped. Refused: another scheme, host or port, a user name, a fragment,
 * other pages of Meet (`/lookup/...`, `/new`), anything before or after.
 */
const MEETING =
  /^https:\/\/meet\.google\.com\/([a-z]{3}-[a-z]{4}-[a-z]{3})(?:\?[A-Za-z0-9_=&.-]{0,200})?$/

export interface Meeting {
  /** `abc-defg-hij`. Whoever has it can ask to join: keep it out of logs. */
  code: string
  url: string
}

/** The meeting a link names, or undefined when it is not exactly a meeting's link. */
export const meetingOf = (link: unknown): Meeting | undefined => {
  const code = typeof link === 'string' ? MEETING.exec(link)?.[1] : undefined
  return code ? { code, url: `https://meet.google.com/${code}` } : undefined
}
