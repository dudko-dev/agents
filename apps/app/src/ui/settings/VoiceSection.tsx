import {
  speechSynthesisSupported,
  useSpeechVoices,
  voiceFor,
  voicesOf,
} from '@dudko.dev/agent-web-react'
import { useI18n } from '../../i18n/react.tsx'
import { canSpeak, canTranscribe } from '../../models/voice.ts'
import { PROVIDERS } from '../../providers/registry.ts'
import { isServerProvider, type ProviderId } from '../../providers/types.ts'
import type { VoiceSettings, VoiceSide } from '../../state/use-voice.ts'
import { formatBytes } from '../../i18n/format.ts'
import type { DeviceModelId } from '../../device-models/models.ts'
import {
  DEVICE_MODELS,
  DEVICE_STT_MODELS,
  DEVICE_TTS_MODELS,
  deviceFit,
  modelBytes,
  sttHears,
} from '../../device-models/models.ts'
import { abilityWith, deviceModelsBuilt, useWebgpu } from '../../device-models/client.ts'
import { languageName, presetVoiceLabel } from './DeviceModel.tsx'
import { CapabilityPicker } from '../CapabilityPicker.tsx'
import { useDeviceModelsSource } from './device-source.tsx'
import { DeviceVoices } from './DeviceVoices.tsx'
import { OwnVoices } from './OwnVoices.tsx'
import { ConversationBlock, type TalkSettings } from './ConversationBlock.tsx'
import { voicesOn } from '../../voice-clone/own.ts'
import { useListings } from '../../models/store.ts'
import { Switch } from './Switch.tsx'
import { readSendsKey, sttEngineKey, sttSendsKey } from './media-wording.ts'

/** Whether this browser has a speech recognizer of its own (the Web Speech API). */
const browserRecognizes = (): boolean =>
  typeof window !== 'undefined' &&
  ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window)

/** A provider's model choice: "Automatic (the app's pick)" and every model of the kind. */
const ModelSelect = ({
  side,
  label,
  testId,
  onModel,
}: {
  side: VoiceSide
  label: string
  testId: string
  onModel: (id: string | undefined) => void
}) => {
  const { t } = useI18n()
  if (!side.provider || !side.pick || !side.auto) return null
  return (
    <label className="field">
      <span className="field__label">{label}</span>
      <select
        className="select"
        data-testid={testId}
        value={side.pick.chosen ? side.pick.model.id : ''}
        onChange={(e) => onModel(e.target.value || undefined)}
      >
        <option value="">{t('img.auto', { model: side.auto.label })}</option>
        {side.models.map((m) => (
          <option key={m.id} value={m.id}>
            {m.label === m.id ? m.id : `${m.label} · ${m.id}`}
          </option>
        ))}
      </select>
    </label>
  )
}

/**
 * Settings → Voice: dictation (the composer's mic) and voice messages through the person's own
 * provider that transcribes - or, for dictation only and only when chosen, the browser's own
 * speech service, which the sentence says goes to the browser's maker -, and read aloud with the
 * device's voices (the default: free, on the device) or a provider's (its key, its cost). Each
 * feature on / off; what each sends where, and what it costs.
 */
