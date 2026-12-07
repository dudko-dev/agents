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
import {
  DEVICE_MODELS,
  DEVICE_STT_MODELS,
  DEVICE_TTS_MODELS,
  cannotRunHere,
  deviceFit,
  modelBytes,
  sttHears,
  type DeviceModelId,
} from '../../device-models/models.ts'
import {
  abilityWith,
  deviceModelsBuilt,
  useDeviceModel,
  useDeviceModelStates,
  useWebgpu,
} from '../../device-models/client.ts'
import { DeviceModel, languageName, presetVoiceLabel } from './DeviceModel.tsx'
import { DeviceVoices } from './DeviceVoices.tsx'
import { OwnVoices } from './OwnVoices.tsx'
import { voicesOn } from '../../voice-clone/own.ts'
import { useListings } from '../../models/store.ts'
import { Switch } from './Switch.tsx'
import { readSendsKey } from './media-wording.ts'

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

/** The provider choice, shown when more than one connected provider can. */
const ProviderSelect = ({
  able,
  value,
  testId,
  onProvider,
}: {
  able: ProviderId[]
  value: ProviderId | undefined
  testId: string
  onProvider: (id: ProviderId) => void
}) => {
  const { t } = useI18n()
  if (able.length < 2) return null
  return (
    <label className="field">
      <span className="field__label">{t('chat.provider')}</span>
      <select
        className="select"
        data-testid={testId}
        value={value ?? ''}
        onChange={(e) => onProvider(e.target.value as ProviderId)}
      >
        {able.map((id) => (
          <option key={id} value={id}>
            {PROVIDERS[id].label}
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
}: {
  connected: ProviderId[]
  voice: VoiceSettings
}) {
  const { t, locale } = useI18n()
  const voices = useSpeechVoices()
  const sttAble = connected.filter(canTranscribe)
  // The local server reads aloud only with a speech model in its listing (`onlyListed`).
  const { listings } = useListings(connected)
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
  // A model on this device that reads in voices of its own: offered once one is downloaded.
  const modelOffered = voice.readModelsHere.length > 0
  const readModel =
    voice.readModel && voice.readModelsHere.includes(voice.readModel)
      ? voice.readModel
      : voice.readModelsHere[0]
  const usesModel = voice.readAloudEngine === 'model' && modelOffered && readModel !== undefined
  // Speech to text on this device (the downloaded Whisper), where the browser can run it.
  // A model for the graphics chip (Whisper large v3 turbo) only where WebGPU gives an adapter.
  const webgpu = useWebgpu()
  const ability = abilityWith(webgpu)
  const sttOffered = DEVICE_STT_MODELS.filter((id) => !cannotRunHere(deviceFit(id, ability)))
  const ttsOffered = DEVICE_TTS_MODELS.filter((id) => !cannotRunHere(deviceFit(id, ability)))
  // The picker lists the models ON THIS DEVICE (and the one chosen); the others are downloaded
  // from the list under it.
  const sttStates = useDeviceModelStates(DEVICE_STT_MODELS)
  const sttHere = DEVICE_STT_MODELS.filter(
    (id) => id === voice.deviceSttModel || sttStates[id] === 'ready',
  )
  const sttOthers = sttOffered.filter((id) => id !== voice.deviceSttModel)
  const hears = sttHears(voice.deviceSttModel, locale)
  const chosenName = DEVICE_MODELS[voice.deviceSttModel].label
  const whisper = (DEVICE_MODELS[voice.deviceSttModel].arch ?? 'whisper') === 'whisper'
  const deviceOffered =
    deviceModelsBuilt() && DEVICE_STT_MODELS.some((id) => deviceFit(id, ability) !== 'unsupported')
  // Chosen (here, or in a backup restored here): shown as chosen even where it cannot run, so the
  // person sees why there is no speech to text and can choose a provider.
  const onDevice = voice.sttEngine === 'device'
  const deviceState = useDeviceModel(voice.deviceSttModel).state
  const sttName = onDevice ? t('od.title') : providerName
  const hasStt = onDevice || Boolean(stt.provider)
  return (
    <section className="settings__section" aria-labelledby="set-voice" data-testid="voice">
      <h2 id="set-voice" className="section-title">
        {t('voice.title')}
      </h2>
      <p className="muted">{t('voice.lead')}</p>

      <h3 className="subsection-title">{t('voice.stt')}</h3>
      <div className="fields">
        {(deviceOffered || onDevice) && (
          <fieldset className="field choice" data-testid="stt-engine">
            <legend>{t('voice.engine')}</legend>
            <div className="choice__options">
              {sttAble.length > 0 && (
                <label className="choice__option">
                  <input
                    type="radio"
                    name="stt-engine"
                    value="provider"
                    checked={!onDevice}
                    onChange={() => voice.onSttEngine('provider')}
                  />
                  <span>{t('voice.engineProvider', { provider: providerName })}</span>
                </label>
              )}
              <label className="choice__option">
                <input
                  type="radio"
                  name="stt-engine"
                  value="device"
                  checked={onDevice}
                  onChange={() => voice.onSttEngine('device')}
                />
                <span>{t('od.title')}</span>
              </label>
            </div>
          </fieldset>
        )}
        {onDevice ? (
          <>
            <label className="field">
              <span className="field__label">{t('od.sttModel')}</span>
              <select
                className="select"
                data-testid="stt-device-model"
                value={voice.deviceSttModel}
                onChange={(e) => voice.onDeviceSttModel(e.target.value as DeviceModelId)}
              >
                {sttHere.map((id) => (
                  <option key={id} value={id}>
                    {`${DEVICE_MODELS[id].label} · ${formatBytes(locale, modelBytes(id))}`}
                  </option>
                ))}
              </select>
            </label>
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
                sttOffered.includes('whisper-large-v3-turbo') &&
                ` ${t('od.sttGpu', { size: formatBytes(locale, modelBytes('whisper-large-v3-turbo')) })}`}
            </p>
            {deviceState === 'missing' && (
              <p className="note" data-testid="stt-device-absent">
                {t('od.sttAbsent', { model: chosenName })}
              </p>
            )}
            <DeviceModel id={voice.deviceSttModel} />
            {sttOthers.length > 0 && (
              // Every other model of speech to text this device can run, each its own download
              // (a fresh list when the choice changes: one row per model, never the chosen twice).
              <details className="device-more" data-testid="stt-device-more">
                <summary>{t('od.sttMore')}</summary>
                <DeviceModel key={sttOthers.join('|')} ids={sttOthers} />
              </details>
            )}
          </>
        ) : sttAble.length === 0 ? (
          <p className="note" data-testid="stt-none">
            {t('voice.sttNone')}
          </p>
        ) : (
          <>
            <ProviderSelect
              able={sttAble}
              value={stt.provider}
              testId="stt-provider"
              onProvider={voice.onSttProvider}
            />
            <ModelSelect
              side={stt}
              label={t('voice.sttModel')}
              testId="stt-model"
              onModel={voice.onSttModel}
            />
            {stt.provider && (
              <p className="note" data-testid="stt-sends">
                {t('voice.sttSends', { provider: sttName })}
              </p>
            )}
            {sttCost && <p className="muted small">{t(sttCost)}</p>}
          </>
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
                      : t('voice.engineProvider', { provider: providerName })}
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
          <>
            {(tts.provider || cloneOffered || modelOffered) && (
              <fieldset className="field choice" data-testid="read-engine">
                <legend>{t('voice.readBy')}</legend>
                <div className="choice__options">
                  <label className="choice__option">
                    <input
                      type="radio"
                      name="read-engine"
                      value="device"
                      checked={!usesProvider && !usesClone && !usesModel}
                      onChange={() => voice.onReadAloudEngine('device')}
                    />
                    <span>{t('voice.readDevice')}</span>
                  </label>
                  {tts.provider && (
                    <label className="choice__option">
                      <input
                        type="radio"
                        name="read-engine"
                        value="provider"
                        checked={usesProvider}
                        onChange={() => voice.onReadAloudEngine('provider')}
                      />
                      <span>{t('voice.readProvider', { provider: ttsName })}</span>
                    </label>
                  )}
                  {cloneOffered && (
                    <label className="choice__option">
                      <input
                        type="radio"
                        name="read-engine"
                        value="clone"
                        checked={usesClone}
                        onChange={() => {
                          if (!voice.cloneVoice) voice.onCloneVoice(voice.deviceVoices[0]?.name)
                          voice.onReadAloudEngine('clone')
                        }}
                      />
                      <span>{t('voice.readClone')}</span>
                    </label>
                  )}
                  {modelOffered && (
                    <label className="choice__option">
                      <input
                        type="radio"
                        name="read-engine"
                        value="model"
                        checked={usesModel}
                        onChange={() => {
                          if (readModel && voice.readModel !== readModel)
                            voice.onReadModel(readModel)
                          voice.onReadAloudEngine('model')
                        }}
                      />
                      <span>{t('voice.readModel')}</span>
                    </label>
                  )}
                </div>
              </fieldset>
            )}
            {usesClone && (
              <>
                <label className="field">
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
            )}
            {usesModel && readModel && (
              <>
                <label className="field">
                  <span className="field__label">{t('od.sttModel')}</span>
                  <select
                    className="select"
                    data-testid="read-model"
                    value={readModel}
                    onChange={(e) => voice.onReadModel(e.target.value as DeviceModelId)}
                  >
                    {voice.readModelsHere.map((id) => (
                      <option key={id} value={id}>
                        {DEVICE_MODELS[id].label}
                      </option>
                    ))}
                  </select>
                </label>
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
                <p className="note" data-testid="read-model-note">
                  {t('voice.modelNote', { model: DEVICE_MODELS[readModel].label })}
                </p>
              </>
            )}
            {deviceModelsBuilt() && ttsOffered.length > 0 && (
              // The models that read aloud in voices of their own, each its own download.
              <details className="device-more" data-testid="tts-device-more">
                <summary>{t('od.ttsMore')}</summary>
                {/* A hook per row: a new list (the WebGPU probe answered) is a new list. */}
                <DeviceModel key={ttsOffered.join('|')} ids={ttsOffered} />
              </details>
            )}
            {!usesProvider &&
              (!canRead ? (
                <p className="note">{t('voice.cannotRead')}</p>
              ) : (
                <>
                  <label className="field">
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
              ))}
            {usesProvider && tts.provider && (
              <>
                <ProviderSelect
                  able={ttsAble}
                  value={tts.provider}
                  testId="tts-provider"
                  onProvider={voice.onTtsProvider}
                />
                <ModelSelect
                  side={tts}
                  label={t('voice.ttsModel')}
                  testId="tts-model"
                  onModel={voice.onTtsModel}
                />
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
                <p className="note" data-testid="tts-sends">
                  {t(readSendsKey(tts.provider), { provider: ttsName })}
                </p>
                {ttsCost && <p className="muted small">{t(ttsCost)}</p>}
              </>
            )}
          </>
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
    </section>
  )
}
