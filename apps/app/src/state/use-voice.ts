import { deviceChoicePatch } from '../models/device-choice.ts'
import { useCallback, useMemo } from 'react'
import type { SpeechChoice, TranscriptionChoice } from '../agent/voice.ts'
import { useListings, useModels } from '../models/store.ts'
import { ownVoiceServer, voicesOn, type OwnVoice, type VoiceApi } from '../voice-clone/own.ts'
import {
  canSpeak,
  pickVoiceModel,
  providerVoice,
  resolveVoiceProvider,
  voicelessProvider,
  voiceModels,
} from '../models/voice.ts'
import { useDeviceModel, useDeviceModelStates } from '../device-models/client.ts'
import {
  DEVICE_MODELS,
  deviceCloneModelOf,
  DEVICE_TTS_MODELS,
  type DeviceModelId,
} from '../device-models/models.ts'
import {
  isServerProvider,
  type ModelInfo,
  type ProviderId,
  type ServerProviderId,
} from '../providers/types.ts'
import { BROWSER_VOICES_ID, backendId, deviceBackendId } from '../capabilities/registry.ts'
import type { VoiceSwitches } from '../capabilities/route.ts'
import type {
  AppSettings,
  DeviceVoice,
  DictationEngine,
  ModelEngine,
  ReadAloudEngine,
  SettingsPatch,
} from './settings.ts'

/** Speech to text by the on-device Whisper (`device-models/`): which model. */
export interface DeviceSttChoice {
  device: DeviceModelId
}

/** Who transcribes a voice message: a provider's model, or the on-device one. */
export type SttChoice = TranscriptionChoice | DeviceSttChoice

export const isDeviceStt = (c: SttChoice | undefined): c is DeviceSttChoice => !!c && 'device' in c

/** What the chat does with voice (Settings: Voice), resolved from the settings and the providers. */
export interface ChatVoice {
  /** The composer's mic: through the person's provider, the browser's own service, or none. */
  dictation:
    | { engine: 'provider'; choice: TranscriptionChoice }
    | { engine: 'device'; model: DeviceModelId }
    | { engine: 'browser' }
    | undefined
  /** Voice messages: the model the core transcribes them with; undefined: no record button. */
  voiceMessages: SttChoice | undefined
  /** The Listen button: the device's voices, a provider's, or none. */
  readAloud:
    | { engine: 'device'; voice: string | undefined }
    | {
        engine: 'provider'
        choice: SpeechChoice
        /** The device's voice, read with when the person's own server does not answer. */
        deviceVoice: string | undefined
      }
    | {
        /** The person's voice made on this device (Chatterbox, English): which, and the device's
         * voice for the other languages. */
        engine: 'clone'
        /** The model that reads in it (`DEVICE_CLONE_MODELS`). */
        model: DeviceModelId
        voice: string
        deviceVoice: string | undefined
      }
    | {
        /** A model on this device reading in one of its own voices (Supertonic): which and
         * which voice, and the device's voice for the languages it does not have. */
        engine: 'model'
        model: DeviceModelId
        voice: string
        deviceVoice: string | undefined
      }
    | undefined
  /** The person's server a voice of their own is made on (`make_voice`); none without a server. */
  ownServer: ServerProviderId | undefined
  /**
   * The provider the person chose to read by whose list has no speech model: another voice reads,
   * and Listen says so.
   */
  voiceless?: ProviderId
}

