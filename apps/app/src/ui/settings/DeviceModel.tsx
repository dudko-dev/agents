import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { PHONON_VOICES } from '../../device-models/phonon.ts'
import {
  DeviceModels,
  type AgentLabelsOverride,
  type DeviceModelInfo,
  type DeviceModelRowView,
  type DeviceModelStatus,
} from '@dudko.dev/agent-web-react'
import { formatBytes, type Translate } from '../../i18n/format.ts'
import { useI18n } from '../../i18n/react.tsx'
import { QWEN_SPEAKER_LANGUAGE } from '../../device-models/qwen-tts.ts'
import {
  askToKeepStorage,
  deleteDeviceModel,
  downloadDeviceModel,
  roomFor,
  deviceModelStatus,
  stopDeviceDownload,
  storageKept,
  storageRoom,
  useDeviceModel,
  useRuntimeOffline,
  useWebgpu,
  abilityWith,
  type StorageRoom,
} from '../../device-models/client.ts'
import {
  DEVICE_MODELS,
  DEVICE_MODEL_IDS,
  WEBGPU_RUNTIME_BYTES,
  cannotRunHere,
  deviceFit,
  isDeviceModelId,
  modelBytes,
  runtimeBytesOf,
  type DeviceModel as DeviceModelEntry,
  type DeviceModelId,
} from '../../device-models/models.ts'

/** A language's name in the UI language (`ru` → "русский"), or its code where the browser has none. */
export const languageName = (locale: string, code: string): string => {
  try {
    return new Intl.DisplayNames([locale], { type: 'language' }).of(code) ?? code
  } catch {
    return code
  }
}

const listOf = (locale: string, items: string[]): string => {
  try {
    return new Intl.ListFormat(locale, { type: 'conjunction' }).format(items)
  } catch {
    return items.join(', ')
  }
}

/**
 * A preset voice as Settings names it: Kokoro's by its name and English ("Heart · American
 * English"), any other by its own name (Supertonic's F1-M5).
 */
export const presetVoiceLabel = (id: DeviceModelId, voice: string, locale: string): string => {
  const tts = DEVICE_MODELS[id].tts
  // Qwen3-TTS: its speaker's name and native language ("Uncle Fu · Chinese").
  if (tts === 'qwen3') {
    const name = voice
      .split('_')
      .map((w) => `${w.charAt(0).toUpperCase()}${w.slice(1)}`)
      .join(' ')
    const native = QWEN_SPEAKER_LANGUAGE[voice]
    return native ? `${name} · ${languageName(locale, native)}` : name
  }
  // Kitten TTS: its voice's name and American English ("Eleanor · American English").
  if (tts === 'kitten')
    return `${voice.charAt(0).toUpperCase()}${voice.slice(1)} · ${languageName(locale, 'en-US')}`
  // Phonon: its voice's name and accent ("Maeve · British English").
  if (tts === 'phonon') {
    const accent = PHONON_VOICES[voice]?.accent === 'gb' ? 'en-GB' : 'en-US'
    return `${voice.replace('_', '-')} · ${languageName(locale, accent)}`
  }
  if (tts !== 'kokoro') return voice
  const name = voice.replace(/^[a-z]+_/, '')
  const english = languageName(locale, voice.startsWith('b') ? 'en-GB' : 'en-US')
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} · ${english}`
}

/** What a model of speech to text understands, said on its row: "English only", or the list. */
export const languagesNote = (
  model: Pick<DeviceModelEntry, 'languages'>,
  t: Translate,
  locale: string,
): string => {
  const codes = model.languages
  if (!codes) return t('od.languagesMany')
  if (codes.length === 1 && codes[0] === 'en') return t('od.englishOnly')
  return t('od.languages', {
    list: listOf(
      locale,
      codes.map((c) => languageName(locale, c)),
    ),
  })
}

/** The repository a licence link names (`https://huggingface.co/intfloat/multilingual-e5-small`). */
const licenceSource = (url: string): string => {
  try {
    const path = new URL(url).pathname.replace(/^\/+|\/+$/g, '')
    // A file in a repository (`deepseek-ai/Janus/blob/main/LICENSE-MODEL`): the repository.
    return path.replace(/^([^/]+\/[^/]+)\/blob\/.*$/, '$1')
  } catch {
    return url
  }
}

