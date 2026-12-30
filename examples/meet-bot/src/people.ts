import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

/**
 * Who asks. A SECURITY BOUNDARY: everyone has a token of their own, of which the server knows the
 * SHA-256 only. Tokens are made by `pnpm token` (256 random bits), so a plain hash is enough: there
 * is nothing to guess.
 */

export type Caller =
  /** Sends links, sees and ends the calls that are theirs. */
  | { kind: 'person'; id: string }
  /** Sees which calls run and ends them; reads nothing of them. */
  | { kind: 'operator'; id: string }
  /** Hands links on (an e-mail receiver) for the people it is configured for; nothing else. */
  | { kind: 'receiver'; id: string; for: readonly string[] }

export interface KnownCaller {
  caller: Caller
  tokenSha256: string
}

const TOKEN = /^mb_[A-Za-z0-9_-]{43}$/
export const newToken = (): string => `mb_${randomBytes(32).toString('base64url')}`
export const hashOf = (token: string): string => createHash('sha256').update(token).digest('hex')

export type Authenticate = (authorization: string | undefined) => Caller | undefined

export const createAuthenticate = (known: readonly KnownCaller[]): Authenticate => {
  const hashes = known.map(({ caller, tokenSha256 }) => ({
    caller,
    hash: Buffer.from(tokenSha256, 'hex'),
  }))
  return (authorization) => {
    const token = /^Bearer (\S+)$/i.exec(authorization ?? '')?.[1]
    if (!token || !TOKEN.test(token)) return undefined
    const given = Buffer.from(hashOf(token), 'hex')
    let found: Caller | undefined
    for (const { caller, hash } of hashes) if (timingSafeEqual(hash, given)) found = caller
    return found
  }
}
