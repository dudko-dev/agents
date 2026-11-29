import { estimateTokens } from '@dudko.dev/agent-web'

/**
 * The tokens a text sent to an embedding model counts, ESTIMATED - the core's rule (by kind of
 * character: Latin letters ~2.5 a token, digits and punctuation one each, Cyrillic / Greek ~2
 * characters, CJK and emoji one), which errs high on purpose. "Search by meaning" prices and
 * bounds its work with it (`EMBEDDING_LIMITS.tokensPerMinute`, Settings' estimate), so a text in
 * any script is never under-counted the way "4 characters a token" under-counts Russian or
 * Chinese. A provider's own count, where it gives one, is shown instead of it.
 */
export const embeddingTokens = (text: string): number => estimateTokens(text)
