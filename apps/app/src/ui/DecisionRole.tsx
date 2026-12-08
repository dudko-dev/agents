import { useEffect, useId, useState } from 'react'
import { backendId, deviceBackendId, of, type Backend } from '../capabilities/registry.ts'
import { useCapabilities } from '../capabilities/store.ts'
import { useDeviceModel } from '../device-models/client.ts'
import { DEVICE_DECISION_MODEL, DEVICE_MODELS, modelBytes } from '../device-models/models.ts'
import { formatBytes } from '../i18n/format.ts'
import { useI18n } from '../i18n/react.tsx'
import { PROVIDERS } from '../providers/registry.ts'
import { isServerProvider, type ProviderId } from '../providers/types.ts'
import type { DecisionRole as Role } from '../state/settings.ts'
import { DeviceModel } from './settings/DeviceModel.tsx'

/**
 * The Decisions role in Settings → Models (off by default): ONE picker over the capability
 * registry's Decisions backends (`of(useCapabilities(), 'decisions')`) - Off, each connected
 * provider's decision model (a cloud Decisions API, or a model of one of the person's servers),
 * and "On this device" as a provider of its own, its model's state on its row (downloaded, the
 * download and its size, downloading, or not available here - then it cannot be picked). Picking
 * it before it is here opens its download (the on-device card: its consent is the one caller of the
 * download) and the role takes it only once it is ready; Cancel keeps what was chosen. Kept small
 * on purpose: the app's shared picker replaces the `<select>` when it lands.
 */
export interface DecisionRoleProps {
  value: Role | undefined
  onChange: (role: Role | undefined) => void
}

export const DecisionRole = ({ value, onChange }: DecisionRoleProps) => {
  const { t, locale } = useI18n()
  const id = useId()
  const backends = of(useCapabilities(), 'decisions')
  const DEVICE = deviceBackendId(DEVICE_DECISION_MODEL)
  const device = backends.find((b) => b.id === DEVICE)
  const status = useDeviceModel(DEVICE_DECISION_MODEL)
  const unavailable = device?.state.s === 'unavailable'
  const size = formatBytes(locale, modelBytes(DEVICE_DECISION_MODEL))
  const [pending, setPending] = useState(false)
  // Picked before it was here: it becomes the role once the download is done.
  useEffect(() => {
    if (pending && device?.state.s === 'ready') {
      setPending(false)
      onChange({ engine: 'device' })
    }
  }, [pending, device?.state.s, onChange])
  const deviceState =
    device?.state.s === 'ready'
      ? t('od.ready', { size })
      : device?.state.s === 'downloading'
        ? t('od.downloading', {
            loaded: formatBytes(locale, status.loaded),
            total: formatBytes(locale, status.total || modelBytes(DEVICE_DECISION_MODEL)),
          })
        : unavailable
          ? /memory/.test(device.state.s === 'unavailable' ? device.state.reason : '')
            ? t('od.tooBig')
            : t('od.unsupported')
          : t('od.download', { size })
  // The providers' backends, grouped by provider in the registry's order.
  const groups: { provider: ProviderId; models: Backend[] }[] = []
  for (const b of backends) {
    if (b.provider === 'device') continue
    const group = groups.find((g) => g.provider === b.provider)
    if (group) group.models.push(b)
    else groups.push({ provider: b.provider, models: [b] })
  }
  const current = !value
    ? ''
    : value.engine === 'device'
      ? DEVICE
      : backendId(value.model.provider, value.model.id)
  const sends = !value
    ? ''
    : value.engine === 'device'
      ? t('dec.sendsDevice')
      : isServerProvider(value.model.provider)
        ? t('dec.sendsServer', { provider: PROVIDERS[value.model.provider].label })
        : t('dec.sends', { provider: PROVIDERS[value.model.provider].label })
  return (
    <section className="card tier decision" data-testid="decision-role">
      <div className="tier__head">
        <label htmlFor={id} className="tier__name">
          {t('dec.title')}
        </label>
      </div>
      <p className="tier__reason">{t('dec.lead')}</p>
      <select
        id={id}
        className="select"
        data-testid="decision-select"
        value={pending ? DEVICE : current}
        onChange={(e) => {
          const next = e.target.value
          if (next === DEVICE && device?.state.s !== 'ready') {
            setPending(true)
            return
          }
          setPending(false)
          const b = backends.find((x) => x.id === next)
          onChange(
            !b
              ? undefined
              : b.provider === 'device'
                ? { engine: 'device' }
                : { engine: 'provider', model: { provider: b.provider, id: b.modelId } },
          )
        }}
      >
        <option value="">{t('dec.off')}</option>
        {groups.map((g) => (
          <optgroup key={g.provider} label={PROVIDERS[g.provider].label}>
            {g.models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </optgroup>
        ))}
        {device && (
          <optgroup label={t('od.title')}>
            <option value={DEVICE} disabled={unavailable}>
              {`${DEVICE_MODELS[DEVICE_DECISION_MODEL].label} · ${deviceState}`}
            </option>
          </optgroup>
        )}
      </select>
      {pending && (
        <div className="decision__device" data-testid="decision-device">
          <DeviceModel id={DEVICE_DECISION_MODEL} />
          <button type="button" className="btn" onClick={() => setPending(false)}>
            {t('common.cancel')}
          </button>
        </div>
      )}
      {sends && <p className="muted small">{sends}</p>}
    </section>
  )
}
