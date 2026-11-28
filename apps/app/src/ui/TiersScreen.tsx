import { useId } from 'react'
import { useI18n } from '../i18n/react.tsx'
import { formatDateTime, formatTokens, type Translate } from '../i18n/format.ts'
import { TIERS, type Tier } from '../models/families.ts'
import type { PickReason, TierPicks } from '../models/tiers.ts'
import { PROVIDERS } from '../providers/registry.ts'
import type { Listing, ModelInfo, ProviderId } from '../providers/types.ts'
import type { ProviderError } from '../providers/errors.ts'
import { ErrorText } from './KeyForm.tsx'

const TIER_TEXT: Record<
  Tier,
  [
    'tiers.smart' | 'tiers.medium' | 'tiers.cheap',
    'tiers.smartHint' | 'tiers.mediumHint' | 'tiers.cheapHint',
  ]
> = {
  smart: ['tiers.smart', 'tiers.smartHint'],
  medium: ['tiers.medium', 'tiers.mediumHint'],
  cheap: ['tiers.cheap', 'tiers.cheapHint'],
}

/** Why a model got its role, in words. */
export const reasonText = (t: Translate, reason: PickReason): string => {
  switch (reason.code) {
    case 'newest':
      return t(reason.preview ? 'reason.newestPreview' : 'reason.newest', { family: reason.family })
    case 'reused':
      return t('reason.reused', { tier: t(TIER_TEXT[reason.of][0]) })
    case 'cheapest':
      return t('reason.cheapest')
    case 'priciest':
      return t('reason.priciest')
    case 'middle':
      return t('reason.middle')
    case 'nearest':
      return t('reason.nearest')
    case 'only':
      return t('reason.only')
    case 'override':
      return t('reason.override')
  }
}

const optionLabel = (m: ModelInfo) => (m.label === m.id ? m.id : `${m.label} · ${m.id}`)

/** The three models picked for a provider, why, and a choice from its whole list for each. */
export const TiersScreen = ({
  provider,
  listing,
  picks,
  eligible,
  overrides,
  onOverride,
  onRefresh,
  refreshing,
  error,
  onContinue,
}: {
  provider: ProviderId
  listing: Listing
  picks: TierPicks
  eligible: ModelInfo[]
  overrides: Partial<Record<Tier, string>>
  onOverride: (tier: Tier, id: string | undefined) => void
  onRefresh: () => void
  refreshing: boolean
  error?: ProviderError
  onContinue: () => void
}) => {
  const { t, locale } = useI18n()
  const base = useId()
  return (
    <section className="tiers" aria-labelledby={`${base}-title`}>
      <h1 id={`${base}-title`}>{t('tiers.title')}</h1>
      <p className="lead">{t('tiers.lead', { provider: PROVIDERS[provider].label })}</p>
      <ul className="tierlist" role="list">
        {TIERS.map((tier) => {
          const pick = picks[tier]
          const id = `${base}-${tier}`
          return (
            <li key={tier} className="card tier" data-tier={tier}>
              <div className="tier__head">
                <label htmlFor={id} className="tier__name">
                  {t(TIER_TEXT[tier][0])}
                </label>
                <span className="tier__hint">{t(TIER_TEXT[tier][1])}</span>
              </div>
              <p className="tier__model">{pick.model.label}</p>
              <p className="tier__reason">
                {reasonText(t, pick.reason)}
                {pick.model.contextWindow
                  ? ` · ${t('tiers.window', { tokens: formatTokens(locale, pick.model.contextWindow) })}`
                  : ''}
              </p>
              <select
                id={id}
                className="select"
                value={overrides[tier] ?? ''}
                onChange={(e) => onOverride(tier, e.target.value || undefined)}
              >
                <option value="">{t('tiers.auto')}</option>
                {eligible.map((m) => (
                  <option key={m.id} value={m.id}>
                    {optionLabel(m)}
                  </option>
                ))}
              </select>
            </li>
          )
        })}
      </ul>
      {picks.distinct < 3 && <p className="note">{t('tiers.reused')}</p>}
      {listing.source === 'static' && <p className="note">{t('tiers.static')}</p>}
      <p className="muted small">
        {t('tiers.count', { count: eligible.length })} ·{' '}
        {t('tiers.updated', { date: formatDateTime(locale, listing.fetchedAt) })}{' '}
        <button type="button" className="linkbtn" onClick={onRefresh} disabled={refreshing}>
          {t('tiers.refresh')}
        </button>
      </p>
      {error && <ErrorText error={error} />}
      <button type="button" className="btn btn--primary" onClick={onContinue}>
        {t('tiers.continue')}
      </button>
    </section>
  )
}
