import { useEffect, useId, useState, type ReactNode } from 'react'
import { formatBytes, type Translate } from '../i18n/format.ts'
import { useI18n } from '../i18n/react.tsx'
import type { MessageKey } from '../i18n/en.ts'
import {
  pickAction,
  pickable,
  rowStateOf,
  settlePending,
  type DeviceRowState,
  type DeviceUnavailable,
} from '../models/device-choice.ts'
import type { Backend } from '../capabilities/registry.ts'

/**
 * ONE picker per capability (images, speech to text, read aloud, search by meaning, the chat's
 * roles, decisions): who does it - a connected provider, one of the person's servers, or "On this
 * device" - and, attached right under it, that provider's model. "On this device" is a provider
 * like the others: its models are listed with their state (downloaded, the download's size, the
 * progress, needs a download, not available here and why). Its rule (`models/device-choice.ts`):
 * nothing is selected that does not work - a model that is not here opens its download's consent
 * (the size, the licence, where from) attached to the picker, and becomes the selection only when
 * the download is whole; Cancel keeps the selection there was. The models' management (sizes,
 * Delete, the total) is behind "Manage downloads", never a second picker. The words under it follow
 * the provider shown (`note`).
 *
 * Generic over where the device's models come from (`DeviceSource`): the models of search, speech
 * and pictures (`settings/device-source.tsx`), and the chat's (WebLLM, through the host). Test ids
 * are `<testId>-provider`, `<testId>-device-model` (or `deviceModelTestId`), `<testId>-pending`,
 * `<testId>-redownload`, `<testId>-needs`, `<testId>-manage`, `<testId>-note`.
 */

/** A model of "On this device" as the picker lists it. */
export interface DevicePickerRow {
  /** The device model's id (the backend's `modelId`). */
  id: string
  label: string
  backend: Backend
  state: DeviceRowState
}

/**
 * Where "On this device"'s models, their download and their management come from: the
 * capability registry's device backends (`capabilities/`), and what only the page knows of each.
 */
export interface DeviceSource {
  /** The capability's device backends (`kind: 'device'`), in the registry's order. */
  backends: readonly Backend[]
  /** What only the page knows of a model: its state not read yet, how far its download is. */
  page?: (modelId: string) => { checking?: boolean; progress?: number }
  /**
   * The download of ONE model, attached under the picker: its consent opened at once (the
   * existing one - the size, the licence, where from; only its confirm downloads), then its
   * progress with Stop. `onCancel`: the person said no - the picker keeps what it had.
   */
  renderDownload: (id: string, onCancel: () => void) => ReactNode
  /** "Manage downloads": the models on the device with their sizes, Delete and the total. */
  renderManage?: () => ReactNode
  /** Whether anything is on the device to manage (else no link). */
  manageable?: boolean
}

export interface ProviderOption {
  value: string
  label: string
  disabled?: boolean
}

export interface CapabilityPickerProps {
  /** The prefix of the test ids (`image`, `stt`, `tts`, `semantic`, `decision`, …). */
  testId: string
  /** The provider field's label ("Provider", "Recognised by", "Read by"). */
  label: string
  /** Everyone but the device: an "off" (`''`), the connected providers, the person's servers. */
  options: readonly ProviderOption[]
  /** The provider of the selection now (`'device'` for a model on this device; `''` none). */
  value: string
  /** Another provider chosen (never `'device'`: the device's model is chosen in its own field). */
  onProvider: (value: string) => void
  /** The selected provider's own model field, drawn attached under the provider (a cloud one's). */
  providerModel?: (provider: string) => ReactNode
  /** "On this device" - absent where this build runs no model on the device. */
  device?: {
    /** Its name among the providers (default "On this device"). */
    label?: string
    /** The model field's label (default "Model"). */
    modelLabel?: string
    /** Its model in the selection now (when `value` is `'device'`). */
    model: string | undefined
    source: DeviceSource
    /** A model on this device becomes the selection - only ever one that is here. */
    onPick: (id: string) => void
    /** The test id of its model field, where an older one is kept (`image-device-model`). */
    modelTestId?: string
    /**
     * "On this device" is shown with no model of it here yet (nothing selected): a capability
     * whose choice is only a suggestion until turned on (search by meaning, off) may note it.
     */
    onShown?: () => void
  }
  /**
   * A per-row "Advanced" action (a model's fine settings), drawn beside the model field for the
   * device model selected. Hosts the fine-settings work hooks into.
   */
  renderAdvanced?: (backend: Backend) => ReactNode
  /** The words under the picker, for the provider shown (which may not be the selection yet). */
  note?: (shown: string) => ReactNode
  /** Under it all (a capability's own fields: a voice, when to ask, …). */
  children?: ReactNode
}

