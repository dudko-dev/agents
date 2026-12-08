import { backendId, of } from '../capabilities/registry.ts'
import { useCapabilities } from '../capabilities/store.ts'
import { deviceModelsBuilt } from '../device-models/client.ts'
import { DEVICE_DECISION_MODEL } from '../device-models/models.ts'
import { useI18n } from '../i18n/react.tsx'
import { PROVIDERS } from '../providers/registry.ts'
import { isServerProvider, type ProviderId } from '../providers/types.ts'
import type { DecisionRole as Role } from '../state/settings.ts'
import { CapabilityPicker, type ProviderOption } from './CapabilityPicker.tsx'
import { useDeviceModelsSource } from './settings/device-source.tsx'

/**
 * The Decisions role in Settings → Models (off by default), on the app's ONE picker
 * (`CapabilityPicker`) over the capability registry's Decisions backends
 * (`of(useCapabilities(), 'decisions')`): Off, each connected provider that has a decision model
 * (a cloud Decisions API, or a model of one of the person's servers), and "On this device" as a
 * provider with its classifier's state on its row. A model that is not here opens its download's
 * consent attached to the picker and becomes the role only when it is whole; Cancel keeps what
 * was chosen; one that cannot run here is greyed, with why.
 */
export interface DecisionRoleProps {
  value: Role | undefined
  onChange: (role: Role | undefined) => void
}

const DEVICE_IDS = [DEVICE_DECISION_MODEL] as const

export const DecisionRole = ({ value, onChange }: DecisionRoleProps) => {
  const { t } = useI18n()
  const backends = of(useCapabilities(), 'decisions').filter((b) => b.provider !== 'device')
  const source = useDeviceModelsSource('decisions', DEVICE_IDS)
  const providers: ProviderId[] = []
  for (const b of backends)
    if (b.provider !== 'device' && !providers.includes(b.provider)) providers.push(b.provider)
  const modelsOf = (provider: string) => backends.filter((b) => b.provider === provider)
  const options: ProviderOption[] = [
    { value: '', label: t('dec.off') },
    ...providers.map((p) => ({ value: p, label: PROVIDERS[p].label })),
  ]
  const shownValue = !value ? '' : value.engine === 'device' ? 'device' : value.model.provider
  const pickModel = (provider: ProviderId, modelId: string) =>
    onChange({ engine: 'provider', model: { provider, id: modelId } })
  return (
    <section className="card tier decision" data-testid="decision-role">
      <div className="tier__head">
        <h3 className="tier__name">{t('dec.title')}</h3>
      </div>
      <p className="tier__reason">{t('dec.lead')}</p>
      <CapabilityPicker
        testId="decision"
        label={t('chat.provider')}
        options={options}
        value={shownValue}
        onProvider={(next) => {
          if (!next) return onChange(undefined)
          const provider = next as ProviderId
          // The model chosen before on that provider, else its first.
          const keep =
            value?.engine === 'provider' && value.model.provider === provider
              ? modelsOf(provider).find((b) => b.modelId === value.model.id)
              : undefined
          const first = keep ?? modelsOf(provider)[0]
          if (first) pickModel(provider, first.modelId)
        }}
        providerModel={(shown) => {
          const models = modelsOf(shown)
          if (!shown || !models.length) return null
          const chosen =
            value?.engine === 'provider' && value.model.provider === shown
              ? backendId(shown as ProviderId, value.model.id)
              : ''
          return (
            <label className="field capick__attached">
              <span className="field__label">{t('pick.model')}</span>
              <select
                className="select"
                data-testid="decision-model"
                value={chosen}
                onChange={(e) => {
                  const b = models.find((m) => m.id === e.target.value)
                  if (b) pickModel(shown as ProviderId, b.modelId)
                }}
              >
                {!chosen && (
                  <option value="" disabled>
                    {t('pick.choose')}
                  </option>
                )}
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
          )
        }}
        {...(deviceModelsBuilt()
          ? {
              device: {
                model: value?.engine === 'device' ? DEVICE_DECISION_MODEL : undefined,
                source,
                onPick: () => onChange({ engine: 'device' }),
              },
            }
          : {})}
        note={(shown) =>
          !shown ? null : (
            <p className="muted small">
              {shown === 'device'
                ? t('dec.sendsDevice')
                : isServerProvider(shown)
                  ? t('dec.sendsServer', { provider: PROVIDERS[shown as ProviderId].label })
                  : t('dec.sends', { provider: PROVIDERS[shown as ProviderId].label })}
            </p>
          )
        }
      />
    </section>
  )
}
