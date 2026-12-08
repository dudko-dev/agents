import type { Backend, BackendKind, Billing } from './registry.ts'

/**
 * What the person's own words ask of a backend: a model family they name ("flux", "через nano
 * banana"), a kind ("local", "on this device", "на моём сервере") or that it be free. Read from
 * the person's message of the run (the run's goal), never from the model's text. Matched in
 * lower case, Latin and Cyrillic spellings.
 */

interface Family {
  key: string
  /** What the person may write. */
  words: readonly string[]
  /** Which backends are of the family (by label and model id, lower case). */
  is: (text: string) => boolean
}

const has =
  (...parts: string[]) =>
  (text: string) =>
    parts.some((p) => text.includes(p))

/** Families of image models a person names; a name the registry lacks is still a wish. */
export const IMAGE_FAMILIES: readonly Family[] = [
  { key: 'flux', words: ['flux', 'флюкс', 'флакс', 'флюx'], is: has('flux') },
  { key: 'sana', words: ['sana'], is: has('sana') },
  { key: 'janus', words: ['janus', 'янус'], is: has('janus') },
  { key: 'lcm', words: ['lcm', 'dreamshaper'], is: has('lcm', 'dreamshaper') },
  {
    key: 'nano-banana',
    words: ['nano banana', 'nano-banana', 'nanobanana', 'нано банан', 'нанобанан'],
    is: (t) => t.includes('nano banana') || /gemini[^ ]*image/.test(t),
  },
  {
    key: 'gpt-image',
    words: ['gpt image', 'gpt-image', 'dall-e', 'dalle', 'дали', 'далли'],
    is: has('gpt-image', 'gpt image', 'dall-e', 'dalle'),
  },
  { key: 'imagen', words: ['imagen'], is: has('imagen') },
  {
    key: 'stable-diffusion',
    words: ['stable diffusion', 'sdxl', 'стейбл диффуз'],
    is: has('stable-diffusion', 'stable diffusion', 'sdxl', 'sd-turbo', 'sd3'),
  },
  { key: 'midjourney', words: ['midjourney', 'миджорни'], is: has('midjourney') },
  { key: 'seedream', words: ['seedream'], is: has('seedream') },
  { key: 'qwen-image', words: ['qwen image', 'qwen-image'], is: has('qwen-image', 'qwen image') },
  { key: 'recraft', words: ['recraft'], is: has('recraft') },
  { key: 'ideogram', words: ['ideogram'], is: has('ideogram') },
]

const DEVICE_WORDS =
  /локальн|на (этом |моём |моем )?(устройств|девайс|компьютер|ноутбук)|офлайн|оффлайн|\blocal(ly)?\b|on[- ](this |my |the )?device|on-device|offline|in (the|this|my) browser|в браузере/
const SERVER_WORDS = /(мо[её]м|сво[её]м) сервер|(my|own) server|ollama|lm studio|comfyui/
const FREE_WORDS =
  /бесплатн|без (квоты|оплаты|денег)|не трат|(?<!feel )\bfree\b|no quota|without paying/

export interface Wish {
  /** The families named (keys of `IMAGE_FAMILIES`). */
  families: string[]
  /** The kinds named: `device` for "local" / "on this device", `server` for "my server". */
  kinds: BackendKind[]
  /** Billing asked for: `free` when the person said it. */
  billing?: Billing
  /** The words as the person wrote them, for the model's message. */
  said: string[]
}

/** What the person's words ask of an image model; undefined when they ask nothing of it. */
export const imageWishOf = (text: string | undefined): Wish | undefined => {
  const t = (text ?? '').toLowerCase()
  if (!t.trim()) return undefined
  const families: string[] = []
  const said: string[] = []
  for (const f of IMAGE_FAMILIES) {
    const word = f.words.find((w) => t.includes(w))
    if (word) {
      families.push(f.key)
      said.push(word)
    }
  }
  const kinds: BackendKind[] = []
  const device = DEVICE_WORDS.exec(t)
  if (device) {
    kinds.push('device')
    said.push(device[0])
  }
  const server = SERVER_WORDS.exec(t)
  if (server) {
    kinds.push('server')
    said.push(server[0])
  }
  // "local" also covers the person's own server (Ollama is "local" to many).
  if (device && /локальн|\blocal/.test(device[0]) && !kinds.includes('server')) kinds.push('server')
  const free = FREE_WORDS.exec(t)
  if (free) said.push(free[0])
  if (!families.length && !kinds.length && !free) return undefined
  return { families, kinds, ...(free ? { billing: 'free' as const } : {}), said }
}

/** The family keys a backend belongs to. */
export const familiesOf = (backend: Pick<Backend, 'label' | 'modelId'>): string[] => {
  const text = `${backend.label} ${backend.modelId}`.toLowerCase()
  return IMAGE_FAMILIES.filter((f) => f.is(text)).map((f) => f.key)
}

/** Whether a backend is what the wish asks for (every part of it that was said). */
export const satisfies = (backend: Backend, wish: Wish): boolean =>
  (wish.families.length === 0 || familiesOf(backend).some((f) => wish.families.includes(f))) &&
  (wish.kinds.length === 0 || wish.kinds.includes(backend.kind)) &&
  (wish.billing === undefined || backend.billing === wish.billing)

/** The names a person (or an option they picked) may call a backend by. */
export const namesOf = (backend: Pick<Backend, 'label' | 'modelId'>): string[] => {
  const names = [backend.label.toLowerCase(), backend.modelId.toLowerCase()]
  for (const key of familiesOf(backend)) {
    const f = IMAGE_FAMILIES.find((x) => x.key === key)
    if (f) names.push(...f.words.filter((w) => w.length >= 4))
  }
  return [...new Set(names.filter(Boolean))]
}
