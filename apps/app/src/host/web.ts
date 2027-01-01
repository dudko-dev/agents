import { quickAbility, shortlistEntries } from '../device-chat/shortlist.ts'
import type { AppHost } from './types.ts'

/**
 * The web app's host: https://agent.dudko.dev/app/ - everything on, nothing added. The workers are
 * named HERE (and only here), so a build for another host (`APP_HOST`) does not contain them.
 */
export const host: AppHost = {
  name: 'web',
  features: {
    pwa: true,
    deviceChat: true,
    deviceModels: true,
    docTools: true,
    mcpOAuth: true,
    brand: true,
    studio: true,
    paths: true,
    chatsAtOnce: 3,
  },
  workers: {
    pdf: () =>
      new Worker(new URL('../tools/docs/pdf.worker.ts', import.meta.url), { type: 'module' }),
    scan: () =>
      new Worker(new URL('../tools/docs/scan.worker.ts', import.meta.url), { type: 'module' }),
    vectorize: () =>
      new Worker(new URL('../tools/docs/vectorize.worker.ts', import.meta.url), {
        type: 'module',
      }),
    onDeviceModels: () =>
      new Worker(new URL('../device-models/device-models.worker.ts', import.meta.url), {
        type: 'module',
      }),
    onDeviceModelsGpu: () =>
      new Worker(new URL('../device-models/device-models-gpu.worker.ts', import.meta.url), {
        type: 'module',
      }),
  },
  voiceConversation: { load: () => import('../voice-chat/index.ts') },
  deviceChat: {
    load: () => import('../device-chat/index.ts'),
    Setup: () => import('../ui/OnDeviceSetup.tsx'),
    worker: () =>
      new Worker(new URL('../device-chat/device-chat.worker.ts', import.meta.url), {
        type: 'module',
        name: 'on-device-model',
      }),
    // Static (a few hundred bytes, no WebLLM): the registry lists the short list before setup.
    listed: () => shortlistEntries(quickAbility()),
  },
  useRunTools: () => undefined,
  usePageContext: () => undefined,
}
