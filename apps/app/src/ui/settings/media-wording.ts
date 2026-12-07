import type { MessageKey } from '../../i18n/en.ts'
import { isServerProvider, type ProviderId } from '../../providers/types.ts'
import type { MediaMaker } from '../../models/maker.ts'

export { mediaMakerOf, type MediaMaker } from '../../models/maker.ts'

/** Settings → Images' lead, by who makes the pictures (`off`: nobody yet - every way is named). */
export const IMAGE_LEAD: Record<MediaMaker | 'off', MessageKey> = {
  provider: 'img.lead',
  server: 'img.leadServer',
  device: 'img.leadDevice',
  off: 'img.leadOff',
}

/** "Ask me"'s note: what generating costs, by who makes the picture. */
export const IMAGE_ASK_NOTE: Record<MediaMaker, MessageKey> = {
  provider: 'img.picturesNote',
  server: 'img.picturesNoteServer',
  device: 'img.picturesNoteDevice',
}

/** Read aloud by a provider's voice: where the text goes - with the key, or to the person's server. */
export const readSendsKey = (provider: ProviderId): MessageKey =>
  isServerProvider(provider) ? 'voice.readSendsServer' : 'voice.readSends'
