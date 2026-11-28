import type { Credential, ProviderId } from '../providers/types.ts'

/**
 * Where a provider's credential is kept in the vault (the core's `CredentialStore`: encrypted with
 * a non-extractable AES-GCM key, in IndexedDB). The app's own refs, so the demo's keys on the
 * same origin are neither read nor removed by the app.
 */
export const credentialRef = (provider: ProviderId): string => `app:${provider}`

/** A credential as the vault stores it: its fields as JSON (one string per provider). */
export const encodeCredential = (credential: Credential): string =>
  JSON.stringify({ v: 1, fields: credential })

/** The fields back. A value that is not ours (a bare key) is read as `{ apiKey }`. */
export const decodeCredential = (stored: string | undefined): Credential | undefined => {
  if (!stored) return undefined
  try {
    const parsed = JSON.parse(stored) as { v?: number; fields?: unknown }
    if (parsed?.v === 1 && parsed.fields && typeof parsed.fields === 'object') {
      return Object.fromEntries(
        Object.entries(parsed.fields as Record<string, unknown>).filter(
          (e): e is [string, string] => typeof e[1] === 'string',
        ),
      )
    }
  } catch {
    /* not JSON: a bare key */
  }
  return { apiKey: stored }
}