/** The page's state of the model → the component's phase (`unknown` stays unknown: never missing). */
const PHASE = {
  unknown: 'unknown',
  missing: 'absent',
  downloading: 'downloading',
  ready: 'ready',
  stopped: 'stopped',
  failed: 'failed',
} as const

/** What a model of search or speech is for: its section of "Models on this device". */
const GROUP = {
  embeddings: 'embeddings',
  transcription: 'speech-to-text',
  image: 'images',
  speech: 'text-to-speech',
  // The Decisions role's classifier: no section of its own (shown on the role's picker).
  classifier: undefined,
} as const

/** What a model's consent says stays here and goes where: pictures have their own words. */
const CONSENT_WHAT = {
  embeddings: 'od.consentWhat',
  transcription: 'od.consentWhat',
  image: 'od.consentImages',
  speech: 'od.consentSpeech',
  classifier: 'od.consentDecisions',
} as const

/** The question before a model is deleted: it turns its feature off - which one, said. */
const DELETE_ASK = {
  embeddings: 'od.deleteAskSearch',
  transcription: 'od.deleteAskVoice',
  image: 'od.deleteAskImages',
  speech: 'od.deleteAskSpeech',
  classifier: 'od.deleteAskDecisions',
} as const

/** A model's consent words: a model of voices of its own reads text, nothing else. */
const consentWhatOf = (m: DeviceModelEntry) =>
  m.tts
    ? 'od.consentReader'
    : m.painter === 'lcm'
      ? 'od.consentImagesCpu'
      : m.painter === 'flux'
        ? 'od.consentImages512'
        : m.painter === 'sana'
          ? 'od.consentImages1024'
          : m.clone === 'mtl'
            ? 'od.consentSpeechMany'
            : CONSENT_WHAT[m.kind]

/** The question before a model is deleted (a reader's: the device's voice reads instead). */
const deleteAskOf = (m: DeviceModelEntry) => (m.tts ? 'od.deleteAskReader' : DELETE_ASK[m.kind])

export interface OnDeviceRows {
  models: DeviceModelInfo[]
  statuses: Record<string, DeviceModelStatus>
  /** The download of a model of these rows - the component calls it from its consent's confirm. */
  onDownload: (id: string) => void
  onStop: (id: string) => void
  onDelete: (id: string) => Promise<void>
  onConsentOpen: () => void
  canConfirm: (row: DeviceModelRowView) => boolean
  renderConsentExtra: (row: DeviceModelRowView) => ReactNode
  renderRowExtra: (row: DeviceModelRowView) => ReactNode
  /** The question before a model of these rows is deleted (it turns its feature off). */
  deleteAsk: (id: string, size: string) => string
  /** The browser said it may evict them (`storage.persisted()` false). */
  mayEvict: boolean
}

/**
 * Whether a model for the graphics chip would be the FIRST here to need the WebGPU runtime: no
 * other such model is on the device (its consent then says the runtime's size, `od.gpuFirst`).
 */
export const firstOnGpu = (id: DeviceModelId): boolean =>
  DEVICE_MODELS[id].device === 'webgpu' &&
  !DEVICE_MODEL_IDS.some(
    (o) =>
      o !== id && DEVICE_MODELS[o].device === 'webgpu' && deviceModelStatus(o).state === 'ready',
  )

/**
 * The models of search and speech on this device (#178: transformers.js, `device-models/`) as rows
 * of the React package's `<DeviceModels>` - used by Settings' cards below and by the "Models on this
 * device" screen (`ui/OnDeviceSetup.tsx`), which lists them beside the chat's. The download is ONE
 * call, here, with the size the consent showed (the worker refuses any other - `download.ts`);
 * the component calls it from its consent's confirm only. `consentNote`: the rows carry what
 * stays and what goes (`od.consentWhat`) as their own consent note - for a list whose other rows
 * say something else (the screen); Settings says it through its labels instead.
 */
