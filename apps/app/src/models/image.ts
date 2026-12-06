import { PROVIDERS } from '../providers/registry.ts'
import type { DeviceModelId } from '../device-models/models.ts'
import type { ModelInfo, ProviderId } from '../providers/types.ts'

/** The models of a listing that make images (none for a provider that has no image factory). */
export const imageModels = (provider: ProviderId, models: readonly ModelInfo[]): ModelInfo[] => {
  const images = PROVIDERS[provider].image
  return images ? models.filter((m) => images.is(m)) : []
}

const compare = (a: number[], b: number[]): number => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (b[i] ?? 0) - (a[i] ?? 0)
    if (d !== 0) return d
  }
  return 0
}

export interface ImagePick {
  model: ModelInfo
  /** The person chose it (else the app did). */
  chosen: boolean
}

/**
 * The image model of a provider, from its listing: the person's choice while the listing has it,
 * else the provider's best default (`ProviderDef.image.rank`). Pure - the same listing gives the
 * same pick. Undefined when the provider makes no images here or the key lists no image model.
 */
export const pickImageModel = (
  provider: ProviderId,
  models: readonly ModelInfo[],
  override?: string,
): ImagePick | undefined => {
  const images = PROVIDERS[provider].image
  if (!images) return undefined
  const candidates = imageModels(provider, models)
  const chosen = override ? candidates.find((m) => m.id === override) : undefined
  if (chosen) return { model: chosen, chosen: true }
  const best = [...candidates].sort(
    (a, b) => compare(images.rank(a), images.rank(b)) || a.id.localeCompare(b.id),
  )[0]
  return best ? { model: best, chosen: false } : undefined
}

/**
 * Whether the image model takes reference pictures with the prompt (the person's photo, "like
 * this"): the provider's word on the model (`ProviderDef.image.references`, from its docs). False
 * without a model or for a provider that makes no images here.
 */
export const imagesTakeReferences = (
  provider: ProviderId | undefined,
  model: ModelInfo | undefined,
): boolean => {
  const images = provider ? PROVIDERS[provider].image : undefined
  return Boolean(images && model && images.is(model) && images.references(model))
}

/** The listings the app has read, by provider (`useListings`' `listings`). */
export type ListingsOf = readonly { provider: ProviderId; models: readonly ModelInfo[] }[]

/**
 * Whether a provider can make images here at all. One that makes them only where its listing has
 * an image model (`ProviderDef.image.onlyListed`: the local server) can when `listings` holds its
 * listing with one - and not before its listing is read.
 */
export const canMakeImages = (provider: ProviderId, listings?: ListingsOf): boolean => {
  const images = PROVIDERS[provider].image
  if (PROVIDERS[provider].capabilities.imageGeneration !== true || !images) return false
  if (!images.onlyListed) return true
  const models = listings?.find((l) => l.provider === provider)?.models ?? []
  return models.some((m) => images.is(m))
}

/**
 * The provider that makes images: none when the person turned images off; their choice while it
 * is connected and can; else the chat's provider when it can; else the first connected one that can.
 */
export const resolveImageProvider = (input: {
  enabled: boolean
  chosen: ProviderId | undefined
  operator: ProviderId | undefined
  connected: readonly ProviderId[]
  /** The connected providers' listings (a provider that makes images only with a listed model). */
  listings?: ListingsOf
}): ProviderId | undefined => {
  if (!input.enabled) return undefined
  const able = input.connected.filter((id) => canMakeImages(id, input.listings))
  if (input.chosen && able.includes(input.chosen)) return input.chosen
  if (input.operator && able.includes(input.operator)) return input.operator
  return able[0]
}

/**
 * Whether the chat models read images, when the listing says: false if any of them is known not
 * to (every stage of a run gets the attachment), true if all are known to, else undefined - the
 * core then decides from the model's family, or tries.
 */
export const readsImages = (models: readonly ModelInfo[]): boolean | undefined =>
  models.some((m) => m.vision === false)
    ? false
    : models.length > 0 && models.every((m) => m.vision === true)
      ? true
      : undefined

/** Who makes the pictures: a connected provider, or the model of pictures on this device. */
export type ImageSource =
  { kind: 'provider'; provider: ProviderId } | { kind: 'device'; model: DeviceModelId }

/**
 * Who makes the pictures, with the model on this device in the choice (`settings.imageEngine`):
 * - images off: nobody;
 * - the device CHOSEN: the device while its model is here and WebGPU gives an adapter (`device`),
 *   else nobody - never a provider instead: the person chose that the description stays here
 *   (as Voice's speech to text on the device: no model, no speech to text);
 * - a provider (the default): `resolveImageProvider`'s pick - and, when no connected provider
 *   makes images, the device where it can (Auto: the device's model is downloaded and runs).
 * `device` is the model only when it can run NOW (downloaded, an adapter, this build's GPU
 * worker) - unknown counts as no.
 */
export const resolveImageSource = (input: {
  enabled: boolean
  engine: 'provider' | 'device'
  chosen: ProviderId | undefined
  operator: ProviderId | undefined
  connected: readonly ProviderId[]
  listings?: ListingsOf
  device: DeviceModelId | undefined
}): ImageSource | undefined => {
  if (!input.enabled) return undefined
  if (input.engine === 'device')
    return input.device ? { kind: 'device', model: input.device } : undefined
  const provider = resolveImageProvider(input)
  if (provider) return { kind: 'provider', provider }
  return input.device ? { kind: 'device', model: input.device } : undefined
}
