import {
  defaultOf,
  find,
  of,
  type Backend,
  type Capability,
  type CapabilityRegistry,
} from './registry.ts'

/**
 * The policy over the registry, ENFORCED by the tool wrappers (not only said in a prompt). No
 * word lists: the chat model maps the person's words - in any language - to a backend of the
 * registry (the per-run state lists them), and says WHOSE choice it is; the code checks that
 * claim against what the person actually did in this run (`ledger.ts`):
 *
 * - `default`: only the Settings default runs. Any other backend is refused (`ask`).
 * - `user-named`: the person named it in their own words; the call quotes them, and the quote
 *   must be in the person's message of this run (case, width and spacing aside) - the model
 *   cannot invent a request. Then any READY backend runs.
 * - `user-picked`: the person picked it in a question card of this run - a REAL answer (not
 *   automatic) whose option names the backend (its id, model id or label).
 * - A backend that is not ready never runs (`download` / `setup`, with what exists); an unknown
 *   id is refused with the list (`unknown`).
 *
 * So a paid backend that is not the default runs only on the person's word or pick. Pure. Every
 * rule has a test in `tests/capabilities.test.ts` and a mutation check.
 */

export type Refusal = 'ask' | 'download' | 'setup' | 'unknown'

/** Whose choice the backend of a call is, as the model says it. */
export type UseChoice = 'default' | 'user-named' | 'user-picked'
export const USE_CHOICES: readonly UseChoice[] = ['default', 'user-named', 'user-picked']

export type UseDecision =
  { ok: true; backend: Backend } | { ok: false; need: Refusal; message: string }

export interface UseContext {
  /** The backend the call names (an id, a model id or a label); absent: the Settings default. */
  requested?: string
  choice: UseChoice
  /** For `user-named`: the person's own words, quoted. */
  quote?: string
  /** What the person wrote in this run (their message, and any sent while it ran). */
  said: readonly string[]
  /** The options the person picked in this run's question cards. */
  choices: readonly string[]
  /** The run has `ask_user` (absent: yes). Off, no refusal tells the model to call it. */
  asks?: boolean
}

/** Where the person downloads or sets up a backend of a capability (the model's words). */
export const SETTINGS_PLACE: Record<Capability, string> = {
  chat: 'Settings → Providers → Chat on this device',
  image: 'Settings → Images → On this device',
  transcription: 'Settings → Voice → Speech to text',
  speech: 'Settings → Voice → Read aloud',
  embeddings: 'Settings → Memory → Search by meaning',
  decisions: 'Settings → Models',
}

const kindWords: Record<Backend['kind'], string> = {
  cloud: 'cloud',
  server: "the person's own server",
  device: 'on this device',
}

const stateWords = (b: Backend): string => {
  switch (b.state.s) {
    case 'ready':
      return 'ready'
    case 'needs-download':
      return `not downloaded (${(b.state.bytes / 1e9).toFixed(1)} GB)`
    case 'downloading':
      return 'downloading now'
    case 'unavailable':
      return `cannot run here: ${b.state.reason}`
  }
}

/** One backend as the model reads it. */
export const backendLine = (b: Backend): string =>
  `${b.id} - ${b.label}: ${kindWords[b.kind]}, ${b.billing === 'paid' ? "PAID (the key's quota)" : 'free'}, ${stateWords(b)}${b.isDefault ? ', the Settings default' : ''}`

const listOf = (reg: CapabilityRegistry, capability: Capability): string => {
  const all = of(reg, capability)
  return all.length ? all.map(backendLine).join('; ') : 'none'
}

/**
 * Text as compared for a quote: Unicode-normalised (NFKC: full-width forms, ligatures), lower
 * case, every run of white space one space, trimmed. Nothing language-specific.
 */
export const normalizeQuote = (text: string): string =>
  text.normalize('NFKC').toLocaleLowerCase().replace(/\s+/gu, ' ').trim()