export const useOnDeviceRows = (
  ids: readonly DeviceModelId[],
  {
    consentNote = false,
    hideGpuOnly = false,
    namedLicences = false,
  }: {
    consentNote?: boolean
    /** Every row names its licence (a list whose rows differ), not only a picture model's. */
    namedLicences?: boolean
    /** A model for the graphics chip is left out of the list where there is no WebGPU adapter. */
    hideGpuOnly?: boolean
  } = {},
): OnDeviceRows => {
  const { t, locale } = useI18n()
  // The same ids for the component's life (a hook per model).
  const states = ids.map((id) => [id, useDeviceModel(id)] as const)
  // WebGPU with an adapter, asked once (not known yet = no): a model for the graphics chip is
  // offered only on a yes.
  const webgpu = useWebgpu()
  const offline = useRuntimeOffline()
  const [room, setRoom] = useState<StorageRoom | undefined>()
  const [kept, setKept] = useState<boolean | undefined>()
  const anyReady = states.some(([, s]) => s.state === 'ready')
  useEffect(() => {
    if (!anyReady) return
    let live = true
    void storageKept().then((k) => live && setKept(k))
    return () => {
      live = false
    }
  }, [anyReady])
  const ability = useMemo(() => abilityWith(webgpu), [webgpu])
  const models = useMemo<DeviceModelInfo[]>(
    () =>
      ids
        .filter((id) => !hideGpuOnly || !cannotRunHere(deviceFit(id, ability)))
        .map((id) => {
          const model = DEVICE_MODELS[id]
          const bytes = modelBytes(id)
          // Not offered where it cannot run or does not fit; heavy: offered, said.
          const fit = deviceFit(id, ability)
          return {
            id,
            name: model.label,
            bytes,
            ...(model.gpuMemory !== undefined ? { memoryBytes: model.gpuMemory } : {}),
            ...(GROUP[model.kind] ? { group: GROUP[model.kind] } : {}),
            // What it understands, and the attribution its licence asks for: on the row.
            notes: [
              ...(model.kind === 'transcription' || model.tts || model.clone
                ? [languagesNote(model, t, locale)]
                : []),
              ...(model.attribution ? [t('od.attribution', { text: model.attribution })] : []),
            ],
            licence: {
              // A licence of its own text (Janus's, in DeepSeek's repository) is named too: the
              // link alone would name only the repository.
              ...(model.kind === 'image' || namedLicences ? { name: model.license } : {}),
              url: model.licenseUrl,
              linkText: licenceSource(model.licenseUrl),
            },
            ...(fit === 'unsupported'
              ? { fit: 'unsupported', fitNote: t('od.unsupported') }
              : fit === 'no-webgpu'
                ? { fit: 'unsupported', fitNote: t('od.gpuOnly', { model: model.label }) }
                : fit === 'no-f16'
                  ? { fit: 'unsupported', fitNote: t('od.f16Only', { model: model.label }) }
                  : fit === 'too-big'
                    ? {
                        fit: 'too-big',
                        // A heavy model for the graphics chip is judged by its memory, as a chat
                        // model is - and said in the same words.
                        fitNote:
                          model.gpuMemory === undefined
                            ? t('od.tooBig')
                            : ability.memoryGb === undefined
                              ? t('device.unknownRow')
                              : t('device.tooBig'),
                      }
                    : fit === 'gpu-unsure'
                      ? {
                          // Offered past what the browser can say (its 8 GB cap): how much graphics
                          // memory it needs, from the catalogue, on its row and in its consent.
                          fit: 'heavy',
                          fitNote: t('od.gpuMemoryUnsure', {
                            model: model.label,
                            memory: formatBytes(locale, model.gpuMemory ?? 0),
                          }),
                        }
                      : fit === 'heavy'
                        ? { fit: 'heavy', fitNote: t('od.heavy') }
                        : {}),
            ...(consentNote
              ? {
                  consentNote: t(consentWhatOf(model), {
                    size: formatBytes(locale, bytes),
                    runtime: formatBytes(locale, runtimeBytesOf(id)),
                  }),
                }
              : {}),
          }
        }),
    // `ids` is the same list for the component's life.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ids.join('|'), ability, consentNote, hideGpuOnly, namedLicences, t, locale],
  )
  const statuses: Record<string, DeviceModelStatus> = {}
  for (const [id, status] of states) {
    statuses[id] = {
      phase: PHASE[status.state],
      ...(status.state === 'downloading'
        ? { loaded: status.loaded, total: status.total || modelBytes(id) }
        : {}),
      ...(status.state === 'ready' && kept !== undefined
        ? { persistence: kept ? 'kept' : 'may-evict' }
        : {}),
    }
  }
  const enough = (id: string) =>
    room === undefined || !isDeviceModelId(id) || roomFor(room, modelBytes(id))
  return {
    models,
    statuses,
    onDownload: (raw) => {
      if (!isDeviceModelId(raw)) return
      const id = raw
      const bytes = modelBytes(id)
      askToKeepStorage()
      void downloadDeviceModel({ model: id, bytes })
    },
    onStop: (id) => {
      if (isDeviceModelId(id)) stopDeviceDownload(id)
    },
    onDelete: async (id) => {
      if (isDeviceModelId(id)) await deleteDeviceModel(id)
    },
    // The room the browser states, read when a consent opens.
    onConsentOpen: () => void storageRoom().then(setRoom),
    canConfirm: (row) => enough(row.model.id),
    renderConsentExtra: (row) => (
      <>
        {isDeviceModelId(row.model.id) && firstOnGpu(row.model.id) && (
          // The first model for the graphics chip brings the WebGPU runtime with it: said here.
          <p className="note" data-testid="device-gpu-runtime">
            {t('od.gpuFirst', { size: formatBytes(locale, WEBGPU_RUNTIME_BYTES) })}
          </p>
        )}
        {isDeviceModelId(row.model.id) && DEVICE_MODELS[row.model.id].useRestrictions && (
          // A licence that limits USE (OpenRAIL-M's Attachment A): said before the yes.
          <p className="small" data-testid="device-use-restrictions">
            {t(
              DEVICE_MODELS[row.model.id].kind === 'image'
                ? 'od.imageLicenceRail'
                : 'od.ttsLicence',
              { license: DEVICE_MODELS[row.model.id].license },
            )}
          </p>
        )}
        {isDeviceModelId(row.model.id) &&
          DEVICE_MODELS[row.model.id].kind === 'image' &&
          !DEVICE_MODELS[row.model.id].useRestrictions &&
          // DeepSeek's Attachment A is Janus-Pro's only (FLUX.2 klein is Apache-2.0: none).
          DEVICE_MODELS[row.model.id].license === 'DeepSeek Model License' && (
            // A licence that limits USE (not only commercial use): its Attachment A, said before the yes.
            <p className="small" data-testid="device-use-restrictions">
              {t('od.imageLicence', { license: DEVICE_MODELS[row.model.id].license })}
            </p>
          )}
        {isDeviceModelId(row.model.id) && DEVICE_MODELS[row.model.id].gemmaTerms && (
          // Its text encoder is Gemma: the Gemma Terms of Use and Prohibited Use Policy, before the yes.
          <p className="small" data-testid="device-use-restrictions">
            {t('od.imageLicenceGemma', { license: DEVICE_MODELS[row.model.id].license })}
          </p>
        )}
        {isDeviceModelId(row.model.id) && DEVICE_MODELS[row.model.id].attribution && (
          // CC-BY: the attribution, said before the yes too.
          <p className="small" data-testid="device-attribution">
            {t('od.attribution', { text: DEVICE_MODELS[row.model.id].attribution! })}
          </p>
        )}
        {!enough(row.model.id) && room?.free !== undefined && (
          <p className="note" data-testid="device-no-space">
            {t('od.noSpace', {
              size: formatBytes(locale, row.model.bytes),
              free: formatBytes(locale, room.free),
            })}
          </p>
        )}
      </>
    ),
    renderRowExtra: (row) =>
      row.onDevice && offline ? (
        <p className="small" data-testid="device-offline">
          {t('od.offline')}
        </p>
      ) : null,
    deleteAsk: (id, size) =>
      isDeviceModelId(id)
        ? t(deleteAskOf(DEVICE_MODELS[id]), {
            model: DEVICE_MODELS[id].label,
            size,
          })
        : '',
    mayEvict: kept === false,
  }
}

