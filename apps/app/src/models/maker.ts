import { isGatewayProvider, isServerProvider, type ProviderId } from '../providers/types.ts'

/**
 * Who makes a picture or reads an answer aloud, as the words about money say it: a cloud
 * provider (billed to the person's key), their Cloudflare AI Gateway (billed by Cloudflare to the
 * account), the person's own server (`local:<id>`: no provider's bill) or a model on this device
 * (free, offline once downloaded). Never "your key" for the last three.
 */
export type MediaMaker = 'provider' | 'gateway' | 'server' | 'device'

/** The maker of a choice in Settings → Images (`''`: images off, nobody). */
export const mediaMakerOf = (choice: ProviderId | 'device' | ''): MediaMaker | undefined =>
  choice === ''
    ? undefined
    : choice === 'device'
      ? 'device'
      : isServerProvider(choice)
        ? 'server'
        : isGatewayProvider(choice)
          ? 'gateway'
          : 'provider'