const WHY: Record<DeviceUnavailable, MessageKey> = {
  'no-webgpu': 'pick.why.noWebgpu',
  'no-f16': 'pick.why.noF16',
  memory: 'pick.why.memory',
  'memory-unknown': 'pick.why.memoryUnknown',
  unsupported: 'pick.why.unsupported',
  'not-chat': 'pick.why.notChat',
}

/** A row's state in words, as its option and its line say it. */
export const deviceStateText = (t: Translate, locale: string, state: DeviceRowState): string => {
  switch (state.kind) {
    case 'checking':
      return t('pick.checking')
    case 'downloaded':
      return t('pick.downloaded')
    case 'download':
      return t('pick.download', { size: formatBytes(locale, state.bytes) })
    case 'downloading':
      return t('pick.downloading', { percent: state.percent })
    case 'needs-download':
      return t('pick.needsDownload', { size: formatBytes(locale, state.bytes) })
    case 'unavailable':
      return t('pick.unavailable', {
        reason:
          state.reason in WHY ? t(WHY[state.reason as DeviceUnavailable]) : String(state.reason),
      })
  }
}

export const CapabilityPicker = ({
  testId,
  label,
  options,
  value,
  onProvider,
  providerModel,
  device,
  renderAdvanced,
  note,
  children,
}: CapabilityPickerProps) => {
  const { t, locale } = useI18n()
  const id = useId()
  // The provider SHOWN: the selection's, or "On this device" while the person looks at its models
  // before one is here (nothing is selected until one is).
  const [shown, setShown] = useState(value)
  useEffect(() => setShown(value), [value])
  const [pending, setPending] = useState<string | undefined>()
  const chosenModel = value === 'device' ? device?.model : undefined
  const rows: DevicePickerRow[] = (device?.source.backends ?? []).map((b) => ({
    id: b.modelId,
    label: b.label,
    backend: b,
    state: rowStateOf(b, b.modelId === chosenModel, device!.source.page?.(b.modelId)),
  }))
  const rowOf = (m: string | undefined) => rows.find((r) => r.id === m)
  const pendingRow = rowOf(pending)
  // A pending model settles: whole on the device → the selection; unavailable → dropped.
  const settled = pendingRow ? settlePending(pendingRow.state) : undefined
  useEffect(() => {
    if (!pending || !settled || settled === 'keep') return
    setPending(undefined)
    if (settled === 'select') device?.onPick(pending)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, settled])

  const onDevice = shown === 'device' && device !== undefined
  const chosen = value === 'device' ? device?.model : undefined
  const chosenRow = rowOf(chosen)
  const pickDevice = (m: string) => {
    const row = rowOf(m)
    if (!row) return
    const action = pickAction(row.state)
    if (action === 'select') {
      setPending(undefined)
      device?.onPick(m)
    } else if (action === 'consent' || action === 'wait') setPending(m)
  }
  const chooseProvider = (next: string) => {
    setPending(undefined)
    if (next !== 'device') {
      setShown(next)
      onProvider(next)
      return
    }
    setShown('device')
    // The device's model chosen before, if it is here; else the first one here; else only shown -
    // the person picks one (and downloads it) below.
    const here =
      (device?.model && rowOf(device.model)?.state.kind === 'downloaded'
        ? device.model
        : undefined) ?? rows.find((r) => r.state.kind === 'downloaded')?.id
    if (here) device?.onPick(here)
    else device?.onShown?.()
  }
  const fieldId = `${id}-provider`
  const modelId = `${id}-model`
  const manage =
    device?.source.renderManage && (device.source.manageable ?? true) && (onDevice || chosen)
  return (
    <div className="fields capick" data-testid={`${testId}-picker`} data-shown={shown || 'off'}>
      <div className="capick__group">
        <label className="field" htmlFor={fieldId}>
          <span className="field__label">{label}</span>
          <select
            id={fieldId}
            className="select"
            data-testid={`${testId}-provider`}
            value={shown}
            onChange={(e) => chooseProvider(e.target.value)}
          >
            {/* No choice made for the person: nothing selected is shown as such. */}
            {!options.some((o) => o.value === shown) && shown !== 'device' && (
              <option value={shown} disabled>
                —
              </option>
            )}
            {options.map((o) => (
              <option key={o.value} value={o.value} disabled={o.disabled}>
                {o.label}
              </option>
            ))}
            {device && <option value="device">{device.label ?? t('od.title')}</option>}
          </select>
        </label>
        {!onDevice && providerModel?.(shown)}
        {onDevice && device && (
          <label className="field capick__attached" htmlFor={modelId}>
            <span className="field__label">{device.modelLabel ?? t('pick.model')}</span>
            <select
              id={modelId}
              className="select"
              data-testid={device.modelTestId ?? `${testId}-device-model`}
              value={pending ?? chosen ?? ''}
              onChange={(e) => pickDevice(e.target.value)}
            >
              {!chosen && !pending && (
                <option value="" disabled>
                  {t('pick.choose')}
                </option>
              )}
              {rows.map((r) => (
                <option
                  key={r.id}
                  value={r.id}
                  // An unavailable model is shown, greyed, with why - never picked. The one chosen
                  // stays selectable as the value even while its state is read.
                  disabled={!pickable(r.state) && r.id !== chosen && r.id !== pending}
                  data-state={r.state.kind}
                >
                  {`${r.label} · ${deviceStateText(t, locale, r.state)}`}
                </option>
              ))}
            </select>
          </label>
        )}
        {onDevice && chosenRow && renderAdvanced && (
          <div className="capick__advanced" data-testid={`${testId}-advanced`}>
            {renderAdvanced(chosenRow.backend)}
          </div>
        )}
        {onDevice && device && chosenRow?.state.kind === 'needs-download' && !pending && (
          // The model chosen went away: said, with ONE click to download it again (its consent).
          <div className="capick__needs" data-testid={`${testId}-needs`} role="status">
            <p className="note">{t('pick.needsNote', { model: chosenRow.label })}</p>
            <button
              type="button"
              className="btn btn--primary"
              data-testid={`${testId}-redownload`}
              onClick={() => setPending(chosenRow.id)}
            >
              {t('pick.redownload', {
                size: formatBytes(locale, chosenRow.state.bytes),
              })}
            </button>
          </div>
        )}
        {onDevice && device && pending && pendingRow && (
          // The download of the model picked, attached to the picker: its consent first.
          <div className="capick__pending" data-testid={`${testId}-pending`} data-model={pending}>
            {device.source.renderDownload(pending, () => setPending(undefined))}
            <button
              type="button"
              className="linkbtn"
              data-testid={`${testId}-keep`}
              onClick={() => setPending(undefined)}
            >
              {t('pick.keep')}
            </button>
          </div>
        )}
      </div>
      {note && (
        <div className="capick__note" data-testid={`${testId}-note`} data-shown={shown || 'off'}>
          {note(shown)}
        </div>
      )}
      {children}
      {manage && device?.source.renderManage && (
        <details className="device-more capick__manage" data-testid={`${testId}-manage`}>
          <summary>{t('pick.manage')}</summary>
          {device.source.renderManage()}
        </details>
      )}
    </div>
  )
}