/** Whether the quote is in something the person wrote in this run. */
export const quoteIsTheirs = (quote: string | undefined, said: readonly string[]): boolean => {
  const q = normalizeQuote(quote ?? '')
  return q.length > 0 && said.some((s) => normalizeQuote(s).includes(q))
}

/** The names an option may call a backend by: its id, model id and label. */
export const namesOf = (b: Pick<Backend, 'id' | 'label' | 'modelId'>): string[] =>
  [...new Set([b.id, b.modelId, b.label].map(normalizeQuote))].filter((n) => n.length >= 2)

/** Whether the person picked this backend in a question card of this run. */
export const personPicked = (backend: Backend, choices: readonly string[]): boolean => {
  const names = namesOf(backend)
  return choices.some((c) => {
    const text = normalizeQuote(c)
    return names.some((n) => text.includes(n))
  })
}

/** Decide whether a call may run, and on which backend. */
export const decideUse = (
  reg: CapabilityRegistry,
  capability: Capability,
  ctx: UseContext,
): UseDecision => {
  const asks = ctx.asks !== false
  const askThem = asks ? 'ask them with ask_user' : 'ask them in your reply'
  const without = asks ? 'without asking them (ask_user)' : 'without asking them in your reply'
  const requested = ctx.requested?.trim()
  const backend = requested ? find(reg, capability, requested) : defaultOf(reg, capability)
  if (!backend)
    return requested
      ? {
          ok: false,
          need: 'unknown',
          message: `There is no model "${requested}". The models: ${listOf(reg, capability)}. Pass one of these ids.`,
        }
      : {
          ok: false,
          need: 'setup',
          message: `No model is chosen for this in Settings. The models: ${listOf(reg, capability)}.`,
        }
  if (backend.state.s !== 'ready') {
    const need = backend.state.s === 'unavailable' ? 'setup' : 'download'
    return {
      ok: false,
      need,
      message:
        need === 'download'
          ? `${backend.label} is ${stateWords(backend)}. Nothing was done. Tell the person it is not on this device yet and that they can download it in ${SETTINGS_PLACE[capability]} (a card there names the size and the licence before anything is downloaded) - offer that; do not use another model in its place ${without}. The models: ${listOf(reg, capability)}.`
          : `${backend.label}: ${stateWords(backend)}. Nothing was done. Say so plainly; do not use another model in its place ${without}. The models: ${listOf(reg, capability)}.`,
    }
  }
  switch (ctx.choice) {
    case 'default':
      if (!backend.isDefault)
        return {
          ok: false,
          need: 'ask',
          message: `${backend.label} is not the model chosen in Settings (${defaultOf(reg, capability)?.label ?? 'none'}). Use it only when the person named it (choice "user-named", quoting their words)${asks ? ' or picked it in ask_user (choice "user-picked")' : ''}; otherwise leave model out.`,
        }
      return { ok: true, backend }
    case 'user-named':
      if (!quoteIsTheirs(ctx.quote, ctx.said))
        return {
          ok: false,
          need: 'ask',
          message: `The quote ${JSON.stringify(ctx.quote ?? '')} is not in what the person wrote in this message. Nothing was made. "user-named" needs their own words, quoted exactly; if they did not name a model, use the default or ${askThem}.`,
        }
      return { ok: true, backend }
    case 'user-picked':
      if (!personPicked(backend, ctx.choices))
        return {
          ok: false,
          need: 'ask',
          message: asks
            ? `The person has not picked ${backend.label} in a question in this run. Nothing was made. Ask them with ask_user first - one option per model, each label naming the model (as in the list) and whether it is paid or free - and call again only after they picked it.`
            : `The person has not picked ${backend.label}. Nothing was made. Use the default, or ask them in your reply and, once they name it, pass choice "user-named" with their words.`,
        }
      return { ok: true, backend }
    default:
      return {
        ok: false,
        need: 'ask',
        message: `choice must be one of ${USE_CHOICES.join(', ')}.`,
      }
  }
}
