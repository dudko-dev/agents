import type { SpeechChoice, TranscriptionChoice } from '../agent/voice.ts'
import {
  DEVICE_MODELS,
  deviceEmbeddingKey,
  isDeviceModelId,
  type DeviceModelId,
} from '../device-models/models.ts'
import type { SemanticSetting } from '../knowledge/progress.ts'
import { embeddingKey } from '../models/embeddings.ts'
import type { ProviderId, ServerProviderId } from '../providers/types.ts'
import type { ChatVoice, SttChoice } from '../state/use-voice.ts'
import {
  BROWSER_RECOGNITION_ID,
  BROWSER_VOICES_ID,
  defaultOf,
  find,
  type Backend,
  type Capability,
  type CapabilityRegistry,
} from './registry.ts'

/**
 * The ROUTING of voice and search by meaning: what runs is the registry's backend for that
 * capability - the one Settings chose, as the registry lists it now, with its state. Nothing here
 * keeps a list of models or resolves a choice of its own: Settings' choice is the registry's
 * `selected` (`use-publish.ts`), and these functions turn the backend the registry names into
 * what the chat and the index run. A backend that is not ready never runs: it is returned as
 * `pending` (download, or setup with the reason) for the chat to offer. Pure; every rule has a
 * test in `tests/capability-routing.test.ts` and a mutation check.
 */

/** A chosen backend that cannot run now, and what would make it run. */
export interface Pending {
  capability: Capability
  backend: Backend
  need: 'download' | 'setup'
}

export type Route = { ok: true; backend: Backend } | { ok: false; pending?: Pending }

/** The registry's backend for a capability, if it can run now. */
export const routeOf = (reg: CapabilityRegistry, capability: Capability): Route => {
  const backend = defaultOf(reg, capability)
  if (!backend) return { ok: false }
  if (backend.state.s === 'ready') return { ok: true, backend }
  return {
    ok: false,
    pending: {
      capability,
      backend,
      need: backend.state.s === 'unavailable' ? 'setup' : 'download',
    },
  }
}

const deviceIdOf = (b: Backend): DeviceModelId | undefined =>
  b.provider === 'device' && isDeviceModelId(b.modelId) ? b.modelId : undefined

/** A transcription backend as the voice plumbing runs it (none for the browser's recognition). */
export const sttRunOf = (
  b: Backend,
  versions: Partial<Record<ProviderId, number>>,
): SttChoice | undefined => {
  if (b.capability !== 'transcription' || b.id === BROWSER_RECOGNITION_ID) return undefined
  const device = deviceIdOf(b)
  if (device) return DEVICE_MODELS[device].kind === 'transcription' ? { device } : undefined
  if (b.provider === 'device') return undefined
  return {
    provider: b.provider,
    modelId: b.modelId,
    label: b.label,
    credentialVersion: versions[b.provider] ?? 0,
  } satisfies TranscriptionChoice
}

/** What goes with a speech backend that the registry does not hold: the voices chosen. */
export interface SpeechVoices {
  /** The browser's voice (Settings), also what reads a language a model lacks. */
  deviceVoice: string | undefined
  /** A provider's / server's voice. */
  providerVoice: string
  /** The person's voice made on this device that reads (a clone model's). */
  cloneVoice: string | undefined
  /** A model's own voice chosen for it (Supertonic, Kokoro, ...). */
  modelVoice: (model: DeviceModelId) => string | undefined
}

/** A speech backend as the Listen button runs it; undefined: it cannot read (no voice yet). */
export const speechRunOf = (
  b: Backend,
  voices: SpeechVoices,
  versions: Partial<Record<ProviderId, number>>,
): ChatVoice['readAloud'] => {
  if (b.capability !== 'speech') return undefined
  if (b.id === BROWSER_VOICES_ID) return { engine: 'device', voice: voices.deviceVoice }
  const device = deviceIdOf(b)
  if (device) {
    const m = DEVICE_MODELS[device]
    if (m.kind !== 'speech') return undefined
    if (m.tts) {
      const voice = voices.modelVoice(device)
      return voice
        ? { engine: 'model', model: device, voice, deviceVoice: voices.deviceVoice }
        : undefined
    }
    return voices.cloneVoice
      ? {
          engine: 'clone',
          model: device,
          voice: voices.cloneVoice,
          deviceVoice: voices.deviceVoice,
        }
      : undefined
  }
  if (b.provider === 'device') return undefined
  const choice: SpeechChoice = {
    provider: b.provider,
    modelId: b.modelId,
    label: b.label,
    credentialVersion: versions[b.provider] ?? 0,
    voice: voices.providerVoice,
  }
  return { engine: 'provider', choice, deviceVoice: voices.deviceVoice }
}