/** Settings → Voice: what it shows and changes. */
export interface VoiceSettings {
  dictation: boolean
  onDictation: (on: boolean) => void
  dictationEngine: DictationEngine
  onDictationEngine: (engine: DictationEngine) => void
  voiceMessages: boolean
  onVoiceMessages: (on: boolean) => void
  /** Speech to text by a provider or by the model on this device (and which one). */
  sttEngine: ModelEngine
  onSttEngine: (engine: ModelEngine) => void
  deviceSttModel: DeviceModelId
  onDeviceSttModel: (id: DeviceModelId) => void
  /** A model on this device chosen in the picker (it is here): speech to text runs on it. */
  onSttDevice: (id: DeviceModelId) => void
  /** The speech-to-text provider (or the one it would be), its models, the pick and the app's. */
  stt: VoiceSide
  onSttProvider: (id: ProviderId) => void
  onSttModel: (id: string | undefined) => void
  readAloud: boolean
  onReadAloud: (on: boolean) => void
  readAloudEngine: ReadAloudEngine
  onReadAloudEngine: (engine: ReadAloudEngine) => void
  tts: VoiceSide & { voice: string }
  onTtsProvider: (id: ProviderId) => void
  onTtsModel: (id: string | undefined) => void
  onTtsVoice: (voice: string | undefined) => void
  deviceVoice: string | undefined
  onDeviceVoice: (voiceURI: string | undefined) => void
  /** The person's server "A voice of your own" is about (`ownVoiceServer`), if any. */
  ownServer: ServerProviderId | undefined
  /** The person's own voices on every one of their servers ("A voice of your own"). */
  ownVoices: OwnVoice[]
  /** The list changed: written over the settings as stored (another tab's change kept). */
  onOwnVoices: (change: (stored: OwnVoice[]) => OwnVoice[]) => void
  /** Which voice API the person's server has (also what `make_voice` uses). */
  voiceApi: VoiceApi
  onVoiceApi: (api: VoiceApi) => void
  /** The voices made on this device, and which one reads. */
  deviceVoices: DeviceVoice[]
  onDeviceVoices: (change: (stored: DeviceVoice[]) => DeviceVoice[]) => void
  cloneVoice: string | undefined
  onCloneVoice: (name: string | undefined) => void
  /** Its model is on this device (so a voice of it can read). */
  cloneReady: boolean
  /** The model that makes and reads the voices (Chatterbox or Chatterbox-Turbo). */
  cloneModel: DeviceModelId
  onCloneModel: (id: DeviceModelId) => void
  /** The models on this device that read in voices of their own (downloaded), and the chosen. */
  readModelsHere: DeviceModelId[]
  readModel: DeviceModelId | undefined
  onReadModel: (id: DeviceModelId) => void
  /** A model on this device chosen in "Read by" (it is here): it reads aloud. */
  onReadDevice: (id: DeviceModelId) => void
  readModelVoice: string | undefined
  onReadModelVoice: (voice: string) => void
}

export interface VoiceSide {
  provider: ProviderId | undefined
  models: ModelInfo[]
  /** The model in use and whether the person chose it. */
  pick: { model: ModelInfo; chosen: boolean } | undefined
  /** What the app would pick by itself (the "Automatic" row names it). */
  auto: ModelInfo | undefined
  loaded: boolean
}

/**
 * Voice from the settings: the speech-to-text and text-to-speech providers (the person's, else the
 * chat's, else the first connected one that can - never one not connected), their models from the
 * listing, and what the chat gets. The browser's dictation only when the person chose it; a
 * provider's voice only when chosen too - the device's is the default.
 */
