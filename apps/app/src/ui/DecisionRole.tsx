import { useEffect, useId, useMemo, useState } from 'react'
import { DECISION_MODELS, offersDecisions } from '../agent/decision.ts'
import {
  abilityWith,
  deviceModelsBuilt,
  useDeviceModel,
  useWebgpu,
} from '../device-models/client.ts'
import {
  DEVICE_DECISION_MODEL,
  DEVICE_MODELS,
  cannotRunHere,
  deviceFit,
  modelBytes,
} from '../device-models/models.ts'
import { formatBytes } from '../i18n/format.ts'
import { useI18n } from '../i18n/react.tsx'
import type { ProviderListing } from '../models/rank.ts'
import { PROVIDERS } from '../providers/registry.ts'
import { isServerProvider, type ProviderId } from '../providers/types.ts'
import type { DecisionRole as Role } from '../state/settings.ts'
import { DeviceModel } from './settings/DeviceModel.tsx'

/**
 * The Decisions role in Settings → Models (off by default): ONE picker - Off, each connected
 * provider's decision model (a cloud Decisions API, or a model of one of the person's servers),
 * and "On this device" as a provider of its own, its model's state on its row (downloaded, the
 * download and its size, downloading, or not available here and why - then it cannot be picked).
 * Picking it before it is here opens its download (the on-device card: its consent is the one
 * caller of the download) and the role takes it only once it is ready; Cancel keeps what was
 * chosen. Kept small on purpose: the app's shared picker replaces the `<select>` when it lands.
 */
export interface DecisionRoleProps {
  connected: readonly ProviderId[]
  listings: readonly ProviderListing[]
  value: Role | undefined
  onChange: (role: Role | undefined) => void
}

const DEVICE = 'device'
const valueOf = (role: Role | undefined): string =>
  !role ? '' : role.engine === 'device' ? DEVICE : `p:${role.model.provider}|${role.model.id}`
const roleOf = (value: string): Role | undefined => {
  if (value === DEVICE) return { engine: 'device' }
  if (!value.startsWith('p:')) return undefined
  const [provider, ...rest] = value.slice(2).split('|')
  return { engine: 'provider', model: { provider: provider as ProviderId, id: rest.join('|') } }
}

export const DecisionRole = ({ connected, listings, value, onChange }: DecisionRoleProps) => {
  const { t, locale } = useI18n()
  const id = useId()
  const offered = connected.filter(offersDecisions)
  // The device as a provider: offered where the host builds the on-device worker.
  const device = deviceModelsBuilt()
  const status = useDeviceModel(DEVICE_DECISION_MODEL)
  const webgpu = useWebgpu(false)
  const fit = deviceFit(DEVICE_DECISION_MODEL, abilityWith(webgpu))
  const unavailable = cannotRunHere(fit) || fit === 'too-big' || fit === 'unsupported'
  const size = formatBytes(locale, modelBytes(DEVICE_DECISION_MODEL))
  const [pending, setPending] = useState(false)
  // Picked before it was here: it becomes the role once the download is done.
  useEffect(() => {
    if (pending && status.state === 'ready') {
      setPending(false)
      onChange({ engine: 'device' })
    }
  }, [pending, status.state, onChange])
  const deviceState =
    status.state === 'ready'
      ? t('od.ready', { size })
      : status.state === 'downloading'
        ? t('od.downloading', {
            loaded: formatBytes(locale, status.loaded),
            total: formatBytes(locale, status.total || modelBytes(DEVICE_DECISION_MODEL)),
          })
        : unavailable
          ? fit === 'too-big'
            ? t('od.tooBig')
            : t('od.unsupported')
          : t('od.download', { size })
  const groups = useMemo(
    () =>
      offered.map((p) => {
        const cloud = DECISION_MODELS[p]
        const models = cloud
          ? [{ id: cloud.model, label: cloud.model }]
          : isServerProvider(p)
            ? (listings.find((l) => l.provider === p)?.models ?? []).filter(
                (m) => !m.image && !m.speech && !m.embedding,
              )
            : []
        return { provider: p, models }
      }),
    [offered.join('|'), listings], // eslint-disable-line react-hooks/exhaustive-deps
  )
  const current = valueOf(value)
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
          if (next === DEVICE && status.state !== 'ready') {
            setPending(true)
            return
          }
          setPending(false)
          onChange(roleOf(next))
        }}
      >
        <option value="">{t('dec.off')}</option>
        {groups.map((g) => (
          <optgroup key={g.provider} label={PROVIDERS[g.provider].label}>
            {g.models.map((m) => (
              <option key={m.id} value={`p:${g.provider}|${m.id}`}>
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
