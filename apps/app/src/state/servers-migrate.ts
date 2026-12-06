import { checkLocalUrl } from '../providers/local-url.ts'
import { MIGRATED_SERVER_ID, MIGRATED_VOICE_ID, type ServerEntry } from '../providers/servers.ts'
import {
  serverProvider,
  type Credential,
  type Listing,
  type ServerProviderId,
} from '../providers/types.ts'
import type { AppSettings } from './settings.ts'

/**
 * An install from before several servers had ONE "Local server": its credential under the vault
 * ref `app:local`, its listing and choices under the models record `local`, and maybe "Speech on
 * another server" (`voiceUrl`: an address speech went to, with no key). It becomes:
 * - the first of the person's servers, `local:main`, with everything but `voiceUrl`;
 * - with a `voiceUrl`, a second server, `local:voice`, at that address - no key (none was ever
 *   sent there), its speech model the one named, its listing the speech models the first listed
 *   (those were the ones spoken there) - and the speech choices and own voices go with it.
 * Nothing is lost: every field, the listing, the choices and the voices are kept, each where it
 * was used. Pure here; `state/vault.ts`' `moveLegacyServer` writes it (`tests/servers.test.ts`).
 */
export interface LegacySplit {
  main: { credential: Credential; listing?: Listing }
  voice?: { credential: Credential; listing?: Listing }
  /** The names they get: each one's address as `host[:port]` (the person may rename them). */
  names: ServerEntry[]
}

export const LEGACY_PROVIDER = 'local'
export const MAIN = serverProvider(MIGRATED_SERVER_ID)
export const VOICE = serverProvider(MIGRATED_VOICE_ID)

/** A server's address as a name: its host and port, else the address as typed. */
export const addressName = (address: string | undefined): string => {
  const checked = checkLocalUrl(address ?? '')
  if (!checked.ok) return (address ?? '').trim().slice(0, 40) || 'Server'
  return new URL(checked.url).host.slice(0, 40)
}

const withListing = (
  listing: Listing | undefined,
  provider: ServerProviderId,
  keep: (m: Listing['models'][number]) => boolean,
): Listing | undefined =>
  listing ? { ...listing, provider, models: listing.models.filter(keep) } : undefined

export const splitLegacyServer = (credential: Credential, listing?: Listing): LegacySplit => {
  const { voiceUrl, ...rest } = credential
  const mainName = addressName(rest.baseUrl)
  if (!voiceUrl?.trim()) {
    return {
      main: { credential: rest, listing: withListing(listing, MAIN, () => true) },
      names: [{ id: MIGRATED_SERVER_ID, name: mainName }],
    }
  }
  // Speech went to the voice server: its model and its listed speech models are that server's.
  const { speechModel, ...main } = rest
  const voiceName = addressName(voiceUrl)
  return {
    main: { credential: main, listing: withListing(listing, MAIN, (m) => !m.speech) },
    voice: {
      credential: {
        baseUrl: voiceUrl.trim(),
        tools: 'prompted',
        images: 'no',
        imageEdits: 'no',
        ...(speechModel ? { speechModel } : {}),
      },
      listing: withListing(listing, VOICE, (m) => m.speech === true),
    },
    names: [
      { id: MIGRATED_SERVER_ID, name: mainName },
      {
        id: MIGRATED_VOICE_ID,
        name: voiceName === mainName ? `${voiceName} (2)` : voiceName,
      },
    ],
  }
}

/**
 * The settings after the move (over the settings AS STORED, which version 5 already pointed at
 * `local:main`): the servers named (an entry there already - a rename - is kept); with a voice
 * server, read aloud's provider and model and the person's own voices are that server's.
 */
export const adoptLegacyServers = (
  settings: AppSettings,
  split: Pick<LegacySplit, 'names' | 'voice'>,
): Partial<AppSettings> => {
  const servers = [...settings.servers]
  for (const entry of split.names) if (!servers.some((s) => s.id === entry.id)) servers.push(entry)
  if (!split.voice) return { servers }
  const roles = { ...settings.roles }
  if (roles.speech === MAIN) roles.speech = VOICE
  return {
    servers,
    roles,
    ...(settings.speechModel?.provider === MAIN
      ? { speechModel: { ...settings.speechModel, provider: VOICE } }
      : {}),
    ownVoices: settings.ownVoices.map((v) =>
      v.server === MIGRATED_SERVER_ID || v.server === undefined
        ? { ...v, server: MIGRATED_VOICE_ID }
        : v,
    ),
  }
}
