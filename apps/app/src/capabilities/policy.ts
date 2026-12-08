import {
  defaultOf,
  find,
  of,
  type Backend,
  type Capability,
  type CapabilityRegistry,
} from './registry.ts'
import { imageWishOf, namesOf, satisfies, type Wish } from './wishes.ts'

/**
 * The policy over the registry, ENFORCED by the tool wrappers (not only said in a prompt):
 *
 * P1. A paid backend runs only when it is the Settings default and the person's words ask for
 *     nothing else - or the person's words name it - or the person picked it in a question card
 *     in this run (`ledger.ts`: a real click, never the model's text).
 * P2. The person asked for something (a model, "local", "free"): another backend - paid or free -
 *     is not used in its place without that pick. The tool refuses and tells the model to ask
 *     (`ask_user`), naming what IS available.
 * P3. A backend that is not ready never runs: one to download says its size and where the
 *     consent card is (the download itself stays the person's click in Settings).
 * P4. `model` is checked against the registry: an unknown one is refused with the list.
 *
 * Pure. Every rule has a test in `tests/capabilities.test.ts` and a mutation check.
 */

export type Refusal = 'ask' | 'download' | 'setup' | 'unknown'

export type UseDecision =
  | {
      ok: true
      backend: Backend
      /** Chosen by the person's words (no `model` given): the tool's result says so. */
      byWish?: true
    }
  | { ok: false; need: Refusal; message: string }

export interface UseContext {
  /** The `model` the call names (an id, a model id or a label), if any. */
  requested?: string
  /** The person's message of this run. */
  goal: string
  /** The options the person picked in this run's question cards. */
  choices: readonly string[]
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

const readyList = (reg: CapabilityRegistry, capability: Capability): string => {
  const ready = of(reg, capability).filter((b) => b.state.s === 'ready')
  return ready.length ? ready.map(backendLine).join('; ') : 'none'
}

/** Whether the person picked this backend in a question card of this run. */
export const personPicked = (backend: Backend, choices: readonly string[]): boolean => {
  const names = namesOf(backend)
  return choices.some((c) => {
    const text = c.toLowerCase()
    return names.some((n) => text.includes(n))
  })
}

const wishOf = (capability: Capability, goal: string): Wish | undefined =>
  capability === 'image' ? imageWishOf(goal) : undefined

/** What the person asked for, and how it stands, in words for the model. */
const wishWords = (reg: CapabilityRegistry, capability: Capability, wish: Wish): string => {
  const matches = of(reg, capability).filter((b) => satisfies(b, wish))
  const asked = `The person asked for "${wish.said.join(', ')}"`
  if (!matches.length) return `${asked}, and there is no such model here.`
  return `${asked}: ${matches.map(backendLine).join('; ')}.`
}

/** Decide whether a call may run, and on which backend. */
export const decideUse = (
  reg: CapabilityRegistry,
  capability: Capability,
  ctx: UseContext,
): UseDecision => {
  const wish = wishOf(capability, ctx.goal)
  let backend: Backend | undefined
  let byWish = false
  if (ctx.requested !== undefined && ctx.requested.trim()) {
    backend = find(reg, capability, ctx.requested)
    // P4.
    if (!backend)
      return {
        ok: false,
        need: 'unknown',
        message: `There is no model "${ctx.requested}". Available now: ${readyList(reg, capability)}. Pass one of these ids as model, or leave model out for the Settings default.`,
      }
  } else {
    // The person's words name what to use: the best ready match (free first, then the default).
    const matches = wish
      ? of(reg, capability).filter((b) => b.state.s === 'ready' && satisfies(b, wish))
      : []
    const best = [...matches].sort(
      (a, b) =>
        Number(a.billing === 'paid') - Number(b.billing === 'paid') ||
        Number(b.isDefault) - Number(a.isDefault),
    )[0]
    backend = best ?? defaultOf(reg, capability)
    byWish = Boolean(best)
    if (!backend)
      return {
        ok: false,
        need: 'setup',
        message: `No model is chosen for this in Settings. Available now: ${readyList(reg, capability)}.`,
      }
  }
  // P3.
  if (backend.state.s !== 'ready') {
    const need = backend.state.s === 'unavailable' ? 'setup' : 'download'
    return {
      ok: false,
      need,
      message:
        need === 'download'
          ? `${backend.label} is ${stateWords(backend)}. Nothing was made. Tell the person it is not on this device yet and that they can download it in Settings → Images → On this device (a card there names the size and the licence before anything is downloaded); do not use another model instead without asking them. Available now: ${readyList(reg, capability)}.`
          : `${backend.label} ${stateWords(backend)}. Nothing was made. Say so; available now: ${readyList(reg, capability)}.`,
    }
  }
  const picked = personPicked(backend, ctx.choices)
  // P2.
  if (wish && !satisfies(backend, wish) && !picked)
    return {
      ok: false,
      need: 'ask',
      message: `${wishWords(reg, capability, wish)} Nothing was made. Do not use ${backend.label} (${backend.billing === 'paid' ? "paid with the key's quota" : 'free'}) in its place on your own: say plainly what is and is not available, then ask the person with ask_user, one option per model they may want, each label naming the model and whether it is paid or free. Call generate_image again with model set to their pick only after they picked it.`,
    }
  // P1.
  const named = Boolean(wish && satisfies(backend, wish))
  if (backend.billing === 'paid' && !backend.isDefault && !named && !picked)
    return {
      ok: false,
      need: 'ask',
      message: `${backend.label} is paid with the key's quota and is not the model chosen in Settings. Nothing was made. Ask the person with ask_user first (its label naming ${backend.label} and that it is paid), or use the Settings default.`,
    }
  return byWish ? { ok: true, backend, byWish: true } : { ok: true, backend }
}