/**
 * One on-device model in Settings (Memory's Search by meaning, Voice's speech to text): nothing is
 * downloaded until the person asked for it AND confirmed what they were shown - the size, that it
 * comes from Hugging Face, that it is kept on this device, what stays there and what goes to the
 * chat's model, the licence, on a device it may not fit, that, and whether the browser has room
 * for it (before the download, never after). Then the progress with Stop; then "on this device",
 * offline once the runtime is kept too, and "Delete the downloaded model" - asked first, since it
 * turns its feature off. Drawn by the React package's `<DeviceModels>` (the look the chat's models
 * and Studio share); its consent's confirm button is the ONE caller of `useOnDeviceRows`' download.
 */
export const DeviceModel = (
  props: (
    { id: DeviceModelId; ids?: undefined } | { ids: readonly DeviceModelId[]; id?: undefined }
  ) & {
    /**
     * A capability's picker asked for this model (`ui/CapabilityPicker.tsx`): its consent opens at
     * once - the same question, its confirm still the one caller of the download.
     */
    ask?: boolean
    /** The person said no to that consent: the picker keeps what it had. */
    onCancel?: () => void
    /** "Manage downloads": the list says the total the models take here. */
    totals?: boolean
  },
) => {
  const { t, locale, labels } = useI18n()
  const list = props.ids ?? [props.id]
  // One card, or a list (Voice's other models of speech to text): the same rows either way.
  const ids = useMemo(() => list, [list.join('|')]) // eslint-disable-line react-hooks/exhaustive-deps
  const many = props.ids !== undefined
  const id = ids[0]!
  // A list's rows each say their own consent and licence (as the screen's do).
  const rows = useOnDeviceRows(ids, many ? { consentNote: true, namedLicences: true } : {})
  const model = DEVICE_MODELS[id]
  const size = formatBytes(locale, modelBytes(id))
  const state = rows.statuses[id]?.phase
  // The words of Settings' on-device models (`od.*`), over the component's.
  const deviceLabels = useMemo<AgentLabelsOverride>(
    () => ({
      deviceModels: {
        ...labels.deviceModels,
        bytes: (n) => formatBytes(locale, n),
        size: (s) => t('od.download', { size: s }),
        download: t('od.start', { size }),
        stop: t('od.stop'),
        delete: t('od.delete'),
        cancel: t('common.cancel'),
        progressBytes: (loaded, total) => t('od.downloading', { loaded, total }),
        stopped: t('od.stopped'),
        failed: t('od.failed'),
        ready: (_model, s) => t('od.ready', { size: s }),
        mayEvict: t('od.mayEvict'),
        consentTitle: (m) => t('od.consentAsk', { model: m }),
        consentOk: (s) => t('od.download', { size: s }),
        ...(many
          ? {
              // Each row says what stays and goes in its own note, and names its licence.
              download: labels.deviceModels?.download,
              consentText: () => '',
              deleteAsk: (m: string, s: string) => {
                const row = rows.models.find((r) => r.name === m)
                return row ? rows.deleteAsk(row.id, s) : ''
              },
            }
          : {
              consentText: (s: string) =>
                t(consentWhatOf(model), {
                  size: s,
                  runtime: formatBytes(locale, runtimeBytesOf(id)),
                }),
              consentLicence: t('od.license', { license: model.license }),
              licence: t('od.license', { license: model.license }),
              deleteAsk: (_m: string, s: string) => rows.deleteAsk(id, s),
            }),
      },
    }),
    [labels, locale, t, size, model, rows, id, many],
  )

  return (
    <div
      className="device-model"
      data-testid={many ? 'device-model-list' : `device-model-card-${id}`}
      data-state={many ? undefined : state}
    >
      <DeviceModels
        models={rows.models}
        statuses={rows.statuses}
        labels={deviceLabels}
        showTitle={false}
        showTotals={props.totals === true}
        // A list, or a model a picker asked for: its size and graphics memory on its row.
        showSize={many || props.ask === true}
        showFit={many || state !== 'ready'}
        // "Kept until you delete it" goes without saying here; only a browser that did not
        // promise is said.
        showPersistence={rows.mayEvict}
        onConsentOpen={rows.onConsentOpen}
        {...(props.ask && props.id ? { consentFor: props.id } : {})}
        {...(props.onCancel ? { onConsentCancel: () => props.onCancel?.() } : {})}
        canConfirm={rows.canConfirm}
        renderConsentExtra={rows.renderConsentExtra}
        renderRowExtra={rows.renderRowExtra}
        onDownload={rows.onDownload}
        onStop={rows.onStop}
        onDelete={rows.onDelete}
      />
    </div>
  )
}