export default function VoiceSection({
  connected,
  voice,
  talk,
}: {
  connected: ProviderId[]
  voice: VoiceSettings
  /** The conversation by voice, where the host offers it. */
  talk?: TalkSettings
}) {
  const { t, locale } = useI18n()
  const voices = useSpeechVoices()
  // Only what a provider's list has a model for is offered (the local server reads only so).
  const { listings } = useListings(connected)
  const sttAble = connected.filter((id) => canTranscribe(id, listings))
  const ttsAble = connected.filter((id) => canSpeak(id, listings))
  const stt = voice.stt
  const tts = voice.tts
  const providerName = stt.provider ? PROVIDERS[stt.provider].label : ''
  const ttsName = tts.provider ? PROVIDERS[tts.provider].label : ''
  const sttCost = stt.provider ? PROVIDERS[stt.provider].transcription?.cost : undefined
  const ttsCost = tts.provider ? PROVIDERS[tts.provider].speech?.cost : undefined
  const ttsVoices = tts.provider ? (PROVIDERS[tts.provider].speech?.voices ?? []) : []
  // One of the person's servers reads: its voices are also the person's own there - a cloned
  // one says so.
  const ownVoices = voicesOn(
    voice.ownVoices,
    tts.provider && isServerProvider(tts.provider) ? tts.provider : undefined,
  )
  const canBrowser = browserRecognizes()
  const canRead = speechSynthesisSupported()
  const ofLanguage = voicesOf(voices, locale)
  const autoVoice = voiceFor(voices, locale)
  const usesProvider = voice.readAloudEngine === 'provider' && Boolean(tts.provider)
  // The person's voice on this device: offered once its model is here and a voice is made.
  const cloneOffered = voice.cloneReady && voice.deviceVoices.length > 0
  const usesClone =
    voice.readAloudEngine === 'clone' && cloneOffered && voice.cloneVoice !== undefined
  // A model on this device that reads in voices of its own: the one chosen, while it is here.
  const readModel =
    voice.readModel && voice.readModelsHere.includes(voice.readModel) ? voice.readModel : undefined
  const readChosen = voice.readAloudEngine === 'model' ? voice.readModel : undefined
  const usesModel = readChosen !== undefined && readModel === readChosen
  const webgpu = useWebgpu()
  const ability = abilityWith(webgpu)
  const deviceOffered =
    deviceModelsBuilt() && DEVICE_STT_MODELS.some((id) => deviceFit(id, ability) !== 'unsupported')
  // Speech to text: ONE picker - the providers that transcribe and "On this device" with every
  // model and its state. Chosen (here, or in a backup restored here) and gone: it needs a download,
  // and there is no speech to text until then - never a provider instead.
  const onDevice = voice.sttEngine === 'device'
  const sttSource = useDeviceModelsSource('transcription', DEVICE_STT_MODELS)
  const ttsSource = useDeviceModelsSource('speech', DEVICE_TTS_MODELS)
  const sttReady = sttSource.backends.some(
    (b) => b.modelId === voice.deviceSttModel && b.state.s === 'ready',
  )
  const hears = sttHears(voice.deviceSttModel, locale)
  const chosenName = DEVICE_MODELS[voice.deviceSttModel].label
  const whisper = (DEVICE_MODELS[voice.deviceSttModel].arch ?? 'whisper') === 'whisper'
  const sttName = onDevice ? t('od.title') : providerName
  const hasStt = onDevice || Boolean(stt.provider)
  const sttNote = (
    <p className="note" data-testid="stt-sends" data-engine="device">
      {hears.kind === 'english'
        ? t('od.sttNoteEnglish', { model: chosenName })
        : hears.kind === 'auto'
          ? t('od.sttNoteAuto', { model: chosenName })
          : whisper
            ? t('od.sttNote', {
                language: languageName(locale, hears.language),
                where: `${t('set.title')} → ${t('set.tabApp')}`,
              })
            : t('od.sttNoteGiven', {
                model: chosenName,
                language: languageName(locale, hears.language),
                where: `${t('set.title')} → ${t('set.tabApp')}`,
              })}
      {whisper &&
        deviceFit('whisper-large-v3-turbo', ability) !== 'no-webgpu' &&
        ` ${t('od.sttGpu', { size: formatBytes(locale, modelBytes('whisper-large-v3-turbo')) })}`}
    </p>
  )
  // Read aloud: ONE picker too - the device's voices, the providers that read, the person's
  // voice on this device, and "On this device" with every voice model and its state.
  const readValue = usesProvider
    ? (tts.provider ?? '')
    : usesClone
      ? 'clone'
      : readChosen
        ? 'device'
        : 'browser'
  const browserVoices = !canRead ? (
    <p className="note">{t('voice.cannotRead')}</p>
  ) : (
    <>
      <label className="field capick__attached">
        <span className="field__label">{t('voice.voice')}</span>
        <select
          className="select"
          data-testid="device-voice"
          value={
            voice.deviceVoice && voices.some((v) => v.voiceURI === voice.deviceVoice)
              ? voice.deviceVoice
              : ''
          }
          onChange={(e) => voice.onDeviceVoice(e.target.value || undefined)}
        >
          <option value="">
            {t('img.auto', { model: autoVoice?.name ?? t('voice.voiceDefault') })}
          </option>
          {ofLanguage.map((v) => (
            <option key={v.voiceURI} value={v.voiceURI}>
              {v.localService === false ? `${v.name} · ${t('voice.online')}` : v.name}
            </option>
          ))}
        </select>
      </label>
      {voices.length > 0 && ofLanguage.length === 0 && (
        <p className="note">{t('voice.noDeviceVoice')}</p>
      )}
      <p className="muted small">{t('voice.readDeviceNote')}</p>
    </>
  )
  return (
    <section className="settings__section" aria-labelledby="set-voice" data-testid="voice">
      <h2 id="set-voice" className="section-title">
        {t('voice.title')}
      </h2>
      <p className="muted">{t('voice.lead')}</p>

      <h3 className="subsection-title">{t('voice.stt')}</h3>
      <div className="fields">
        {sttAble.length === 0 && !deviceOffered && !onDevice ? (
          <p className="note" data-testid="stt-none">
            {t('voice.sttNone')}
          </p>
        ) : (
          <CapabilityPicker
            testId="stt"
            label={t('voice.engine')}
            options={sttAble.map((id) => ({ value: id, label: PROVIDERS[id].label }))}
            value={onDevice ? 'device' : (stt.provider ?? '')}
            onProvider={(id) => {
              voice.onSttProvider(id as ProviderId)
              if (onDevice) voice.onSttEngine('provider')
            }}
            providerModel={(shown) =>
              shown && shown === stt.provider ? (
                <>
                  <ModelSelect
                    side={stt}
                    label={t('voice.sttModel')}
                    testId="stt-model"
                    onModel={voice.onSttModel}
                  />
                  <p className="note" data-testid="stt-sends">
                    {t(sttSendsKey(shown as ProviderId), { provider: providerName })}
                  </p>
                  {sttCost && <p className="muted small">{t(sttCost)}</p>}
                </>
              ) : null
            }
            {...(deviceOffered || onDevice
              ? {
                  device: {
                    model: onDevice ? voice.deviceSttModel : undefined,
                    modelLabel: t('od.sttModel'),
                    source: sttSource,
                    onPick: (id: string) => voice.onSttDevice(id as DeviceModelId),
                    modelTestId: 'stt-device-model',
                  },
                }
              : {})}
            note={(shown) =>
              shown !== 'device' ? null : onDevice && sttReady ? (
                sttNote
              ) : (
                <p className="muted small">{t('pick.deviceLead')}</p>
              )
            }
          />
        )}
        <div className="across__row">
          <span className="across__name">{t('voice.dictation')}</span>
          <Switch
            checked={voice.dictation}
            label={t('voice.dictation')}
            onChange={voice.onDictation}
          />
        </div>
        {voice.dictation && (hasStt || canBrowser) && (
          <fieldset className="field choice" data-testid="dictation-engine">
            <legend>{t('voice.engine')}</legend>
            <div className="choice__options">
              {hasStt && (
                <label className="choice__option">
                  <input
                    type="radio"
                    name="dictation-engine"
                    value="provider"
                    checked={voice.dictationEngine === 'provider'}
                    onChange={() => voice.onDictationEngine('provider')}
                  />
                  <span>
                    {onDevice
                      ? t('od.title')
                      : t(sttEngineKey(stt.provider as ProviderId), { provider: providerName })}
                  </span>
                </label>
              )}
              {canBrowser && (
                <label className="choice__option">
                  <input
                    type="radio"
                    name="dictation-engine"
                    value="browser"
                    checked={voice.dictationEngine === 'browser'}
                    onChange={() => voice.onDictationEngine('browser')}
                  />
                  <span>{t('voice.engineBrowser')}</span>
                </label>
              )}
            </div>
            {canBrowser && (
              <p className="muted small" data-testid="browser-note">
                {t('voice.engineBrowserNote')}
              </p>
            )}
          </fieldset>
        )}
        {hasStt && (
          <>
            <div className="across__row">
              <span className="across__name">{t('voice.messages')}</span>
              <Switch
                checked={voice.voiceMessages}
                label={t('voice.messages')}
                onChange={voice.onVoiceMessages}
              />
            </div>
            <p className="muted small">
              {onDevice ? t('od.messagesNote') : t('voice.messagesNote', { provider: sttName })}
            </p>
          </>
        )}
      </div>

      <h3 className="subsection-title">{t('voice.readTitle')}</h3>
      <div className="fields">
        <div className="across__row">
          <span className="across__name">{t('voice.read')}</span>
          <Switch checked={voice.readAloud} label={t('voice.read')} onChange={voice.onReadAloud} />
        </div>
        {voice.readAloud && (
          <CapabilityPicker
            testId="tts"
            label={t('voice.readBy')}
            options={[
              { value: 'browser', label: t('voice.readDevice') },
              ...ttsAble.map((id) => ({
                value: id,
                label: t('voice.readProvider', { provider: PROVIDERS[id].label }),
              })),
              ...(cloneOffered || usesClone
                ? [{ value: 'clone', label: t('voice.readClone') }]
                : []),
            ]}
            value={readValue}
            onProvider={(v) => {
              if (v === 'browser') voice.onReadAloudEngine('device')
              else if (v === 'clone') {
                if (!voice.cloneVoice) voice.onCloneVoice(voice.deviceVoices[0]?.name)
                voice.onReadAloudEngine('clone')
              } else {
                voice.onTtsProvider(v as ProviderId)
                voice.onReadAloudEngine('provider')
              }
            }}
            providerModel={(shown) =>
              shown === 'browser' ? (
                browserVoices
              ) : shown === 'clone' ? (
                <>
                  <label className="field capick__attached">
                    <span className="field__label">{t('voice.voice')}</span>
                    <select
                      className="select"
                      data-testid="clone-voice"
                      value={voice.cloneVoice}
                      onChange={(e) => voice.onCloneVoice(e.target.value || undefined)}
                    >
                      {voice.deviceVoices.map((v) => (
                        <option key={v.name} value={v.name}>
                          {t('own.cloned', { name: v.name })}
                        </option>
                      ))}
                    </select>
                  </label>
                  <p className="note" data-testid="clone-note">
                    {t('voice.cloneNote', { voice: voice.cloneVoice ?? '' })}
                  </p>
                </>
              ) : shown && shown === tts.provider && usesProvider ? (
                <>
                  <ModelSelect
                    side={tts}
                    label={t('voice.ttsModel')}
                    testId="tts-model"
                    onModel={voice.onTtsModel}
                  />
                  {/* A provider that names no voice (the gateway's) has none to choose. */}
                  {(ownVoices.length > 0 || ttsVoices.length > 0) && (
                    <label className="field">
                      <span className="field__label">{t('voice.voice')}</span>
                      <select
                        className="select"
                        data-testid="tts-voice"
                        value={tts.voice}
                        onChange={(e) => voice.onTtsVoice(e.target.value || undefined)}
                      >
                        {ownVoices.map((v) => (
                          <option key={`own:${v.name}`} value={v.name}>
                            {v.cloned
                              ? t('own.cloned', { name: v.name })
                              : t('own.onServer', { name: v.name })}
                          </option>
                        ))}
                        {ttsVoices
                          .filter((v) => !ownVoices.some((o) => o.name === v))
                          .map((v) => (
                            <option key={v} value={v}>
                              {v}
                            </option>
                          ))}
                      </select>
                    </label>
                  )}
                  <p className="note" data-testid="tts-sends">
                    {t(readSendsKey(tts.provider), { provider: ttsName })}
                  </p>
                  {ttsCost && <p className="muted small">{t(ttsCost)}</p>}
                </>
              ) : null
            }
            {...(deviceModelsBuilt()
              ? {
                  device: {
                    model: readChosen,
                    modelLabel: t('od.sttModel'),
                    source: ttsSource,
                    onPick: (id: string) => voice.onReadDevice(id as DeviceModelId),
                    modelTestId: 'read-model',
                  },
                }
              : {})}
            note={(shown) =>
              shown !== 'device' ? null : usesModel && readModel ? (
                <p className="note" data-testid="read-model-note">
                  {t('voice.modelNote', { model: DEVICE_MODELS[readModel].label })}
                </p>
              ) : (
                <p className="muted small">{t('pick.deviceLead')}</p>
              )
            }
          >
            {usesModel && readModel && (
              <label className="field">
                <span className="field__label">{t('voice.voice')}</span>
                <select
                  className="select"
                  data-testid="read-model-voice"
                  value={voice.readModelVoice}
                  onChange={(e) => voice.onReadModelVoice(e.target.value)}
                >
                  {(DEVICE_MODELS[readModel].voices ?? []).map((v) => (
                    <option key={v} value={v}>
                      {presetVoiceLabel(readModel, v, locale)}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </CapabilityPicker>
        )}
      </div>
      <OwnVoices
        server={voice.ownServer}
        voices={voice.ownVoices}
        onVoices={voice.onOwnVoices}
        api={voice.voiceApi}
        onApi={voice.onVoiceApi}
      />
      <DeviceVoices voice={voice} />
      {talk && <ConversationBlock talk={talk} />}
    </section>
  )
}
