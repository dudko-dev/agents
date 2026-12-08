import { useI18n } from '../../i18n/react.tsx'
import { formatTokens } from '../../i18n/format.ts'
import { BOUNDS, type AgentPrefs, type NumberField } from '../../agent/tuning.ts'
import type { ProviderId } from '../../providers/types.ts'
import type { MessageKey } from '../../i18n/en.ts'
import { Switch } from './Switch.tsx'
import { TuneNumber } from './TuneFields.tsx'

/** A model that may write the summaries. */
export interface SummariserOption {
  provider: ProviderId
  id: string
  label: string
}

const LOOP: { field: NumberField & keyof AgentPrefs; label: MessageKey; unit?: 'tokens' }[] = [
  { field: 'maxPlanSteps', label: 'adv.maxPlanSteps' },
  { field: 'maxIterations', label: 'adv.maxIterations' },
  { field: 'maxRevisions', label: 'adv.maxRevisions' },
  { field: 'maxToolCalls', label: 'adv.maxToolCalls' },
  { field: 'helpersPerRun', label: 'adv.helpersPerRun' },
  { field: 'stepTimeoutSec', label: 'adv.stepTimeout' },
  { field: 'maxTotalTokens', label: 'adv.maxTotalTokens', unit: 'tokens' },
]

/**
 * Settings → Models → Advanced: the agent's own fine settings, collapsed - auto-compaction and
 * its threshold, who summarises, the loop's limits and the token budget of an answer. Each Auto
 * unless set (`settings.agentPrefs`), with the value Auto gives beside it and "Reset to Auto".
 * A lazy chunk.
 */
const AgentAdvanced = ({
  prefs,
  onPrefs,
  summarisers,
  answering,
}: {
  prefs: AgentPrefs
  onPrefs: (patch: Partial<Record<keyof AgentPrefs, unknown>> | 'reset') => void
  /** The connected chat models that may summarise. */
  summarisers: readonly SummariserOption[]
  /** The model that writes the answers now (Auto's summariser). */
  answering: string | undefined
}) => {
  const { t, locale } = useI18n()
  const value = (n: number, unit?: 'tokens') =>
    n === 0
      ? t('adv.noLimit')
      : unit === 'tokens'
        ? formatTokens(locale, n)
        : n.toLocaleString(locale)
  const chosen = prefs.summariser ? `${prefs.summariser.provider}|${prefs.summariser.id}` : ''
  const set = Object.keys(prefs).length > 0
  return (
    <details className="card advanced" data-testid="agent-advanced" open={set || undefined}>
      <summary className="advanced__summary">{t('adv.title')}</summary>
      <p className="muted">{t('adv.lead')}</p>
      <div className="fields">
        <div className="across__row" data-testid="adv-compaction">
          <span className="across__name">{t('adv.compaction')}</span>
          <Switch
            checked={prefs.compaction !== false}
            label={t('adv.compaction')}
            onChange={(on) => onPrefs({ compaction: on ? undefined : false })}
          />
        </div>
        <p className="hint">{t('adv.compactionNote')}</p>
        {prefs.compaction !== false && (
          <>
            <TuneNumber
              field="threshold"
              testId="adv-threshold"
              label={t('adv.threshold')}
              auto={t('adv.thresholdAuto', { value: BOUNDS.threshold.auto })}
              value={prefs.threshold}
              onSave={(threshold) => onPrefs({ threshold })}
            />
            <label className="field" data-testid="adv-summariser">
              <span className="field__label">{t('adv.summariser')}</span>
              <select
                className="select"
                value={chosen}
                onChange={(e) => {
                  const pick = summarisers.find((s) => `${s.provider}|${s.id}` === e.target.value)
                  onPrefs({
                    summariser: pick ? { provider: pick.provider, id: pick.id } : undefined,
                  })
                }}
              >
                <option value="">{t('tune.optAuto')}</option>
                {chosen && !summarisers.some((s) => `${s.provider}|${s.id}` === chosen) && (
                  <option value={chosen}>{prefs.summariser?.id}</option>
                )}
                {summarisers.map((s) => (
                  <option key={`${s.provider}|${s.id}`} value={`${s.provider}|${s.id}`}>
                    {s.label}
                  </option>
                ))}
              </select>
              <span className="muted small" data-auto>
                {t('adv.summariserAuto', { model: answering ?? '—' })}
              </span>
            </label>
          </>
        )}
        <p className="hint">{t('adv.loopNote')}</p>
        {LOOP.map(({ field, label, unit }) => (
          <TuneNumber
            key={field}
            field={field}
            testId={`adv-${field}`}
            label={t(label)}
            auto={t('adv.auto', { value: value(BOUNDS[field].auto, unit) })}
            value={prefs[field] as number | undefined}
            onSave={(v) => onPrefs({ [field]: v })}
          />
        ))}
      </div>
      {set && (
        <div className="prow__actions">
          <button type="button" className="btn" onClick={() => onPrefs('reset')}>
            {t('tune.resetAll')}
          </button>
        </div>
      )}
    </details>
  )
}

export default AgentAdvanced
