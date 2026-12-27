import type { LanguageModel } from 'ai'
import { host } from '#app-host'
import { anthropic } from './anthropic.ts'
import { cloudflareGateway } from './cloudflare-gateway.ts'
import { deepseek } from './deepseek.ts'
import type { ProviderDef } from './def.ts'
import { google } from './google.ts'
import { providerFetch, type Fetch } from './http.ts'
import { kimi } from './kimi.ts'
import { local, serverDef } from './local.ts'
import { newServerId, serverEntries, serverRank } from './servers.ts'
import { openai } from './openai.ts'
import { openrouter } from './openrouter.ts'
import { qwen } from './qwen.ts'
import { webllm } from './webllm.ts'
import {
  isServerProvider,
  kindOf,
  serverProvider,
  type Credential,
  type Listing,
  type ProviderId,
  type ProviderKind,
  type ServerProviderId,
} from './types.ts'

export type { ProviderDef } from './def.ts'

/** Every kind of provider, by its id: one module each (`providers/<id>.ts`). */
const KINDS: Record<ProviderKind, ProviderDef> = {
  google,
  anthropic,
  openai,
  openrouter,
  deepseek,
  qwen,
  kimi,
  'cloudflare-gateway': cloudflareGateway,
  local,
  webllm,
}

/** Each of the person's servers' `ProviderDef`, made once per id. */
const servers = new Map<ServerProviderId, ProviderDef>()

/**
 * Every provider, by id: each built-in one, the `local` kind (the template of "Your server"),
 * and every one of the person's servers, `local:<id>` - looked up on demand (`serverDef`), so a
 * server is a provider as soon as its id is named, with the name the settings give it.
 */
export const PROVIDERS = new Proxy(KINDS, {
  get(target, key) {
    if (typeof key === 'string' && isServerProvider(key)) {
      let def = servers.get(key)
      if (!def) {
        def = serverDef(key)
        servers.set(key, def)
      }
      return def
    }
    return Reflect.get(target, key)
  },
}) as Record<ProviderKind | ServerProviderId, ProviderDef>

/**
 * The order of the picker - the kinds this build offers: "Chat on this device" only where its
 * host has it (`AppHost.features.deviceChat`). `local` stands for the person's servers: in a
 * list of providers they take its place, in the order the person added them (`orderProviders`).
 */
export const PROVIDER_ORDER: ProviderKind[] = (
  [
    'google',
    'anthropic',
    'openai',
    'openrouter',
    'deepseek',
    'qwen',
    'kimi',
    'cloudflare-gateway',
    'local',
    'webllm',
  ] satisfies ProviderKind[]
).filter((id) => id !== 'webllm' || (host.features.deviceChat && host.deviceChat !== undefined))

/**
 * Providers in the picker's order: the built-in ones by `PROVIDER_ORDER`, the person's servers in
 * the place of `local`, in the order of their list (`serverRank`). One this build does not offer
 * is left out.
 */
export const orderProviders = (ids: Iterable<ProviderId>): ProviderId[] => {
  const at = (id: ProviderId) => PROVIDER_ORDER.indexOf(kindOf(id))
  return [...new Set(ids)]
    .filter((id) => at(id) >= 0)
    .sort(
      (a, b) =>
        at(a) - at(b) ||
        (isServerProvider(a) && isServerProvider(b)
          ? serverRank(a) - serverRank(b) || a.localeCompare(b)
          : 0),
    )
}

/** Read a provider's models with a credential (= check the key). Throws a ProviderError. */
export const listModels = (
  provider: ProviderId,
  credential: Credential,
  fetchImpl: Fetch = providerFetch,
  now = Date.now(),
): Promise<Listing> => PROVIDERS[provider].list(credential, fetchImpl, now)

/** The AI SDK chat model of an id, from the credential (its SDK is a lazy chunk). */
export const buildModel = (
  provider: ProviderId,
  modelId: string,
  credential: Credential,
): Promise<LanguageModel> => PROVIDERS[provider].chat(modelId, credential)

/** A row of a list of providers: a provider, or "Add a server" (a new one of the person's). */
export type ProviderRowId = ProviderId | 'add-server'

/**
 * The rows of the providers' lists (the start screen, Settings → Providers): every built-in kind,
 * and in the place of `local` each of the person's servers (connected, in their order) and then
 * "Add a server".
 */
export const providerRows = (connected: readonly ProviderId[]): ProviderRowId[] =>
  PROVIDER_ORDER.flatMap((kind): ProviderRowId[] =>
    kind === 'local'
      ? [...orderProviders(connected.filter(isServerProvider)), 'add-server']
      : [kind as ProviderId],
  )

/** A new one of the person's servers: an id no server of the list has. */
export const newServerProvider = (): ServerProviderId =>
  serverProvider(newServerId(serverEntries().map((s) => s.id)))
