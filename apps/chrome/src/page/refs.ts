/**
 * Element refs and documents, pure and without imports (the worker's schemas and the page agent
 * both use them). Each document a tab shows gets a tag from the page agent; every ref carries it.
 */

/**
 * A document's tag: made once per document by the page agent (its isolated world is new for each
 * document the tab shows), carried in every ref of that document and named on consent cards.
 */
export const DOC_TAG = /^[a-z0-9]{5}$/

/** A ref as the snapshot writes it: `e12-k3f9q` - the element's number and its document's tag. */
export const REF_PATTERN = /^e([1-9][0-9]{0,6})-([a-z0-9]{5})$/

export const refText = (n: number, doc: string): string => `e${n}-${doc}`

/**
 * Whether a ref belongs to the document shown now: an unknown shape is refused, and a ref of an
 * EARLIER document (the tab navigated or reloaded since the snapshot) is refused as such - never
 * looked up, so it can never name an element of the page shown now.
 */
export const refProblem = (ref: string, doc: string): string | undefined => {
  const m = REF_PATTERN.exec(ref)
  if (!m) return `${ref} is not a ref of page_snapshot (like "e12-${doc}")`
  if (m[2] !== doc)
    return `${ref} is from a page this tab no longer shows (it navigated or reloaded since that snapshot): nothing was done. The page changed - take a new page_snapshot and use its refs`
  return undefined
}

/** A fresh document tag (`DOC_TAG`), from the platform's random source. */
export const newDocTag = (random: (bytes: Uint8Array<ArrayBuffer>) => unknown): string => {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789'
  const bytes = new Uint8Array(5)
  random(bytes)
  return Array.from(bytes, (b) => alphabet[b % 36]).join('')
}
