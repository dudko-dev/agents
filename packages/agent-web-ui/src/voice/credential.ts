/**
 * What a host's `credentials` gave, checked before it is used: a key by itself, not in an object,
 * would be quoted by the engine's own error.
 */
export const credentialOf = (
  given: unknown,
  provider: string,
): { kind: 'token' | 'apiKey'; secret: string } => {
  const { token, apiKey } = (given ?? {}) as { token?: unknown; apiKey?: unknown }
  if (typeof token === 'string') return { kind: 'token', secret: token }
  if (typeof apiKey === 'string') return { kind: 'apiKey', secret: apiKey }
  throw new TypeError(`${provider}: credentials must give { apiKey } or { token }`)
}
