// The operator token is bound to the executor it was saved for: the vault keeps ONE record, the
// address and the token together, and the token is handed out only for that exact origin
// (scheme, host and port). The address in localStorage is a convenience any script of this origin
// could change - so an address there that is not the record's is never sent the saved token: the
// person enters the token for it again, or connects to the saved address. Pure (no vault, no DOM):
// tests/binding.test.ts.

export interface SavedConnection {
  url: string
  token: string
}

/** The origin of an address, or undefined when it is not one. */
export const originOf = (url: string): string | undefined => {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.origin : undefined
  } catch {
    return undefined
  }
}

/** The saved token, when `url` is the exact origin it was saved for; otherwise nothing. */
export const tokenForAddress = (
  saved: SavedConnection | undefined,
  url: string,
): string | undefined => {
  if (!saved?.token) return undefined
  const a = originOf(saved.url)
  const b = originOf(url)
  return a !== undefined && a === b ? saved.token : undefined
}

/** The vault's record, as stored (JSON of { url, token }); anything else is no record. */
export const parseConnection = (raw: string | undefined | null): SavedConnection | undefined => {
  if (!raw) return undefined
  try {
    const v = JSON.parse(raw) as unknown
    if (
      typeof v === 'object' &&
      v !== null &&
      typeof (v as SavedConnection).url === 'string' &&
      typeof (v as SavedConnection).token === 'string' &&
      (v as SavedConnection).token &&
      originOf((v as SavedConnection).url)
    ) {
      return { url: (v as SavedConnection).url, token: (v as SavedConnection).token }
    }
  } catch {
    // a bare token of an older Studio: bound to nothing, so not used
  }
  return undefined
}

export const serializeConnection = (c: SavedConnection): string =>
  JSON.stringify({ url: c.url, token: c.token })

/**
 * What the Studio does with a saved connection when it opens: connect to the SAVED address (the
 * address in localStorage is the same origin, or there is none), or ask - the address there is
 * another one, and the token is not sent to it.
 */
export const startupDecision = (
  saved: SavedConnection | undefined,
  storedUrl: string | undefined,
):
  | { kind: 'connect'; url: string; token: string }
  | { kind: 'ask'; url: string }
  | { kind: 'none' } => {
  if (!saved) return { kind: 'none' }
  if (storedUrl === undefined || tokenForAddress(saved, storedUrl) !== undefined) {
    return { kind: 'connect', url: saved.url, token: saved.token }
  }
  return { kind: 'ask', url: storedUrl }
}