/** What Settings → Voice switched on, and the voices it chose (the registry has the backends). */
export interface VoiceSwitches extends SpeechVoices {
  dictation: boolean
  /** Dictation by the browser's own recognition (an explicit choice, dictation only). */
  browserDictation: boolean
  voiceMessages: boolean
  readAloud: boolean
  ownServer: ServerProviderId | undefined
  /** The chosen provider with no voice now (`ChatVoice.voiceless`). */
  voiceless?: ProviderId
  versions: Partial<Record<ProviderId, number>>
}

/**
 * The chat's voice from the registry: speech to text (dictation, voice messages) by the
 * registry's transcription backend, read aloud by its speech backend - each only while READY.
 * Not ready: speech to text is off, and read aloud is the browser's voices (free, on this device,
 * never a provider) - and the backend is `pending`, for the chat to offer its download or setup.
 */
export const routeChatVoice = (
  reg: CapabilityRegistry,
  s: VoiceSwitches,
): { voice: ChatVoice; pending: Pending[] } => {
  const pending: Pending[] = []
  // Speech to text is needed by voice messages, and by dictation unless the browser's own does it.
  const needsStt = (s.dictation && !s.browserDictation) || s.voiceMessages
  const stt: Route = needsStt ? routeOf(reg, 'transcription') : { ok: false }
  if (!stt.ok && stt.pending) pending.push(stt.pending)
  const sttRun = stt.ok ? sttRunOf(stt.backend, s.versions) : undefined
  const browser = find(reg, 'transcription', BROWSER_RECOGNITION_ID)
  const dictation: ChatVoice['dictation'] = !s.dictation
    ? undefined
    : s.browserDictation
      ? browser?.state.s === 'ready'
        ? { engine: 'browser' }
        : undefined
      : !sttRun
        ? undefined
        : 'device' in sttRun
          ? { engine: 'device', model: sttRun.device }
          : { engine: 'provider', choice: sttRun }
  let readAloud: ChatVoice['readAloud'] = undefined
  if (s.readAloud) {
    const read = routeOf(reg, 'speech')
    if (read.ok) readAloud = speechRunOf(read.backend, s, s.versions)
    else if (read.pending) pending.push(read.pending)
    // Not ready, nothing chosen, or no voice made yet: the browser's voices read (free, here).
    readAloud ??= { engine: 'device', voice: s.deviceVoice }
  }
  return {
    voice: {
      dictation,
      voiceMessages: s.voiceMessages ? sttRun : undefined,
      readAloud,
      ownServer: s.ownServer,
      ...(s.voiceless ? { voiceless: s.voiceless } : {}),
    },
    pending,
  }
}

/**
 * Search by meaning from the registry: while Settings has it ON (the semantic resolution says
 * `on` / `device`), the embedder is the registry's embeddings backend - only while ready and the
 * one Settings saved, else
 * `unknown` (nothing sent, nothing cleared: as before). Off / gone: off. Anything else: unknown.
 * Changing the backend changes the vectors' key, so the index embeds again (as before).
 */
export const semanticFromRegistry = (
  reg: CapabilityRegistry,
  resolved: 'on' | 'device' | 'off' | 'gone' | 'unknown' | 'save',
  /** The backend Settings saved (what the registry was told): another one is a registry not yet
   * caught up - unknown, so a moment's stale registry never re-embeds with the old model. */
  expected: string | undefined,
  versions: Partial<Record<ProviderId, number>>,
): SemanticSetting => {
  if (resolved === 'off' || resolved === 'gone') return 'off'
  if (resolved !== 'on' && resolved !== 'device') return 'unknown'
  const route = routeOf(reg, 'embeddings')
  if (!route.ok || route.backend.id !== expected) return 'unknown'
  const b = route.backend
  const device = deviceIdOf(b)
  if (device)
    return DEVICE_MODELS[device].kind === 'embeddings'
      ? {
          provider: 'device',
          modelId: device,
          key: deviceEmbeddingKey(DEVICE_MODELS[device]),
          credentialVersion: 0,
        }
      : 'unknown'
  if (b.provider === 'device') return 'unknown'
  return {
    provider: b.provider,
    modelId: b.modelId,
    key: embeddingKey(b.provider, b.modelId),
    credentialVersion: versions[b.provider] ?? 0,
  }
}
