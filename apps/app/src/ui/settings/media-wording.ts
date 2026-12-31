import type { MessageKey } from '../../i18n/en.ts'
import { isGatewayProvider, isServerProvider, type ProviderId } from '../../providers/types.ts'
import type { MediaMaker } from '../../models/maker.ts'

export { mediaMakerOf, type MediaMaker } from '../../models/maker.ts'

/** Settings → Images' lead, by who makes the pictures (`off`: nobody yet - every way is named). */
export const IMAGE_LEAD: Record<MediaMaker | 'off', MessageKey> = {
  provider: 'img.lead',
  gateway: 'img.leadGateway',
  server: 'img.leadServer',
  device: 'img.leadDevice',
  off: 'img.leadOff',
}

/** "Ask me"'s note: what generating costs, by who makes the picture. */
export const IMAGE_ASK_NOTE: Record<MediaMaker, MessageKey> = {
  provider: 'img.picturesNote',
  gateway: 'img.picturesNoteGateway',
  server: 'img.picturesNoteServer',
  device: 'img.picturesNoteDevice',
}

/**
 * Read aloud by a provider's voice: where the text goes - with the key, to the person's server,
 * or through their gateway.
 */
export const readSendsKey = (provider: ProviderId): MessageKey =>
  isServerProvider(provider)
    ? 'voice.readSendsServer'
    : isGatewayProvider(provider)
      ? 'voice.readSendsGateway'
      : 'voice.readSends'

/**
 * Dictation through a provider, as "Recognised by" names it: a cloud provider with the person's
 * key; their gateway by itself - it has an address and tokens, no key of a provider.
 */
export const sttEngineKey = (provider: ProviderId): MessageKey =>
  isGatewayProvider(provider) ? 'voice.engineGateway' : 'voice.engineProvider'

/** Speech to text by a provider: where the recording goes. */
export const sttSendsKey = (provider: ProviderId): MessageKey =>
  isGatewayProvider(provider) ? 'voice.sttSoundGateway' : 'voice.sttSound'