export const useVoice = (input: {
  settings: AppSettings
  operator: ProviderId | undefined
  connected: readonly ProviderId[]
  versions: Partial<Record<ProviderId, number>>
  update: (patch: SettingsPatch) => void
}): {
  chat: ChatVoice
  settings: VoiceSettings
  /** The backends Settings chose, as registry ids - ready or not (the registry says which). */
  selected: { transcription?: string; speech?: string }
  /** What is switched on and the voices chosen: `route.ts`' `routeChatVoice` reads them. */
  switches: VoiceSwitches
} => {
  const { settings, operator, connected, versions, update } = input
  // The local server reads aloud only with a speech model in its listing (`onlyListed`).
  const { listings } = useListings(connected)
  const side = (kind: 'transcription' | 'speech') => {
    const chosen = kind === 'transcription' ? settings.roles.transcription : settings.roles.speech
    return resolveVoiceProvider({ kind, chosen, operator, connected, listings })
  }
  const sttProvider = side('transcription')
  const ttsProvider = side('speech')
  const sttModels = useModels(sttProvider)
  const ttsModels = useModels(ttsProvider)
  const sideOf = (
    kind: 'transcription' | 'speech',
    provider: ProviderId | undefined,
    loaded: { record?: { listing: { models: ModelInfo[] } }; loaded: boolean },
    chosen: { provider: ProviderId; id: string } | undefined,
  ): VoiceSide => {
    const listed = loaded.record?.listing.models ?? []
    const override = chosen && chosen.provider === provider ? chosen.id : undefined
    return {
      provider,
      models: provider ? voiceModels(kind, provider, listed) : [],
      pick: provider ? pickVoiceModel(kind, provider, listed, override) : undefined,
      auto: provider ? pickVoiceModel(kind, provider, listed)?.model : undefined,
      loaded: loaded.loaded,
    }
  }
  const stt = sideOf('transcription', sttProvider, sttModels, settings.transcriptionModel)
  const tts = sideOf('speech', ttsProvider, ttsModels, settings.speechModel)
  const ownServer = ownVoiceServer(ttsProvider, connected, (p) => canSpeak(p, listings))
  // The voices of the server that reads - another server's voice is not its.
  const ownNames = voicesOn(
    settings.ownVoices,
    ttsProvider && isServerProvider(ttsProvider) ? ttsProvider : undefined,
  ).map((v) => v.name)
  const ttsVoice = ttsProvider ? providerVoice(ttsProvider, settings.speechVoice, ownNames) : ''

  const sttId = stt.pick?.model.id
  const sttLabel = stt.pick?.model.label
  const sttVersion = sttProvider ? (versions[sttProvider] ?? 0) : 0
  const sttChoice = useMemo<TranscriptionChoice | undefined>(
    () =>
      sttProvider && sttId
        ? {
            provider: sttProvider,
            modelId: sttId,
            ...(sttLabel ? { label: sttLabel } : {}),
            credentialVersion: sttVersion,
          }
        : undefined,
    [sttProvider, sttId, sttLabel, sttVersion],
  )
  const ttsId = tts.pick?.model.id
  const ttsLabel = tts.pick?.model.label
  const ttsVersion = ttsProvider ? (versions[ttsProvider] ?? 0) : 0
  const ttsChoice = useMemo<SpeechChoice | undefined>(
    () =>
      ttsProvider && ttsId
        ? {
            provider: ttsProvider,
            modelId: ttsId,
            ...(ttsLabel ? { label: ttsLabel } : {}),
            credentialVersion: ttsVersion,
            voice: ttsVoice,
          }
        : undefined,
    [ttsProvider, ttsId, ttsLabel, ttsVersion, ttsVoice],
  )

  // On this device: only while the chosen model is here - never a provider instead.
  const deviceModel = settings.deviceSttModel
  const deviceReady = useDeviceModel(deviceModel).state === 'ready'
  const onDevice = settings.sttEngine === 'device'
  const sttOf = useMemo<SttChoice | undefined>(
    () => (onDevice ? (deviceReady ? { device: deviceModel } : undefined) : sttChoice),
    [onDevice, deviceReady, deviceModel, sttChoice],
  )
  const dictationOn = settings.dictation
  const engine = settings.dictationEngine
  const dictation = useMemo<ChatVoice['dictation']>(
    () =>
      !dictationOn
        ? undefined
        : engine === 'browser'
          ? { engine: 'browser' }
          : isDeviceStt(sttOf)
            ? { engine: 'device', model: sttOf.device }
            : sttOf
              ? { engine: 'provider', choice: sttOf }
              : undefined,
    [dictationOn, engine, sttOf],
  )
  const readOn = settings.readAloud
  const readEngine = settings.readAloudEngine
  const deviceVoice = settings.deviceVoice
  // The person's voice on this device: only while its model is here and the voice is listed -
  // else the device's voice (never a provider instead).
  const cloneModel = deviceCloneModelOf(settings.cloneModel)
  const cloneReady = useDeviceModel(cloneModel).state === 'ready'
  const cloneVoice =
    settings.cloneVoice && settings.deviceVoices.some((v) => v.name === settings.cloneVoice)
      ? settings.cloneVoice
      : undefined
  // A model of voices of its own: only one on this device, and a voice it has - else the
  // device's voice (never a provider instead).
  const ttsStates = useDeviceModelStates(DEVICE_TTS_MODELS)
  const readModelsHere = DEVICE_TTS_MODELS.filter((id) => ttsStates[id] === 'ready')
  const readModel =
    settings.readModel && readModelsHere.includes(settings.readModel)
      ? settings.readModel
      : undefined
  const readModelVoice = readModel
    ? (DEVICE_MODELS[readModel].voices?.find((v) => v === settings.readModelVoice) ??
      DEVICE_MODELS[readModel].voices?.[0])
    : undefined
  const voiceless =
    readOn && readEngine === 'provider'
      ? voicelessProvider(settings.roles.speech ?? operator, connected, listings)
      : undefined
  const readAloud = useMemo<ChatVoice['readAloud']>(
    () =>
      !readOn
        ? undefined
        : readEngine === 'provider' && ttsChoice
          ? { engine: 'provider', choice: ttsChoice, deviceVoice }
          : readEngine === 'clone' && cloneReady && cloneVoice
            ? { engine: 'clone', model: cloneModel, voice: cloneVoice, deviceVoice }
            : readEngine === 'model' && readModel && readModelVoice
              ? { engine: 'model', model: readModel, voice: readModelVoice, deviceVoice }
              : { engine: 'device', voice: deviceVoice },
    [
      readOn,
      readEngine,
      ttsChoice,
      deviceVoice,
      cloneModel,
      cloneReady,
      cloneVoice,
      readModel,
      readModelVoice,
    ],
  )
  const chat = useMemo<ChatVoice>(
    () => ({
      dictation,
      voiceMessages: settings.voiceMessages ? sttOf : undefined,
      readAloud,
      ownServer,
      ...(voiceless ? { voiceless } : {}),
    }),
    [dictation, settings.voiceMessages, sttOf, readAloud, ownServer, voiceless],
  )

  // What Settings chose, ready or not: the registry's `selected`. Routing reads the registry.
  const selectedStt = onDevice
    ? deviceBackendId(deviceModel)
    : sttChoice
      ? backendId(sttChoice.provider, sttChoice.modelId)
      : undefined
  const selectedSpeech =
    readEngine === 'provider' && ttsChoice
      ? backendId(ttsChoice.provider, ttsChoice.modelId)
      : readEngine === 'clone'
        ? deviceBackendId(cloneModel)
        : readEngine === 'model' && settings.readModel
          ? deviceBackendId(settings.readModel)
          : BROWSER_VOICES_ID
  const selected = useMemo(
    () => ({
      ...(selectedStt ? { transcription: selectedStt } : {}),
      speech: selectedSpeech,
    }),
    [selectedStt, selectedSpeech],
  )
  const chosenModelVoice = settings.readModelVoice
  // The versions by content (a new object at a render is not a change).
  const versionsKey = JSON.stringify(versions)
  const switches = useMemo<VoiceSwitches>(
    () => ({
      dictation: dictationOn,
      browserDictation: engine === 'browser',
      voiceMessages: settings.voiceMessages,
      readAloud: readOn,
      ownServer,
      voiceless,
      versions,
      deviceVoice,
      providerVoice: ttsVoice,
      cloneVoice,
      modelVoice: (model) =>
        DEVICE_MODELS[model].voices?.find((v) => v === chosenModelVoice) ??
        DEVICE_MODELS[model].voices?.[0],
    }),
    [
      dictationOn,
      engine,
      settings.voiceMessages,
      readOn,
      ownServer,
      voiceless,
      versionsKey,
      deviceVoice,
      ttsVoice,
      cloneVoice,
      chosenModelVoice,
    ],
  )

  const set = useCallback((patch: SettingsPatch) => update(patch), [update])
  return {
    selected,
    switches,
    chat,
    settings: {
      dictation: settings.dictation,
      onDictation: (dictation) => set({ dictation }),
      dictationEngine: settings.dictationEngine,
      onDictationEngine: (dictationEngine) => set({ dictationEngine }),
      voiceMessages: settings.voiceMessages,
      onVoiceMessages: (voiceMessages) => set({ voiceMessages }),
      sttEngine: settings.sttEngine,
      onSttEngine: (sttEngine) => set({ sttEngine }),
      deviceSttModel: settings.deviceSttModel,
      onDeviceSttModel: (deviceSttModel) => set({ deviceSttModel }),
      onSttDevice: (id) => set(deviceChoicePatch('transcription', id)),
      stt,
      onSttProvider: (id) => set((stored) => ({ roles: { ...stored.roles, transcription: id } })),
      onSttModel: (id) =>
        set({ transcriptionModel: id && sttProvider ? { provider: sttProvider, id } : undefined }),
      readAloud: settings.readAloud,
      onReadAloud: (readAloud) => set({ readAloud }),
      readAloudEngine: settings.readAloudEngine,
      onReadAloudEngine: (readAloudEngine) => set({ readAloudEngine }),
      tts: { ...tts, voice: ttsVoice },
      onTtsProvider: (id) => set((stored) => ({ roles: { ...stored.roles, speech: id } })),
      onTtsModel: (id) =>
        set({ speechModel: id && ttsProvider ? { provider: ttsProvider, id } : undefined }),
      onTtsVoice: (speechVoice) => set({ speechVoice }),
      deviceVoice: settings.deviceVoice,
      onDeviceVoice: (deviceVoice) => set({ deviceVoice }),
      ownServer,
      ownVoices: settings.ownVoices,
      onOwnVoices: (change) => set((stored) => ({ ownVoices: change(stored.ownVoices) })),
      voiceApi: settings.voiceApi,
      onVoiceApi: (voiceApi) => set({ voiceApi }),
      deviceVoices: settings.deviceVoices,
      onDeviceVoices: (change) => set((stored) => ({ deviceVoices: change(stored.deviceVoices) })),
      cloneVoice,
      onCloneVoice: (name) => set({ cloneVoice: name }),
      cloneReady,
      cloneModel,
      onCloneModel: (id) => set({ cloneModel: deviceCloneModelOf(id) }),
      readModelsHere,
      readModel: settings.readModel,
      onReadModel: (readModel) => set({ readModel }),
      onReadDevice: (id) => set(deviceChoicePatch('speech', id)),
      readModelVoice,
      onReadModelVoice: (readModelVoice) => set({ readModelVoice }),
    },
  }
}
