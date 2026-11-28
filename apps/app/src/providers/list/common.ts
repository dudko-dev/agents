import '../../zod-config.ts'
import { z } from 'zod'
import { ProviderError } from '../errors.ts'

/**
 * A listing's page, checked: the page's shape must hold (else the answer is not a listing:
 * `bad-response`), and each model in it must - one that does not (a name that is not a string,
 * say) is left out, so nothing but checked strings and numbers reaches the UI.
 */
export const pageOf = <P extends z.ZodType, I extends z.ZodType>(
  page: P,
  item: I,
  body: unknown,
  items: (page: z.infer<P>) => unknown[] | undefined,
): { page: z.infer<P>; items: z.infer<I>[] } => {
  const parsed = page.safeParse(body)
  if (!parsed.success) throw new ProviderError('bad-response')
  const out: z.infer<I>[] = []
  for (const raw of items(parsed.data) ?? []) {
    const one = item.safeParse(raw)
    if (one.success) out.push(one.data)
  }
  return { page: parsed.data, items: out }
}

/** A text a person reads (a model's name): a string, bounded. */
export const name = z.string().min(1).max(200)
/** An id a provider's API takes. */
export const id = z.string().min(1).max(200)
/** A positive count of tokens. */
export const tokens = z.number().int().positive().max(100_000_000)

/** A page is never followed past this many (a cursor that never ends is a bug, not a listing). */
export const MAX_PAGES = 20
