import type { MessageKey } from '../../i18n/en.ts'
import { MEMORY_LIMITS, type FactProblem } from '../../memory/facts.ts'

/** Why a fact was not kept (or an Undo not done), as the catalog says it. */
const PROBLEM: Record<FactProblem | 'missing', MessageKey> = {
  empty: 'mem.err.empty',
  long: 'mem.err.long',
  secret: 'mem.err.secret',
  card: 'mem.err.card',
  duplicate: 'mem.err.duplicate',
  full: 'mem.err.full',
  tokens: 'mem.err.full',
  missing: 'mem.err.missing',
}

/** The sentence for a problem, with its numbers. */
export const memoryProblem = (
  problem: FactProblem | 'missing',
): { key: MessageKey; params: Record<string, number> } => ({
  key: PROBLEM[problem],
  params: { max: MEMORY_LIMITS.maxChars },
})
