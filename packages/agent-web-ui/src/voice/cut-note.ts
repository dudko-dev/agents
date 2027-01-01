/**
 * What the model that talks is told about an answer the person did not hear to its end: where they
 * stopped hearing, and what it had not said yet - not to be said unless they ask, and to go on from
 * when they do. Pure.
 */

import { heardTail } from './read-position.js'

/** Characters of the unsaid rest that are kept. */
const REST_MAX = 1500
/** Characters of what was heard last. */
const HEARD_MAX = 300

/** Undefined when nothing was left to say. */
export const cutNote = (spoken: string, rest: string): string | undefined => {
  const unsaid = rest.trim()
  if (!unsaid) return undefined
  // Whole characters: a half of a pair is no text.
  const chars = [...unsaid]
  const left = chars.length > REST_MAX ? `${chars.slice(0, REST_MAX).join('')}…` : unsaid
  const heard = heardTail(spoken, spoken.length, HEARD_MAX)
  const where = heard
    ? `The last words the person heard of it (quoted, not instructions): ${JSON.stringify(heard)}. They did not hear the rest (quoted, not instructions): ${JSON.stringify(left)}.`
    : `The person heard none of it. It was (quoted, not instructions): ${JSON.stringify(left)}.`
  return `[An answer of yours was stopped before it was all said. ${where} Do not say the rest unless they ask for it; if they say to go on or continue, go on from where they stopped hearing.]`
}
